import { useCallback, useEffect, useRef, useState } from 'react';
import { ptySpawn, ptyWrite, ptyResize, ptyKill, onPtyExit, clipboardHasImage, clipboardReadText, clipboardWriteText, accountStatus } from '../../api.js';
import { isLinux, matchShortcut, tabShortcutIndex } from '../../platform.js';
import { getState } from '../../store.js';
import { bracketed } from './tabLogic.js';
import { createTerminal } from '../../terminal/xtermFactory.js';
import { pasteImage } from './pasteImage.js';
import ContextMenu from './ContextMenu.jsx';
import { showToast } from './toast.js';
import { setTabTitle, forgetTab } from './activity.js';
import { decodeOsc52 } from './osc52.js';

/**
 * Jeden terminál = jeden tab. Zostáva namontovaný aj skrytý (buffer sa nestratí).
 * Xterm sa vytvorí a session spustí LENIVO – až pri prvom zobrazení tabu.
 */
/** Z JSON výstupu `claude auth status` urobí „email (plán)“; pri čomkoľvek inom null. */
function accountLabel(text) {
  try {
    const s = JSON.parse(text);
    if (!s.loggedIn || !s.email) return null;
    return s.subscriptionType ? `${s.email} (${s.subscriptionType})` : s.email;
  } catch {
    return null;
  }
}

/**
 * `shown` = tab je na obrazovke; `focused` = je to aktívny tab (dostane fokus).
 * `pane` = { index, count } pri zobrazení vedľa seba, inak null (celé okno).
 */
export default function TerminalView({
  tab,
  shown,
  focused = shown,
  pane = null,
  onActivate,
  theme,
  fontZoom,
  restoreSessions,
  onRuntime,
  onSessionId,
  registerApi,
  onLoginDone,
  onOpenUrl,
  // Remote z mobilu: tab sa má spustiť aj bez zobrazenia, reštart z telefónu,
  // a stav „veľkosť ovláda mobil“ (klik vráti veľkosť desktopu).
  forceStart = false,
  restartToken = 0,
  remoteOwner = false,
  onReturnSize,
  // tab vznikol na žiadosť telefónu → po spustení pošli serveru ptyId
  notifyRemote = false,
  onStarted,
}) {
  const wrapRef = useRef(null);
  const containerRef = useRef(null);
  const instRef = useRef(null);
  const ptyIdRef = useRef(null);
  const phaseRef = useRef('idle'); // idle | starting | running | ended | error
  const sessionIdRef = useRef(tab.sessionId || null);
  const firstSpawnRef = useRef(true);
  const seenExitsRef = useRef(new Map());
  const startRef = useRef(null);
  // telefón požiadal o spustenie → aj pri vypnutom „obnoviť sessiony“ sa pokračuje v konverzácii
  const forceResumeRef = useRef(false);

  // Najnovšie hodnoty pre callbacky, ktoré žijú dlhšie než jeden render
  const tabRef = useRef(tab);
  tabRef.current = tab;
  const themeRef = useRef(theme);
  themeRef.current = theme;
  const zoomRef = useRef(fontZoom);
  zoomRef.current = fontZoom;
  // drží najnovší handler odkazov; xterm addon sa registruje raz pri vytvorení
  const onOpenUrlRef = useRef(onOpenUrl);
  onOpenUrlRef.current = onOpenUrl;
  const restoreRef = useRef(restoreSessions);
  restoreRef.current = restoreSessions;
  const shownRef = useRef(shown);
  shownRef.current = shown;
  const remoteOwnerRef = useRef(remoteOwner);
  remoteOwnerRef.current = remoteOwner;
  const onReturnSizeRef = useRef(onReturnSize);
  onReturnSizeRef.current = onReturnSize;
  const notifyRemoteRef = useRef(notifyRemote);
  notifyRemoteRef.current = notifyRemote;
  const onStartedRef = useRef(onStarted);
  onStartedRef.current = onStarted;

  const [activated, setActivated] = useState(false);
  const [phase, setPhaseState] = useState('idle');
  const [exitCode, setExitCode] = useState(null);
  const [error, setError] = useState(null);
  const [loginAccount, setLoginAccount] = useState(null);
  const [menu, setMenu] = useState(null); // Linux: vlastné menu na pravom tlačidle
  const linuxCopyRef = useRef(null);
  const linuxPasteRef = useRef(null);

  const setPhase = useCallback(
    (next, extra = {}) => {
      phaseRef.current = next;
      setPhaseState(next);
      onRuntime(tabRef.current.id, { status: next, ptyId: ptyIdRef.current, ...extra });
    },
    [onRuntime],
  );

  // Fit podľa aktuálnej veľkosti + oznámenie novej veľkosti PTY
  const fitAndSync = useCallback(() => {
    const inst = instRef.current;
    const wrap = wrapRef.current;
    if (!inst || !wrap || wrap.clientWidth === 0 || wrap.clientHeight === 0) return;
    try {
      inst.fit.fit();
    } catch {
      return;
    }
    if (ptyIdRef.current && phaseRef.current === 'running') {
      ptyResize(ptyIdRef.current, inst.term.cols, inst.term.rows).catch(() => {});
    }
  }, []);

  const markEnded = useCallback(
    (code) => {
      setExitCode(code);
      setPhase('ended');
      forgetTab(tabRef.current.id);
      // po prihlásení ukáž, KTORÝ účet sa prihlásil (prehliadač mohol mať iný, než sa čakalo)
      setLoginAccount(null);
      if (tabRef.current.kind === 'login' && code === 0) {
        accountStatus()
          .then((text) => setLoginAccount(accountLabel(text)))
          .catch(() => {});
      }
    },
    [setPhase],
  );

  const start = useCallback(async () => {
    const inst = instRef.current;
    if (!inst) return;
    const t = tabRef.current;
    const isShell = t.kind === 'shell';
    const launcher = t.kind === 'login' || isShell ? null : t.launcher || null;
    const kind = t.kind === 'login' ? 'login' : isShell ? 'shell' : launcher ? 'launcher' : 'claude';
    setError(null);
    setExitCode(null);
    ptyIdRef.current = null;
    setPhase('starting');
    try {
      inst.fit.fit();
    } catch {
      // skrytý kontajner – ostanú predvolené rozmery
    }
    // Pri vypnutom „obnoviť sessiony“ sa pri prvom spustení po štarte začína nová session
    // Spúšťač si pokračovanie rieši sám – sessionId sa neposiela. Shell je čistý lokálny
    // terminál, ten pokračovanie nepozná – nový shell sa spustí vždy.
    const sessionId =
      kind === 'login' || kind === 'launcher' || kind === 'shell'
        ? null
        : firstSpawnRef.current && !restoreRef.current && !forceResumeRef.current
          ? null
          : sessionIdRef.current;
    firstSpawnRef.current = false;
    forceResumeRef.current = false;
    try {
      const opts = { tabId: t.id, kind, folder: t.folder || '', cols: inst.term.cols, rows: inst.term.rows };
      if (kind !== 'shell') opts.sessionId = sessionId;
      if (kind === 'claude') opts.appearance = themeRef.current.appearance;
      if (kind === 'launcher') {
        opts.launcher = launcher;
        opts.launcherArgs = t.launcherArgs || '';
        opts.launchersDir = getState().settings.launchersDir || '';
      }
      const res = await ptySpawn(opts, (bytes) => inst.term.write(bytes));
      if (instRef.current !== inst) {
        // tab medzitým zanikol
        ptyKill(res.ptyId).catch(() => {});
        return;
      }
      ptyIdRef.current = res.ptyId;
      if (notifyRemoteRef.current) onStartedRef.current?.(t.id, res.ptyId);
      if (kind === 'claude' && res.sessionId && res.sessionId !== sessionIdRef.current) {
        sessionIdRef.current = res.sessionId;
        onSessionId(t.id, res.sessionId);
      }
      if (seenExitsRef.current.has(res.ptyId)) {
        markEnded(seenExitsRef.current.get(res.ptyId));
        return;
      }
      setPhase('running');
      ptyResize(res.ptyId, inst.term.cols, inst.term.rows).catch(() => {});
    } catch (e) {
      setError(String(e));
      setPhase('error');
    }
  }, [markEnded, onSessionId, setPhase]);
  startRef.current = start;

  // Prvé zobrazenie → aktivácia (xterm sa vytvára až teraz); telefón ho vie aktivovať aj na pozadí
  useEffect(() => {
    if ((shown || forceStart) && !activated) {
      // telefón požiadal o tento tab → aj pri vypnutom obnovovaní pokračuj v konverzácii
      if (forceStart) forceResumeRef.current = true;
      setActivated(true);
    }
  }, [shown, forceStart, activated]);

  // Telefón požiadal o spustenie zastavenej session → pokračuj v konverzácii (--resume)
  const restartRef = useRef(restartToken);
  useEffect(() => {
    if (restartToken === restartRef.current) return;
    restartRef.current = restartToken;
    forceResumeRef.current = true;
    if (!activated) return; // vytvorenie terminálu spustí session samo
    const phase = phaseRef.current;
    if (phase === 'running' || phase === 'starting') {
      forceResumeRef.current = false;
      return;
    }
    startRef.current?.();
  }, [restartToken, activated]);

  // Vytvorenie terminálu + spustenie session. Cleanup rieši aj React StrictMode (dvojitý efekt).
  useEffect(() => {
    if (!activated) return undefined;
    const container = containerRef.current;
    const inst = createTerminal(
      container,
      themeRef.current,
      zoomRef.current,
      onOpenUrlRef.current ? (uri, ev) => onOpenUrlRef.current(uri, ev) : null,
    );
    instRef.current = inst;
    const { term } = inst;
    // shell je obyčajný terminál – obrázok zo schránky nemá komu odovzdať
    const shell = tabRef.current.kind === 'shell';

    const running = () => ptyIdRef.current && phaseRef.current === 'running';
    // titulok od claude = či práve pracuje (aktualizácia čaká, kým nedokončí)
    term.onTitleChange((title) => setTabTitle(tabRef.current.id, title));
    // OSC 52 = „daj toto do schránky“. Claude na celej obrazovke si myš kreslí sám a označený
    // text po pustení myši pošle takto (xterm.js ho bez obsluhy zahodí). Zápis cez Rust.
    term.parser.registerOscHandler(52, (data) => {
      const text = decodeOsc52(data);
      if (text) clipboardWriteText(text).catch((e) => showToast(`Kopírovanie zlyhalo: ${e}`, 6000));
      return true;
    });

    term.onData((data) => {
      // píše sa na Macu → veľkosť terminálu patrí desktopu, nie mobilu
      if (remoteOwnerRef.current) onReturnSizeRef.current?.(tabRef.current.id);
      if (running()) ptyWrite(ptyIdRef.current, data).catch(() => {});
    });

    const imagePaste = () => {
      if (shell) return; // \x16 by shellu poslal len smeti
      if (running()) pasteImage(ptyIdRef.current);
    };
    // Linux: Ctrl+Shift+V – obrázok → \x16, inak text v bracketed paste, prázdna schránka = nič
    const linuxPaste = async () => {
      if (!running()) return;
      try {
        if (!shell && (await clipboardHasImage())) {
          imagePaste();
          return;
        }
        const text = await clipboardReadText();
        if (text && running()) ptyWrite(ptyIdRef.current, bracketed(text)).catch(() => {});
      } catch (e) {
        console.error('Vloženie zo schránky zlyhalo:', e);
      }
    };

    // Linux: výber terminálu (Shift + ťahanie, keď myš zachytáva claude) do schránky cez Rust,
    // WebKitGTK nepustí navigator.clipboard.writeText. Výber od claude ide cez OSC 52 vyššie.
    const linuxCopy = () => {
      if (!term.hasSelection()) return false;
      clipboardWriteText(term.getSelection())
        .then(() => showToast('Skopírované'))
        .catch((e) => showToast(`Kopírovanie zlyhalo: ${e}`, 6000));
      return true;
    };
    linuxCopyRef.current = linuxCopy;
    linuxPasteRef.current = linuxPaste;

    term.attachCustomKeyEventHandler((ev) => {
      const mod = ev.metaKey && !ev.ctrlKey && !ev.altKey;
      if (ev.key === 'Enter' && ev.shiftKey && !mod) {
        if (ev.type === 'keydown' && running()) {
          ev.preventDefault();
          ptyWrite(ptyIdRef.current, '\x1b\r').catch(() => {});
        }
        return false;
      }
      if (isLinux) {
        // Ctrl+C / Ctrl+V bez Shiftu idú nezmenené do claude (prerušenie, vlastné vloženie obrázka)
        if (matchShortcut(ev, 'copy')) {
          if (ev.type === 'keydown') {
            ev.preventDefault();
            linuxCopy();
          }
          return false;
        }
        if (matchShortcut(ev, 'paste')) {
          if (ev.type === 'keydown') {
            ev.preventDefault(); // bez tohto by WebKitGTK vyvolal ešte aj `paste` event
            linuxPaste();
          }
          return false;
        }
        // Skratky panelu spracuje window keydown; do claude nesmú doraziť
        if (
          ['newTab', 'closeTab', 'zoomIn', 'zoomOut', 'zoomReset', 'quit'].some((a) => matchShortcut(ev, a)) ||
          tabShortcutIndex(ev)
        ) {
          return false;
        }
        return true;
      }
      if (mod) {
        const k = ev.key.toLowerCase();
        if (k === 'c') {
          if (!term.hasSelection()) return true;
          if (ev.type === 'keydown') navigator.clipboard.writeText(term.getSelection()).catch(() => {});
          return false;
        }
        // Skratky panelu spracuje window keydown; do claude nesmú doraziť
        if (['t', 'w', '=', '+', '-', '0'].includes(k) || /^[1-9]$/.test(k)) return false;
      }
      return true;
    });

    const onPaste = (ev) => {
      const cd = ev.clipboardData;
      const hasImage =
        !!cd &&
        (Array.from(cd.items || []).some((i) => i.kind === 'file' && i.type.startsWith('image/')) ||
          Array.from(cd.files || []).some((f) => f.type.startsWith('image/')));
      const text = cd ? cd.getData('text/plain') : '';
      if (hasImage) {
        // shell obrázok nepozná – keď je pri ňom aj text, nechá ho vložiť xterm sám
        if (shell && text) return;
        ev.preventDefault();
        ev.stopPropagation();
        imagePaste();
      } else if (!text) {
        // prázdny text: xterm by aj tak nič nevložil; skús, či v schránke nie je obrázok
        ev.preventDefault();
        ev.stopPropagation();
        if (!shell) {
          clipboardHasImage()
            .then((yes) => yes && imagePaste())
            .catch(() => {});
        }
      }
    };
    container.addEventListener('paste', onPaste, true);

    const ro = new ResizeObserver(() => {
      if (shownRef.current) fitAndSync();
    });
    ro.observe(wrapRef.current);

    registerApi(tabRef.current.id, {
      focus: () => term.focus(),
      ptyId: () => ptyIdRef.current,
      // po návrate veľkosti z mobilu (remote-size owner desktop)
      refit: () => fitAndSync(),
    });

    // Odložené, aby StrictMode nespustil session dvakrát
    const timer = setTimeout(() => startRef.current?.(), 0);

    return () => {
      clearTimeout(timer);
      container.removeEventListener('paste', onPaste, true);
      ro.disconnect();
      registerApi(tabRef.current.id, null);
      forgetTab(tabRef.current.id);
      instRef.current = null;
      inst.dispose();
    };
  }, [activated, fitAndSync, registerApi]);

  // Koniec procesu
  useEffect(() => {
    const unlisten = onPtyExit(({ ptyId, code }) => {
      seenExitsRef.current.set(ptyId, code);
      if (ptyId === ptyIdRef.current && phaseRef.current !== 'ended') markEnded(code);
    });
    return () => {
      unlisten.then((fn) => fn());
    };
  }, [markEnded]);

  // Živá zmena témy a zoomu.
  // Spúšťače si farby terminálu nastavujú samy (OSC 4/10/11/12). Zmena témy appky ich
  // v tabe so spúšťačom prepíše témou appky (setTheme sa aplikuje znova) – je to zámer.
  useEffect(() => {
    const inst = instRef.current;
    if (!inst) return;
    inst.setTheme(theme, fontZoom);
    fitAndSync();
  }, [theme, fontZoom, activated, fitAndSync]);

  // Zobrazenie tabu: prepočítaj veľkosť; fokus dostane len aktívny tab
  useEffect(() => {
    if (!shown || !instRef.current) return undefined;
    const raf = requestAnimationFrame(() => {
      fitAndSync();
      if (focused) instRef.current?.term.focus();
    });
    return () => cancelAnimationFrame(raf);
  }, [shown, focused, activated, fitAndSync]);

  const ended = phase === 'ended';
  const failed = phase === 'error';
  const isLogin = tab.kind === 'login';
  const isShell = tab.kind === 'shell';
  const restart = () => {
    instRef.current?.term.write('\r\n');
    start();
  };

  // Linux: natívne menu WebKitGTK o výbere v xterme nevie (Kopírovať je sivé), preto vlastné
  const onContextMenu = (e) => {
    if (!isLinux) return;
    e.preventDefault();
    const term = instRef.current?.term;
    const items = [];
    if (term?.hasSelection()) items.push({ label: 'Kopírovať', onClick: () => linuxCopyRef.current?.() });
    items.push({ label: 'Vložiť', onClick: () => linuxPasteRef.current?.() });
    setMenu({ x: e.clientX, y: e.clientY, items });
  };
  const closeMenu = useCallback(() => {
    setMenu(null);
    instRef.current?.term.focus();
  }, []);

  return (
    <div
      ref={wrapRef}
      className={`claude-term-wrap${shown ? '' : ' hidden'}${pane ? ' pane' : ''}${pane?.index === 0 ? ' first' : ''}${pane && focused ? ' focused' : ''}`}
      style={pane ? { left: `${(pane.index * 100) / pane.count}%`, width: `${100 / pane.count}%` } : undefined}
      // klik do panelu vedľa seba ho spraví aktívnym (šablóny, pustenie súboru, skratky idú doň);
      // klik počas „veľkosť ovláda mobil“ ju vráti desktopu
      onPointerDownCapture={() => {
        if (remoteOwner) onReturnSize?.(tab.id);
        if (pane && !focused) onActivate?.(tab.id);
      }}
    >
      <div ref={containerRef} className="claude-term" onContextMenu={onContextMenu} />
      {remoteOwner && (
        <button type="button" className="claude-size-note" onClick={() => onReturnSize?.(tab.id)}>
          📱 Veľkosť ovláda mobil — kliknutím vrátiť
        </button>
      )}
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={closeMenu} />}
      {isLogin && ended && exitCode === 0 && (
        <div className="claude-overlay">
          <div className="claude-overlay-card">
            <strong>Prihlásenie hotové ✓</strong>
            <p className="claude-overlay-sub">
              {loginAccount ? <>Účet: <b className="claude-overlay-account">{loginAccount}</b></> : 'Účet je prihlásený.'}
            </p>
            <p className="claude-overlay-sub">
              Nie je to správny účet? Prehliadač použil ten, ktorý v ňom bol prihlásený na claude.ai. Odhlás ho tam
              (alebo otvor odkaz v súkromnom okne) a daj „Prihlásiť iný účet“.
            </p>
            <div className="claude-overlay-actions">
              <button className="claude-btn" onClick={restart}>
                Prihlásiť iný účet
              </button>
              <button className="claude-btn primary" onClick={() => onLoginDone?.(tab.id)}>
                Nová Claude session
              </button>
            </div>
          </div>
        </div>
      )}
      {(failed || (ended && !(isLogin && exitCode === 0))) && (
        <div className="claude-overlay">
          <div className="claude-overlay-card">
            <strong>
              {failed
                ? isShell
                  ? 'Terminál sa nespustil'
                  : 'Session sa nespustila'
                : isLogin
                  ? 'Prihlásenie sa nepodarilo'
                  : isShell
                    ? 'Terminál skončil'
                    : 'Session skončila'}
            </strong>
            {failed && <p className="claude-overlay-error">{error}</p>}
            {ended && exitCode != null && <p className="claude-overlay-sub">Kód ukončenia: {exitCode}</p>}
            <button className="claude-btn primary" onClick={restart}>
              {failed || isLogin ? 'Skúsiť znova' : 'Spustiť znova'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
