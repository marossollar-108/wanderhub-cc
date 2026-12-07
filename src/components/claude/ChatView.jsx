import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { chatSpawn, chatWrite, chatKill, chatHistory, chatStatusline, onChatExit, clipboardHasImage, clipboardSaveImage, clipboardWriteText } from '../../api.js';
import Markdown from './Markdown.jsx';
import { showToast } from './toast.js';
import { setTabTitle, forgetTab } from './activity.js';
import { ansiSegments } from './ansi.js';
import { chatThemeVars, sessionColorHex } from '../../terminal/themes.js';
import {
  initialChat,
  reduceEvent,
  loadHistory,
  addUserMessage,
  addNotice,
  userLine,
  interruptLine,
  visibleBlocks,
  lineDiff,
  toolSummary,
  workStatus,
} from './chatModel.js';
import { filterSlashCommands, isInteractiveSlash } from './slashCommands.js';

const STATUS_EVERY_MS = 5000; // rovnaké tempo ako statusline v termináli (refreshInterval 5)

/**
 * Chatový pohľad tabu (prototyp): Claude Code beží ako `claude -p` so stream-json a odpovede
 * sa vykresľujú ako bubliny, karty nástrojov a diffy. Ten istý tab sa dá prepnúť späť na
 * terminál (`onSwitchView`) — pokračuje sa v tej istej konverzácii (`--resume`).
 * Props majú rovnaký význam ako pri TerminalView.
 */
export default function ChatView({
  tab,
  shown,
  focused = shown,
  pane = null,
  theme = null,
  onActivate,
  restoreSessions,
  forceResume = false,
  remoteRun = 0,
  onRuntime,
  onSessionId,
  registerApi,
  onOpenUrl,
  onSwitchView,
}) {
  const [activated, setActivated] = useState(false);
  const [phase, setPhaseState] = useState('idle'); // idle | starting | running | ended | error
  const [error, setError] = useState(null);
  const [exitCode, setExitCode] = useState(null);
  const [chat, setChat] = useState(initialChat);
  const [draft, setDraft] = useState('');
  const [slashIdx, setSlashIdx] = useState(0);
  const [images, setImages] = useState([]); // cesty k vloženým obrázkom
  const [statusText, setStatusText] = useState(null); // výstup statusline (ANSI) do pátičky
  const [stats, setStats] = useState(null); // model, kontext a 5h/7d limity pre dlaždice
  const [chatIdNow, setChatIdNow] = useState(null); // bežiaca chat session (pátička ju potrebuje)
  // téma chatu (`chatThemeId`, inak téma okna): pozadie, text, plochy, akcent
  const themeVars = theme ? chatThemeVars(theme) : null;
  const themeClass = theme ? (theme.appearance === 'light' ? ' chat-light' : ' chat-dark') : '';
  const lightTheme = theme ? theme.appearance === 'light' : document.documentElement.dataset.theme === 'light';
  const sessionTint = sessionColorHex(theme, chat.meta.sessionColor);
  // slash menu: ponuka z `slash_commands`, kým je vo vstupe len `/` a meno
  const slashCommands = chat.meta.slashCommands || [];
  const slashOpen = phase === 'running' && draft.startsWith('/') && !/\s/.test(draft);
  const slashItems = slashOpen ? filterSlashCommands(slashCommands, draft.slice(1)) : [];

  const tabRef = useRef(tab);
  tabRef.current = tab;
  const chatIdRef = useRef(null);
  const phaseRef = useRef('idle');
  const sessionIdRef = useRef(tab.sessionId || null);
  const firstSpawnRef = useRef(true);
  const historyLoadedRef = useRef(false);
  const forceResumeRef = useRef(forceResume);
  const seenExitsRef = useRef(new Map());
  const startRef = useRef(null);
  const aliveRef = useRef(false); // komponent je namontovaný (nesmie ostať visieť proces)
  const listRef = useRef(null);
  const inputRef = useRef(null);
  const stickRef = useRef(true); // drž sa spodku, kým používateľ neodroluje vyššie
  const pendingRef = useRef([]);
  const rafRef = useRef(0);
  const onOpenUrlRef = useRef(onOpenUrl);
  onOpenUrlRef.current = onOpenUrl;
  const restoreRef = useRef(restoreSessions);
  restoreRef.current = restoreSessions;

  const setPhase = useCallback(
    (next) => {
      phaseRef.current = next;
      setPhaseState(next);
      // ptyId null: šablóny a zatváranie tabu idú cez registerApi / vlastný cleanup
      onRuntime(tabRef.current.id, { status: next, ptyId: null });
    },
    [onRuntime],
  );

  // Udalosti chodia po desiatkach za sekundu (čiastkový text) → spracuj ich raz za snímku
  const queueEvent = useCallback((ev) => {
    pendingRef.current.push(ev);
    if (rafRef.current) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0;
      const batch = pendingRef.current;
      pendingRef.current = [];
      setChat((s) => batch.reduce((st, e) => reduceEvent(st, e), s));
    });
  }, []);

  const start = useCallback(async () => {
    // dva efekty (aktivácia + telefón) nesmú spustiť dva procesy na tú istú session
    if (phaseRef.current === 'starting' || phaseRef.current === 'running') return;
    const t = tabRef.current;
    setError(null);
    setExitCode(null);
    chatIdRef.current = null;
    setPhase('starting');
    forgetTab(t.id);
    const sessionId =
      firstSpawnRef.current && !restoreRef.current && !forceResumeRef.current ? null : sessionIdRef.current;
    firstSpawnRef.current = false;
    forceResumeRef.current = false;
    // `-p --resume` starú konverzáciu nevypíše → načítaj ju z prepisu (len raz)
    if (sessionId && !historyLoadedRef.current) {
      historyLoadedRef.current = true;
      try {
        const hist = await chatHistory(sessionId);
        setChat((s) => (s.items.length ? s : loadHistory(s, hist)));
      } catch (e) {
        setChat((s) => addNotice(s, `Históriu sa nepodarilo načítať: ${e}`, 'error'));
      }
    }
    try {
      const res = await chatSpawn({ tabId: t.id, kind: 'claude', folder: t.folder || '', cols: 80, rows: 24, sessionId }, queueEvent);
      if (!aliveRef.current) {
        chatKill(res.chatId).catch(() => {});
        return;
      }
      chatIdRef.current = res.chatId;
      setChatIdNow(res.chatId);
      historyLoadedRef.current = true;
      if (res.sessionId && res.sessionId !== sessionIdRef.current) {
        sessionIdRef.current = res.sessionId;
        onSessionId(t.id, res.sessionId);
      }
      if (seenExitsRef.current.has(res.chatId)) {
        setExitCode(seenExitsRef.current.get(res.chatId));
        setPhase('ended');
        return;
      }
      setPhase('running');
    } catch (e) {
      setError(String(e));
      setPhase('error');
    }
  }, [onSessionId, queueEvent, setPhase]);
  startRef.current = start;

  // Prvé zobrazenie → spustenie (lenivo, ako terminál)
  useEffect(() => {
    if (shown && !activated) setActivated(true);
  }, [shown, activated]);

  // Telefón otvoril chat → spusti ho aj na Macu, aj keď tab nie je práve viditeľný.
  useEffect(() => {
    if (!remoteRun) return;
    if (!activated) {
      setActivated(true);
      return;
    }
    const p = phaseRef.current;
    if (p !== 'starting' && p !== 'running') startRef.current?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remoteRun]);

  useEffect(() => {
    if (!activated) return undefined;
    aliveRef.current = true;
    // odložené, aby StrictMode nespustil session dvakrát
    const timer = setTimeout(() => startRef.current?.(), 0);
    return () => {
      clearTimeout(timer);
      aliveRef.current = false;
      if (chatIdRef.current) chatKill(chatIdRef.current).catch(() => {});
      chatIdRef.current = null;
      forgetTab(tabRef.current.id);
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    };
  }, [activated]);

  // Koniec procesu
  useEffect(() => {
    const unlisten = onChatExit(({ chatId, code }) => {
      seenExitsRef.current.set(chatId, code);
      if (chatId !== chatIdRef.current) return;
      chatIdRef.current = null;
      setExitCode(code);
      setPhase('ended');
      setChat((s) => ({ ...s, busy: false }));
      forgetTab(tabRef.current.id);
    });
    return () => {
      unlisten.then((fn) => fn());
    };
  }, [setPhase]);

  // Bodka v lište tabov: rovnaký signál ako titulok v termináli (◐ pracuje, ✳ čaká)
  const workedRef = useRef(false);
  useEffect(() => {
    if (chat.busy) workedRef.current = true;
    if (!workedRef.current) return;
    setTabTitle(tab.id, chat.busy ? '◐ Claude' : '✳ Claude');
  }, [chat.busy, tab.id]);

  // Pátička: appka spustí statusline príkaz z nastavení a vykreslí jeho výstup —
  // v termináli ho kreslí Claude Code, chat ho nemá od koho dostať.
  useEffect(() => {
    if (!shown || phase !== 'running' || !chatIdNow) return undefined;
    let alive = true;
    let pending = false;
    const tick = () => {
      if (pending) return;
      pending = true;
      // názov session z Claude Code; kým ho nemá, aspoň názov tabu
      const title = chat.meta.title || tab.label || '';
      chatStatusline(chatIdNow, chat.meta.model || '', title, lightTheme ? 'light' : 'dark')
        .then((res) => {
          if (!alive) return;
          setStatusText(res?.text || null);
          setStats(res?.stats || null);
        })
        .catch(() => {})
        .finally(() => {
          pending = false;
        });
    };
    tick();
    const timer = setInterval(tick, STATUS_EVERY_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [shown, phase, chatIdNow, chat.meta.model, chat.meta.title, chat.busy, tab.label, lightTheme]);

  // Pátička: práca v aktuálnom ťahu (Bash, agenti) — spinner a po skončení „hotovo“
  const job = workStatus(chat);
  const [jobDone, setJobDone] = useState(false);
  const wasBusyRef = useRef(false);
  useEffect(() => {
    if (job.busy) {
      wasBusyRef.current = true;
      setJobDone(false);
      return undefined;
    }
    if (wasBusyRef.current) {
      wasBusyRef.current = false;
      setJobDone(true);
      const t = setTimeout(() => setJobDone(false), 5000);
      return () => clearTimeout(t);
    }
    return undefined;
  }, [job.busy]);
  const work = job.busy ? job : jobDone ? { done: true } : null;

  // Rolovanie: nové správy ťahajú dole, len keď je používateľ dole
  const onScroll = () => {
    const el = listRef.current;
    if (el) stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };
  useLayoutEffect(() => {
    const el = listRef.current;
    if (el && stickRef.current) el.scrollTop = el.scrollHeight;
  }, [chat.items, shown]);

  const running = () => chatIdRef.current && phaseRef.current === 'running';

  const send = useCallback(
    (textArg) => {
      const raw = (textArg ?? '').trim();
      if (!raw || !running()) return false;
      setChat((s) => addUserMessage(s, raw));
      stickRef.current = true;
      chatWrite(chatIdRef.current, userLine(raw)).catch((e) => setChat((s) => addNotice(s, String(e), 'error')));
      return true;
    },
    [],
  );

  const submit = () => {
    // obrázok ide ako cesta k súboru, Claude si ho otvorí nástrojom Read
    const parts = [draft.trim(), ...images].filter(Boolean);
    if (!parts.length) return;
    if (send(parts.join('\n'))) {
      setDraft('');
      setImages([]);
    }
  };

  const interrupt = () => {
    if (!running()) return;
    chatWrite(chatIdRef.current, interruptLine(`int-${Date.now()}`)).catch(() => {});
    setChat((s) => addNotice(s, 'Prerušené'));
    // keby claude po prerušení neposlal result, nenechaj UI visieť v „pracuje“
    setTimeout(() => setChat((s) => (s.busy ? { ...s, busy: false } : s)), 5000);
  };

  const insertText = useCallback((text) => {
    setDraft((d) => (d && !d.endsWith(' ') && !d.endsWith('\n') ? `${d} ${text}` : `${d}${text}`));
    requestAnimationFrame(() => inputRef.current?.focus());
  }, []);

  useEffect(() => {
    registerApi(tab.id, {
      focus: () => inputRef.current?.focus(),
      ptyId: () => null,
      refit: () => {},
      // drag & drop súborov a šablóny (ClaudePanel)
      insertText,
      sendText: (text) => send(text),
    });
    return () => registerApi(tab.id, null);
  }, [tab.id, registerApi, insertText, send]);

  // Fokus do poľa pri zobrazení aktívneho tabu
  useEffect(() => {
    if (!shown || !focused) return undefined;
    const raf = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(raf);
  }, [shown, focused, phase]);

  // Výška poľa podľa obsahu (max ~10 riadkov, potom roluje)
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 240)}px`;
  }, [draft]);

  const pasteImage = async () => {
    try {
      const path = await clipboardSaveImage();
      if (path) setImages((list) => [...list, path]);
    } catch (e) {
      showToast(`Vloženie obrázka zlyhalo: ${e}`, 6000);
    }
  };

  const onPaste = (ev) => {
    const cd = ev.clipboardData;
    const hasImage =
      !!cd &&
      (Array.from(cd.items || []).some((i) => i.kind === 'file' && i.type.startsWith('image/')) ||
        Array.from(cd.files || []).some((f) => f.type.startsWith('image/')));
    const text = cd ? cd.getData('text/plain') : '';
    if (hasImage) {
      ev.preventDefault();
      pasteImage();
    } else if (!text) {
      ev.preventDefault();
      clipboardHasImage()
        .then((yes) => yes && pasteImage())
        .catch(() => {});
    }
  };

  useEffect(() => {
    setSlashIdx(0);
  }, [draft]);

  const pickSlash = (name) => {
    if (isInteractiveSlash(name)) {
      setDraft('');
      onSwitchView?.(tab.id, 'terminal');
      showToast(`/${name} je interaktívny — pokračuj v termináli`, 5000);
      return;
    }
    setDraft(`/${name} `);
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  const onKeyDown = (e) => {
    if (slashOpen && slashItems.length) {
      if (e.key === 'ArrowDown' && !e.isComposing) {
        e.preventDefault();
        setSlashIdx((i) => (i + 1) % slashItems.length);
        return;
      }
      if (e.key === 'ArrowUp' && !e.isComposing) {
        e.preventDefault();
        setSlashIdx((i) => (i - 1 + slashItems.length) % slashItems.length);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setDraft('');
        return;
      }
      if (e.key === 'Enter' && !e.shiftKey && !e.altKey && !e.isComposing) {
        e.preventDefault();
        pickSlash(slashItems[Math.min(slashIdx, slashItems.length - 1)]);
        return;
      }
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.altKey && !e.isComposing) {
      e.preventDefault();
      submit();
    } else if (e.key === 'Escape' && chat.busy) {
      e.preventDefault();
      interrupt();
    }
  };

  const openLink = useCallback((href, ev) => onOpenUrlRef.current?.(href, ev), []);
  const totalCost = chat.items.reduce((sum, it) => sum + (it.kind === 'result' && it.costUsd ? it.costUsd : 0), 0);
  const ended = phase === 'ended';
  const failed = phase === 'error';

  return (
    <div
      className={`claude-term-wrap chat-wrap${shown ? '' : ' hidden'}${pane ? ' pane' : ''}${pane?.index === 0 ? ' first' : ''}${
        pane && focused ? ' focused' : ''
      }${themeClass}`}
      style={{ ...(pane ? { left: `${(pane.index * 100) / pane.count}%`, width: `${100 / pane.count}%` } : null), ...themeVars }}
      onPointerDownCapture={() => pane && !focused && onActivate?.(tab.id)}
    >
      <div className="chat-head">
        <span className={`chat-dot ${chat.busy ? 'busy' : phase}`} />
        <span className="chat-head-title">{tab.folder || 'Claude'}</span>
        {chat.meta.model && <span className="chat-chip">{chat.meta.model}</span>}
        {totalCost > 0 && <span className="chat-chip muted">${totalCost.toFixed(totalCost < 1 ? 3 : 2)}</span>}
        <span className="chat-head-space" />
        <button type="button" className="chat-head-btn" onClick={() => onSwitchView?.(tab.id, 'terminal')} title="Prepnúť tento tab na terminál">
          Terminál
        </button>
      </div>

      <div className="chat-list" ref={listRef} onScroll={onScroll}>
        <div className="chat-col">
          {chat.items.length === 0 && phase !== 'error' && (
            <div className="chat-empty">
              <strong>{phase === 'running' ? 'Čo ideme robiť?' : 'Spúšťam Claude…'}</strong>
              <span>Enter odošle · Shift+Enter nový riadok · Esc preruší prácu</span>
            </div>
          )}
          {chat.items.map((it) => (
            <ChatItem key={it.key} item={it} onLink={openLink} />
          ))}
          {chat.busy && !chat.liveKey && <div className="chat-typing"><span /><span /><span /></div>}
        </div>
      </div>

      <div className="chat-composer">
        <div className="chat-col">
          {images.length > 0 && (
            <div className="chat-attach">
              {images.map((p, i) => (
                <span key={p} className="chat-chip">
                  🖼 {p.split('/').pop()}
                  <button type="button" onClick={() => setImages((l) => l.filter((_, j) => j !== i))} title="Odobrať">
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}
          {slashOpen && slashItems.length > 0 && (
            <div
              className="chat-slash"
              role="listbox"
              aria-label="Lomkové príkazy"
              aria-activedescendant={`chat-slash-opt-${slashIdx}`}
            >
              {slashItems.map((name, i) => {
                const interactive = isInteractiveSlash(name);
                return (
                  <button
                    key={name}
                    id={`chat-slash-opt-${i}`}
                    type="button"
                    role="option"
                    aria-selected={i === slashIdx}
                    className={`chat-slash-item${i === slashIdx ? ' active' : ''}`}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      pickSlash(name);
                    }}
                    onMouseEnter={() => setSlashIdx(i)}
                  >
                    <span className="chat-slash-name">/{name}</span>
                    {interactive && <span className="chat-slash-term">terminál</span>}
                  </button>
                );
              })}
              <div className="chat-slash-hint">↑↓ výber · Enter vloží · Esc zavrie</div>
            </div>
          )}
          <div className="chat-input-row">
            <textarea
              ref={inputRef}
              className="chat-input"
              rows={1}
              value={draft}
              placeholder={phase === 'running' ? 'Napíš správu pre Claude…' : 'Session nebeží'}
              disabled={phase !== 'running'}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={onKeyDown}
              onPaste={onPaste}
            />
            {chat.busy ? (
              <button type="button" className="chat-send stop" onClick={interrupt} title="Prerušiť (Esc)">
                ■
              </button>
            ) : (
              <button
                type="button"
                className="chat-send"
                onClick={submit}
                disabled={phase !== 'running' || (!draft.trim() && !images.length)}
                title="Odoslať (Enter)"
              >
                ↑
              </button>
            )}
          </div>
        </div>
      </div>

      <ChatStatus text={statusText} stats={stats} tint={sessionTint} work={work} />

      {(failed || ended) && (
        <div className="claude-overlay">
          <div className="claude-overlay-card">
            <strong>{failed ? 'Session sa nespustila' : 'Session skončila'}</strong>
            {failed && <p className="claude-overlay-error">{error}</p>}
            {ended && exitCode != null && <p className="claude-overlay-sub">Kód ukončenia: {exitCode}</p>}
            <div className="claude-overlay-actions">
              <button className="claude-btn" onClick={() => onSwitchView?.(tab.id, 'terminal')}>
                Otvoriť v termináli
              </button>
              <button className="claude-btn primary" onClick={() => start()}>
                {failed ? 'Skúsiť znova' : 'Spustiť znova'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// --- pátička: dlaždice model / kontext / limity / práca ---

/** Text do pátičky: code review má vlastné meno, inak názov nástroja. */
function workLabel(block) {
  const cmd = String(block?.input?.command || '');
  if (/code-review/.test(cmd)) return 'Code review';
  return block?.name || 'Nástroj';
}

const toneOf = (p) => (p == null ? 'na' : p >= 85 ? 'crit' : p >= 60 ? 'warn' : 'ok');
const pctText = (p) => (p == null ? '–' : `${Math.round(p)} %`);
const tokenText = (n) => (n == null ? '–' : n >= 1000 ? `${Math.round(n / 1000)}K` : String(n));
const resetText = (stat) => {
  if (!stat || stat.resetsAt == null) return undefined;
  const raw = stat.resetsAt;
  const d = typeof raw === 'number' ? new Date(raw < 1e12 ? raw * 1000 : raw) : new Date(raw);
  return Number.isNaN(d.getTime()) ? undefined : `reset ${d.toLocaleString('sk-SK')}`;
};

// --- položky ---

/** Pátička pod vstupným poľom: pre Claude dlaždice, inak statusline text. */
function ChatStatus({ text, stats, tint, work }) {
  const lines = String(text || '')
    .split('\n')
    .filter((line) => line.length > 0);
  // riadok s témou: skript kreslí názov len tučne, farbu session (`/color`) doplní appka
  const plain = (line) => line.replace(/\x1b\[[0-9;]*m/g, '');
  const themeLine = lines.findIndex((line) => plain(line).startsWith('téma '));
  const claude = /^claude-/i.test((stats && stats.model) || '');
  const shown = claude ? (themeLine >= 0 ? [lines[themeLine]] : []) : lines;
  const hasTiles = claude && stats;
  if (!shown.length && !work && !hasTiles) return null;
  return (
    <div className="chat-status">
      {shown.map((line, i) => (
        <div key={i} className="chat-status-line">
          {ansiSegments(line).map((seg, j) => {
            const themed = seg.bold && !seg.color && (claude ? themeLine >= 0 : i === themeLine);
            return (
              <span
                key={j}
                style={{
                  color: (themed && tint) || seg.color || undefined,
                  fontWeight: seg.bold ? 600 : undefined,
                  opacity: seg.dim ? 0.65 : undefined,
                }}
              >
                {seg.text}
              </span>
            );
          })}
        </div>
      ))}
      {claude ? (
        <div className="chat-tiles">
          {stats && <ChatTiles stats={stats} />}
          {work && <WorkTile work={work} />}
        </div>
      ) : (
        work && (
          <div className="chat-tiles">
            <WorkTile work={work} />
          </div>
        )
      )}
    </div>
  );
}

/** Dlaždice modelu, kontextu a 5h/7d limitov. */
function ChatTiles({ stats }) {
  const model = String(stats.model || '').replace(/\[1m\]$/, '');
  const ctx = stats.context || {};
  return (
    <>
      <div className="chat-tile">
        <span className="chat-tile-label">model</span>
        <span className="chat-tile-value" title={stats.model}>
          {model || '–'}
        </span>
      </div>
      <div className="chat-tile">
        <span className="chat-tile-label">kontext</span>
        <span
          className={`chat-tile-value ${toneOf(ctx.percent)}`}
          title={`${tokenText(ctx.used)} / ${tokenText(ctx.limit)}`}
        >
          {pctText(ctx.percent)}
        </span>
        <span className="chat-tile-sub">
          {tokenText(ctx.used)}/{tokenText(ctx.limit)}
        </span>
      </div>
      <div className="chat-tile" title={resetText(stats.fiveHour)}>
        <span className="chat-tile-label">5 h</span>
        <span className={`chat-tile-value ${toneOf(stats.fiveHour && stats.fiveHour.percent)}`}>
          {pctText(stats.fiveHour && stats.fiveHour.percent)}
        </span>
      </div>
      <div className="chat-tile" title={resetText(stats.sevenDay)}>
        <span className="chat-tile-label">týždeň</span>
        <span className={`chat-tile-value ${toneOf(stats.sevenDay && stats.sevenDay.percent)}`}>
          {pctText(stats.sevenDay && stats.sevenDay.percent)}
        </span>
      </div>
    </>
  );
}

/** Dlaždica práce: Bash, agenti (percento za skupinu) alebo iný nástroj. */
function WorkTile({ work }) {
  const done = Boolean(work.done);
  const bash = work.bash || [];
  const agents = work.agentsRunning || [];
  const others = work.others || [];
  const parts = [];
  if (!done) {
    if (bash.length) parts.push(bash.length > 1 ? `Bash ×${bash.length} bežia` : 'Bash beží');
    if (agents.length) parts.push(`Agenti ${work.agentsDone}/${work.agents.length} · ${work.percent} %`);
    if (others.length) parts.push(`${workLabel(others[0])} beží`);
  }
  const text = done ? '✓ hotovo' : parts.join(' · ') || 'beží';
  const subs = done
    ? []
    : [
        ...bash.map((b) => String(b.input?.command || '').trim().split('\n')[0]),
        ...agents.map((a) => toolSummary(a.name, a.input || {})),
      ]
        .filter(Boolean)
        .slice(0, 3);
  return (
    <div className={`chat-tile chat-tile-work${done ? ' done' : ''}`} role="status">
      <span className="chat-tile-label">práca</span>
      <span className="chat-tile-value">
        {!done && <span className="chat-status-spin" aria-hidden="true" />}
        {text}
      </span>
      {subs.length > 0 && <span className="chat-tile-sub">{subs.join(' · ')}</span>}
    </div>
  );
}

const ChatItem = memo(function ChatItem({ item, onLink }) {
  if (item.kind === 'user') {
    return (
      <div className="chat-msg user">
        <div className="chat-bubble">{item.text}</div>
      </div>
    );
  }
  if (item.kind === 'notice') {
    return <div className={`chat-notice ${item.tone}`}>{item.text}</div>;
  }
  if (item.kind === 'result') {
    const secs = item.durationMs != null ? `${Math.round(item.durationMs / 100) / 10} s` : null;
    return (
      <div className={`chat-result${item.isError ? ' error' : ''}`}>
        {item.isError ? `✕ ${item.text || resultLabel(item.subtype)}` : '✓ Hotovo'}
        {secs && <span> · {secs}</span>}
        {item.costUsd != null && <span> · ${item.costUsd.toFixed(4)}</span>}
      </div>
    );
  }
  const blocks = visibleBlocks(item);
  if (!blocks.length) return null;
  return (
    <div className="chat-msg assistant">
      {blocks.map((b, i) => {
        if (b.type === 'text') {
          return b.text.trim() ? <Markdown key={i} text={b.text} onLink={onLink} CodeBlock={CodeBlock} /> : null;
        }
        if (b.type === 'thinking') {
          return b.text.trim() ? (
            <details key={i} className="chat-thinking">
              <summary>Premýšľanie{b.live ? '…' : ''}</summary>
              <div className="chat-thinking-body">{b.text}</div>
            </details>
          ) : null;
        }
        return <ToolCard key={b.id || i} block={b} onLink={onLink} />;
      })}
    </div>
  );
});

function resultLabel(subtype) {
  if (subtype === 'error_max_turns') return 'Dosiahnutý limit krokov';
  if (subtype === 'error_during_execution') return 'Práca bola prerušená alebo zlyhala';
  return 'Chyba';
}

function copyText(text) {
  clipboardWriteText(text)
    .catch(() => navigator.clipboard?.writeText(text))
    .then(() => showToast('Skopírované'))
    .catch(() => showToast('Kopírovanie zlyhalo', 4000));
}

function CodeBlock({ lang, text }) {
  return (
    <div className="chat-code">
      <div className="chat-code-head">
        <span>{lang || 'kód'}</span>
        <button type="button" onClick={() => copyText(text)}>
          Kopírovať
        </button>
      </div>
      <pre>
        <code>{text}</code>
      </pre>
    </div>
  );
}

const TOOL_ICON = {
  Bash: '›_',
  Read: '📄',
  Write: '✎',
  Edit: '✎',
  MultiEdit: '✎',
  Grep: '⌕',
  Glob: '⌕',
  WebFetch: '🌐',
  WebSearch: '🌐',
  Task: '◇',
  Agent: '◇',
  TodoWrite: '☑',
};

const LIMIT = 6000;

function Clipped({ text, className }) {
  const [all, setAll] = useState(false);
  const long = text.length > LIMIT;
  return (
    <>
      <pre className={className}>{long && !all ? `${text.slice(0, LIMIT)}\n…` : text}</pre>
      {long && (
        <button type="button" className="chat-more" onClick={() => setAll((v) => !v)}>
          {all ? 'Skryť' : `Zobraziť všetko (${Math.round(text.length / 1000)} k znakov)`}
        </button>
      )}
    </>
  );
}

function Diff({ oldText, newText }) {
  const rows = lineDiff(oldText, newText);
  return (
    <div className="chat-diff">
      {rows.map((r, i) => (
        <div key={i} className={`chat-diff-row ${r.op === '+' ? 'add' : r.op === '-' ? 'del' : ''}`}>
          <span className="chat-diff-op">{r.op}</span>
          <span>{r.text || ' '}</span>
        </div>
      ))}
    </div>
  );
}

function ToolBody({ block }) {
  const { name, input = {}, result } = block;
  const out = result?.text || '';
  switch (name) {
    case 'Bash':
      return (
        <>
          <pre className="chat-cmd">$ {input.command || ''}</pre>
          {out && <Clipped text={out} className={`chat-out${result?.isError ? ' error' : ''}`} />}
        </>
      );
    case 'Edit':
      return (
        <>
          <Diff oldText={input.old_string} newText={input.new_string} />
          {result?.isError && <pre className="chat-out error">{out}</pre>}
        </>
      );
    case 'MultiEdit':
      return (
        <>
          {(input.edits || []).map((e, i) => (
            <Diff key={i} oldText={e.old_string} newText={e.new_string} />
          ))}
          {result?.isError && <pre className="chat-out error">{out}</pre>}
        </>
      );
    case 'Write':
      return (
        <>
          <Clipped text={String(input.content || '')} className="chat-out" />
          {result?.isError && <pre className="chat-out error">{out}</pre>}
        </>
      );
    default:
      return (
        <>
          {Object.keys(input).length > 0 && <pre className="chat-out muted">{JSON.stringify(input, null, 2)}</pre>}
          {out && <Clipped text={out} className={`chat-out${result?.isError ? ' error' : ''}`} />}
        </>
      );
  }
}

function TodoCard({ input }) {
  const todos = input?.todos || [];
  return (
    <div className="chat-todos">
      {todos.map((t, i) => (
        <div key={i} className={`chat-todo ${t.status}`}>
          <span className={`chat-check${t.status === 'completed' ? ' on' : ''}${t.status === 'in_progress' ? ' half' : ''}`} />
          {t.status === 'in_progress' ? t.activeForm || t.content : t.content}
        </div>
      ))}
    </div>
  );
}

function ToolCard({ block }) {
  const { name, input, result, live } = block;
  if (name === 'TodoWrite') return <TodoCard input={input} />;
  const state = result ? (result.isError ? 'error' : 'done') : 'run';
  // úpravy súborov a chyby sú vidieť hneď, ostatné sa rozbalia kliknutím
  const openByDefault = ['Edit', 'MultiEdit', 'Write'].includes(name) || state === 'error';
  const [open, setOpen] = useState(openByDefault);
  useEffect(() => {
    if (state === 'error') setOpen(true);
  }, [state]);
  const summary = toolSummary(name, input);
  return (
    <div className={`chat-tool ${state}${open ? ' open' : ''}`}>
      <button type="button" className="chat-tool-head" onClick={() => setOpen((v) => !v)}>
        <span className="chat-tool-icon">{TOOL_ICON[name] || '⚙'}</span>
        <span className="chat-tool-name">{name}</span>
        <span className="chat-tool-sum">{summary}</span>
        <span className={`chat-tool-state ${state}`}>{state === 'run' ? (live ? '…' : '') : state === 'done' ? '✓' : '✕'}</span>
      </button>
      {open && (
        <div className="chat-tool-body">
          <ToolBody block={block} />
        </div>
      )}
    </div>
  );
}
