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

export default function TerminalView({ tab, shown, theme, fontZoom, restoreSessions, onRuntime, onSessionId, registerApi, onLoginDone }) {
  const wrapRef = useRef(null);
  const containerRef = useRef(null);
  const instRef = useRef(null);
  const ptyIdRef = useRef(null);
  const phaseRef = useRef('idle'); // idle | starting | running | ended | error
  const sessionIdRef = useRef(tab.sessionId || null);
  const firstSpawnRef = useRef(true);
  const seenExitsRef = useRef(new Map());
  const startRef = useRef(null);

  // Najnovšie hodnoty pre callbacky, ktoré žijú dlhšie než jeden render
  const tabRef = useRef(tab);
  tabRef.current = tab;
  const themeRef = useRef(theme);
  themeRef.current = theme;
  const zoomRef = useRef(fontZoom);
  zoomRef.current = fontZoom;
  const restoreRef = useRef(restoreSessions);
  restoreRef.current = restoreSessions;
  const shownRef = useRef(shown);
  shownRef.current = shown;

  const [activated, setActivated] = useState(false);
  const [phase, setPhaseState] = useState('idle');
  const [exitCode, setExitCode] = useState(null);
  const [error, setError] = useState(null);
  const [loginAccount, setLoginAccount] = useState(null);
  const [menu, setMenu] = useState(null); // Linux: vlastné menu na pravom tlačidle
  const linuxCopyRef = useRef(null);
  const lastSelectionRef = useRef(''); // Linux: posledný výber, aj keď ho xterm medzičasom zrušil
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
    const launcher = t.kind === 'login' ? null : t.launcher || null;
    const kind = t.kind === 'login' ? 'login' : launcher ? 'launcher' : 'claude';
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
    // Spúšťač si pokračovanie rieši sám – sessionId sa neposiela
    const sessionId =
      kind === 'login' || kind === 'launcher' ? null : firstSpawnRef.current && !restoreRef.current ? null : sessionIdRef.current;
    firstSpawnRef.current = false;
    try {
      const opts = { tabId: t.id, kind, folder: t.folder || '', cols: inst.term.cols, rows: inst.term.rows, sessionId };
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

  // Prvé zobrazenie → aktivácia (xterm sa vytvára až teraz)
  useEffect(() => {
    if (shown && !activated) setActivated(true);
  }, [shown, activated]);

  // Vytvorenie terminálu + spustenie session. Cleanup rieši aj React StrictMode (dvojitý efekt).
  useEffect(() => {
    if (!activated) return undefined;
    const container = containerRef.current;
    const inst = createTerminal(container, themeRef.current, zoomRef.current);
    instRef.current = inst;
    const { term } = inst;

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
      if (running()) ptyWrite(ptyIdRef.current, data).catch(() => {});
    });

    const imagePaste = () => {
      if (running()) pasteImage(ptyIdRef.current);
    };
    // Linux: Ctrl+Shift+V – obrázok → \x16, inak text v bracketed paste, prázdna schránka = nič
    const linuxPaste = async () => {
      if (!running()) return;
      try {
        if (await clipboardHasImage()) {
          imagePaste();
          return;
        }
        const text = await clipboardReadText();
        if (text && running()) ptyWrite(ptyIdRef.current, bracketed(text)).catch(() => {});
      } catch (e) {
        console.error('Vloženie zo schránky zlyhalo:', e);
      }
    };

    // Linux: výber do schránky cez Rust (WebKitGTK nepustí navigator.clipboard.writeText).
    // Xterm výber na Linuxe stráca (napr. pri pravom kliknutí), preto sa kopíruje už pri
    // označení a Cmd+C / menu použijú posledný výber, kým sa nezačne písať.
    const linuxCopy = () => {
      const text = term.hasSelection() ? term.getSelection() : lastSelectionRef.current;
      if (!text) return false;
      clipboardWriteText(text)
        .then(() => showToast('Skopírované'))
        .catch((e) => showToast(`Kopírovanie zlyhalo: ${e}`, 6000));
      return true;
    };
    linuxCopyRef.current = linuxCopy;
    if (isLinux) {
      let selTimer = null;
      term.onSelectionChange(() => {
        if (!term.hasSelection()) return;
        lastSelectionRef.current = term.getSelection();
        // počas ťahania myšou sa výber mení stále, do schránky až keď sa ustáli
        clearTimeout(selTimer);
        selTimer = setTimeout(() => {
          if (term.hasSelection()) linuxCopy();
        }, 200);
      });
      term.onKey(() => {
        lastSelectionRef.current = '';
      });
    }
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
        ev.preventDefault();
        ev.stopPropagation();
        imagePaste();
      } else if (!text) {
        // prázdny text: xterm by aj tak nič nevložil; skús, či v schránke nie je obrázok
        ev.preventDefault();
        ev.stopPropagation();
        clipboardHasImage()
          .then((yes) => yes && imagePaste())
          .catch(() => {});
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

  // Zobrazenie tabu: prepočítaj veľkosť a daj fokus
  useEffect(() => {
    if (!shown || !instRef.current) return undefined;
    const raf = requestAnimationFrame(() => {
      fitAndSync();
      instRef.current?.term.focus();
    });
    return () => cancelAnimationFrame(raf);
  }, [shown, activated, fitAndSync]);

  const ended = phase === 'ended';
  const failed = phase === 'error';
  const isLogin = tab.kind === 'login';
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
    if (term?.hasSelection() || lastSelectionRef.current) items.push({ label: 'Kopírovať', onClick: () => linuxCopyRef.current?.() });
    items.push({ label: 'Vložiť', onClick: () => linuxPasteRef.current?.() });
    setMenu({ x: e.clientX, y: e.clientY, items });
  };
  const closeMenu = useCallback(() => {
    setMenu(null);
    instRef.current?.term.focus();
  }, []);

  return (
    <div ref={wrapRef} className={`claude-term-wrap${shown ? '' : ' hidden'}`}>
      <div ref={containerRef} className="claude-term" onContextMenu={onContextMenu} />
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
            <strong>{failed ? 'Session sa nespustila' : isLogin ? 'Prihlásenie sa nepodarilo' : 'Session skončila'}</strong>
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
