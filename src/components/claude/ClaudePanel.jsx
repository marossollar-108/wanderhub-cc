import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { openUrl } from '@tauri-apps/plugin-opener';
import { ptyKill, ptyWrite, remoteSizeOwner, remoteTabReady, onRemoteNewTab, onRemoteOpenTab, onRemoteSize, onRemoteClients } from '../../api.js';
import { isLinux, matchShortcut, tabShortcutIndex, shortcutLabel } from '../../platform.js';
import { useAppState, updateState, getState } from '../../store.js';
import { BUILTIN_THEMES, resolveChatTheme, resolveTabTheme } from '../../terminal/themes.js';
import TabBar, { FontZoom } from './TabBar.jsx';
import TerminalView from './TerminalView.jsx';
import ChatView from './ChatView.jsx';
import TemplateBar from './TemplateBar.jsx';
import NewTabDialog from './NewTabDialog.jsx';
import BrowserPane from '../browser/BrowserPane.jsx';
import ConfirmDialog from './ConfirmDialog.jsx';
import LauncherArgsDialog from './LauncherArgsDialog.jsx';
import Toast from './Toast.jsx';
import { showToast } from './toast.js';
import {
  ZOOM_MAX,
  ZOOM_MIN,
  bracketed,
  canChat,
  escapePath,
  launcherTab,
  moveTabNear,
  moveTabToGroupEnd,
  newId,
  visiblePanes,
  withTabs,
  withFolderTheme,
  withGroupSplit,
  withLinkSplit,
  withPinned,
  withTabSplit,
} from './tabLogic.js';

const LOGIN_LABEL = 'Prihlásenie';

export default function ClaudePanel({ isVisible }) {
  const storeTabs = useAppState((s) => s.tabs);
  const groups = useAppState((s) => s.groups);
  const settings = useAppState((s) => s.settings);
  const customThemes = useAppState((s) => s.terminalThemes);
  const folderThemes = useAppState((s) => s.folderThemes);
  const allThemes = useMemo(() => [...BUILTIN_THEMES, ...customThemes], [customThemes]);
  const templates = useAppState((s) => s.templates);

  const [loginTabs, setLoginTabs] = useState([]); // v store sa neukladajú
  const [activeId, setActiveId] = useState(() => {
    const s = getState();
    return s.tabs.some((t) => t.id === s.activeTabId) ? s.activeTabId : s.tabs[0]?.id ?? null;
  });
  const [runtime, setRuntime] = useState({}); // tabId -> { status, ptyId }
  // Remote z mobilu: ktoré taby treba spustiť (rastúci token = reštart), čí telefón drží
  // veľkosť terminálu a koľko telefónov je pripojených na ktorý tab.
  const [remoteRun, setRemoteRun] = useState({});
  const [remoteSize, setRemoteSize] = useState({});
  const [remoteClients, setRemoteClients] = useState({});
  const [dialog, setDialog] = useState(null);
  const [dropActive, setDropActive] = useState(false);
  const [host, setHost] = useState(null);

  const runtimeRef = useRef({});
  const apisRef = useRef({}); // tabId -> { focus, ptyId, insertText?, sendText? }
  // taby prepnuté terminál ↔ chat: pri ďalšom spustení pokračujú v konverzácii aj bez „obnoviť sessiony“
  const switchedRef = useRef(new Set());

  const tabs = useMemo(() => [...storeTabs, ...loginTabs], [storeTabs, loginTabs]);

  // Najnovší stav pre handlery registrované raz (okno, udalosti)
  const live = useRef({});
  live.current = { tabs, activeId, isVisible, dialog };

  useEffect(() => {
    setHost(document.getElementById('topbar-center'));
  }, []);

  // Aktívny tab musí existovať
  useEffect(() => {
    if (tabs.length === 0) {
      if (activeId !== null) setActiveId(null);
    } else if (!tabs.some((t) => t.id === activeId)) {
      setActiveId(tabs[0].id);
    }
  }, [tabs, activeId]);

  // --- runtime stav sessionov ---
  const onRuntime = useCallback((tabId, patch) => {
    runtimeRef.current = { ...runtimeRef.current, [tabId]: { ...runtimeRef.current[tabId], ...patch } };
    setRuntime(runtimeRef.current);
  }, []);

  const onSessionId = useCallback((tabId, sessionId) => {
    updateState((s) => ({ ...s, tabs: s.tabs.map((t) => (t.id === tabId ? { ...t, sessionId } : t)) }));
  }, []);

  const registerApi = useCallback((tabId, api) => {
    if (api) apisRef.current[tabId] = api;
    else delete apisRef.current[tabId];
  }, []);

  const runningCount = () => Object.values(runtimeRef.current).filter((r) => r.status === 'running').length;

  // --- taby ---
  const select = useCallback((id) => {
    setActiveId(id);
    if (getState().tabs.some((t) => t.id === id)) {
      updateState((s) => (s.activeTabId === id ? s : { ...s, activeTabId: id }));
    }
    window.dispatchEvent(new CustomEvent('whcc:show-claude'));
  }, []);

  const patchTab = useCallback((id, patch) => {
    setLoginTabs((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)));
    updateState((s) =>
      s.tabs.some((t) => t.id === id) ? { ...s, tabs: s.tabs.map((t) => (t.id === id ? { ...t, ...patch } : t)) } : s,
    );
  }, []);

  const createTab = ({ folder, label, color, themeId, view }) => {
    const id = newId('tab');
    const tab = { id, label, color: color || null, folder: folder || '', groupId: null, sessionId: null };
    if (themeId) tab.themeId = themeId;
    if (view === 'chat') tab.view = 'chat';
    updateState((s) => ({
      ...s,
      activeTabId: id,
      tabs: [...s.tabs, tab],
      folderThemes: withFolderTheme(s.folderThemes, tab.folder, themeId),
    }));
    setActiveId(id);
    setDialog(null);
  };

  const createShellTab = ({ folder, label, color }) => {
    const id = newId('tab');
    const tab = { id, kind: 'shell', label, color: color || null, folder: folder || '', groupId: null };
    updateState((s) => ({ ...s, activeTabId: id, tabs: [...s.tabs, tab] }));
    setActiveId(id);
    setDialog(null);
  };

  // Vstavaný prehliadač: tab so sheetmi. S `sourceTabId` sa ukáže vedľa zdroja
  // (odkaz z terminálu), inak ako bežný nový tab.
  const createBrowserTab = ({ url = '', sourceTabId = null } = {}) => {
    // vstavaný prehliadač zatiaľ existuje len na Linuxe
    if (!isLinux) {
      showToast('Vstavaný prehliadač je zatiaľ len na Linuxe.');
      return;
    }
    const id = newId('tab');
    const sheetId = newId('sheet');
    const tab = {
      id,
      kind: 'browser',
      label: 'Prehliadač',
      color: null,
      groupId: null,
      browser: { sheets: [{ id: sheetId, url, title: '' }], activeSheetId: sheetId },
    };
    updateState((s) => {
      let next = withTabs({ ...s, activeTabId: id, tabs: [...s.tabs, tab] });
      if (sourceTabId) next = withLinkSplit(next, sourceTabId, id);
      return { ...next, activeTabId: id };
    });
    setActiveId(id);
    setDialog(null);
  };

  const updateBrowserTab = useCallback((nextTab) => {
    updateState((s) => ({
      ...s,
      tabs: s.tabs.map((t) => (t.id === nextTab.id ? nextTab : t)),
    }));
  }, []);

  // odkaz z terminálu: Cmd/Ctrl+klik = systémový, inak vstavaný prehliadač vedľa terminálu
  const openTerminalLink = useCallback((uri, event, sourceTabId = null) => {
    // modifikátor alebo platforma bez vstavaného prehliadača = systémový prehliadač
    if (event?.metaKey || event?.ctrlKey || !isLinux) {
      openUrl(uri).catch(() => {});
      return;
    }
    // zdrojom je panel, v ktorom sa na odkaz kliklo (pri „vedľa seba“ nemusí byť aktívny)
    createBrowserTab({ url: uri, sourceTabId: sourceTabId || live.current.activeId });
  }, []);

  const createLauncherTab = (launcher, args) => {
    const id = newId('tab');
    updateState((s) => ({ ...s, activeTabId: id, tabs: [...s.tabs, launcherTab(id, launcher, args)] }));
    setActiveId(id);
    setDialog(null);
  };

  const openLoginTab = useCallback(() => {
    const existing = live.current.tabs.find((t) => t.kind === 'login');
    if (existing) {
      setActiveId(existing.id);
      return;
    }
    const id = newId('login');
    setLoginTabs((prev) => [...prev, { id, kind: 'login', label: LOGIN_LABEL, color: null, folder: '', groupId: null }]);
    setActiveId(id);
  }, []);

  // --- Remote z mobilu ---
  // Nový tab z telefónu: založ ho, ale neaktivuj ho na desktope; spustí sa na pozadí.
  const createRemoteTab = useCallback((p) => {
    const id = p?.tabId;
    if (!id || getState().tabs.some((t) => t.id === id)) return;
    const tab =
      p.kind === 'shell'
        ? { id, kind: 'shell', label: p.label || 'Terminál', color: null, folder: p.folder || '', groupId: null }
        : { id, label: p.label || 'Claude', color: null, folder: p.folder || '', groupId: null, sessionId: null };
    updateState((s) => ({ ...s, tabs: [...s.tabs, tab] }));
    setRemoteRun((prev) => ({ ...prev, [id]: (prev[id] || 0) + 1 }));
  }, []);

  // Telefón chce spustiť zastavenú session → terminál v tabu ju spustí s --resume.
  const requestRemoteRun = useCallback((id) => {
    if (!id || !getState().tabs.some((t) => t.id === id)) return;
    setRemoteRun((prev) => ({ ...prev, [id]: (prev[id] || 0) + 1 }));
  }, []);

  // „Veľkosť ovláda mobil“ → klik vráti veľkosť tomuto oknu.
  const returnSize = useCallback((tabId) => {
    remoteSizeOwner(tabId, 'desktop').catch(() => {});
    apisRef.current[tabId]?.refit?.();
    setRemoteSize((prev) => {
      if (!prev[tabId]) return prev;
      const next = { ...prev };
      delete next[tabId];
      return next;
    });
  }, []);

  // Desktop sa pripája k serveru raz; handlery čítajú store, nie uzavretý stav.
  useEffect(() => {
    const unlisteners = [
      onRemoteNewTab((p) => createRemoteTab(p)),
      onRemoteOpenTab((p) => requestRemoteRun(p?.tabId)),
      onRemoteSize((p) => {
        setRemoteSize((prev) => {
          const next = { ...prev };
          if (p?.owner === 'remote') next[p.tabId] = 'remote';
          else delete next[p.tabId];
          return next;
        });
        // telefón pustil veľkosť → desktop sa prepočíta a pošle pty_resize
        if (p?.owner === 'desktop') apisRef.current[p.tabId]?.refit?.();
      }),
      onRemoteClients((p) => {
        setRemoteClients((prev) => ({ ...prev, [p.tabId]: p.count || 0 }));
      }),
    ];
    return () => {
      unlisteners.forEach((u) => u.then((fn) => fn()));
    };
  }, [createRemoteTab, requestRemoteRun]);

  // Tab spustený na žiadosť telefónu → server dostane ptyId (inak by čakal do timeoutu).
  const notifyRemoteStarted = useCallback((tabId, ptyId) => {
    remoteTabReady(tabId, ptyId).catch(() => {});
  }, []);

  const doClose = (id) => {
    const rt = runtimeRef.current[id];
    if (rt?.ptyId && (rt.status === 'running' || rt.status === 'starting')) ptyKill(rt.ptyId).catch(() => {});
    const list = live.current.tabs;
    const idx = list.findIndex((t) => t.id === id);
    if (live.current.activeId === id) {
      const rest = list.filter((t) => t.id !== id);
      const next = rest[Math.min(idx, rest.length - 1)] || null;
      setActiveId(next ? next.id : null);
      if (next && getState().tabs.some((t) => t.id === next.id)) {
        updateState((s) => ({ ...s, activeTabId: next.id }));
      }
    }
    setLoginTabs((prev) => prev.filter((t) => t.id !== id));
    updateState((s) => {
      if (!s.tabs.some((t) => t.id === id)) return s;
      const next = withTabs(
        s,
        s.tabs.filter((t) => t.id !== id),
      );
      return s.activeTabId === id ? { ...next, activeTabId: null } : next;
    });
    const { [id]: _removed, ...rest } = runtimeRef.current;
    runtimeRef.current = rest;
    setRuntime(rest);
    // remote stav zatvoreného tabu už netreba (posledný telefón sa odpojí sám)
    const drop = (obj) => {
      const { [id]: _x, ...keep } = obj;
      return keep;
    };
    setRemoteRun(drop);
    setRemoteSize(drop);
    setRemoteClients(drop);
  };

  const requestClose = (id) => {
    const tab = live.current.tabs.find((t) => t.id === id);
    if (!tab) return;
    if (runtimeRef.current[id]?.status === 'running') {
      setDialog({
        type: 'confirm',
        title: 'Zavrieť tab?',
        message: `„${tab.label}“ ešte beží. Zavrieť tab a ukončiť session?`,
        confirmLabel: 'Zavrieť',
        danger: true,
        onConfirm: () => {
          setDialog(null);
          doClose(id);
        },
      });
    } else {
      doClose(id);
    }
  };

  // --- skupiny a ťahanie ---
  const groupActions = {
    assignGroup: (tabId, groupId) =>
      updateState((s) =>
        withTabs(s, s.tabs.map((t) => (t.id === tabId ? { ...t, groupId: groupId || null, pinned: false } : t))),
      ),
    newGroupFromTab: (tabId) => {
      const id = newId('grp');
      updateState((s) =>
        withTabs(
          s,
          s.tabs.map((t) => (t.id === tabId ? { ...t, groupId: id, pinned: false } : t)),
          [...s.groups, { id, name: `Skupina ${s.groups.length + 1}`, color: null, collapsed: false }],
        ),
      );
      return id;
    },
    renameGroup: (id, name) => {
      const n = name.trim();
      if (!n) return;
      updateState((s) => ({ ...s, groups: s.groups.map((g) => (g.id === id ? { ...g, name: n } : g)) }));
    },
    setGroupColor: (id, color) =>
      updateState((s) => ({ ...s, groups: s.groups.map((g) => (g.id === id ? { ...g, color } : g)) })),
    toggleGroup: (id) =>
      updateState((s) => ({
        ...s,
        groups: s.groups.map((g) => (g.id === id ? { ...g, collapsed: !g.collapsed } : g)),
      })),
    dissolveGroup: (id) =>
      updateState((s) => withTabs(s, s.tabs.map((t) => (t.groupId === id ? { ...t, groupId: null } : t)))),
    moveTab: (dragged, target, side) => updateState((s) => withTabs(s, moveTabNear(s.tabs, dragged, target, side))),
    dropOnGroup: (dragged, groupId) => updateState((s) => withTabs(s, moveTabToGroupEnd(s.tabs, dragged, groupId))),
    dropToEnd: (dragged) => updateState((s) => withTabs(s, moveTabToGroupEnd(s.tabs, dragged, null))),
    // vedľa seba: celá skupina naraz, alebo jednotlivé taby (pridanie berie aj aktívny tab skupiny)
    splitGroup: (groupId, on) => {
      updateState((s) => withGroupSplit(s, groupId, on));
      const active = live.current.tabs.find((t) => t.id === live.current.activeId);
      if (on && active?.groupId !== groupId) {
        const first = getState().tabs.find((t) => t.groupId === groupId);
        if (first) select(first.id);
      }
    },
    splitTab: (tabId, on) => {
      updateState((s) => withTabSplit(s, tabId, on, live.current.activeId));
      // tab vybratý z „vedľa seba“ sa ukáže sám na celé okno
      select(tabId);
    },
    pinTab: (tabId, on) => updateState((s) => withPinned(s, tabId, on)),
  };

  const barActions = {
    ...groupActions,
    select,
    close: requestClose,
    newTab: () => setDialog({ type: 'new' }),
    newBrowser: () => createBrowserTab(),
    renameTab: (id, label) => label.trim() && patchTab(id, { label: label.trim() }),
    setTabColor: (id, color) => patchTab(id, { color }),
    // téma len pre chatový pohľad (inak platí téma okna)
    setTabChatTheme: (id, chatThemeId) => patchTab(id, { chatThemeId }),
    setTabTheme: (id, themeId) => {
      const tab = storeTabs.find((t) => t.id === id);
      if (!tab) return; // login tab nie je v store
      patchTab(id, { themeId });
      // tab z priečinka si tému zapamätá pre ten priečinok (spúšťač nie, nemá priečinok)
      if (!tab.launcher) updateState((s) => ({ ...s, folderThemes: withFolderTheme(s.folderThemes, tab.folder, themeId) }));
      const st = runtimeRef.current[id]?.status;
      if (st === 'running' || st === 'starting') {
        showToast('Farby Claude sa zladia s oknom po ďalšom spustení session.', 3000);
      }
    },
    // chat ↔ terminál: bežiaci proces sa ukončí a nový pokračuje v tej istej konverzácii (--resume)
    setTabView: (id, view) => {
      const tab = live.current.tabs.find((t) => t.id === id);
      if (!tab || !canChat(tab)) return;
      const next = view === 'chat' ? 'chat' : null;
      if ((tab.view || null) === next) return;
      const rt = runtimeRef.current[id];
      // terminál sa pri odmontovaní sám nezabije (chat áno)
      if (!tab.view && rt?.ptyId && (rt.status === 'running' || rt.status === 'starting')) ptyKill(rt.ptyId).catch(() => {});
      switchedRef.current.add(id);
      onRuntime(id, { status: 'idle', ptyId: null });
      patchTab(id, { view: next });
    },
    editLauncherArgs: (id) => {
      const tab = live.current.tabs.find((t) => t.id === id);
      if (tab) setDialog({ type: 'args', tabId: id, label: tab.label, value: tab.launcherArgs || '' });
    },
  };

  // --- zoom ---
  const changeZoom = (fn) =>
    updateState((s) => {
      const z = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, fn(s.settings.fontZoom || 0)));
      return z === s.settings.fontZoom ? s : { ...s, settings: { ...s.settings, fontZoom: z } };
    });

  // tlačidlá A− / A+ v lište: po kliknutí späť fokus do aktívneho vlákna
  const zoomFromBar = (d) => {
    changeZoom((z) => z + d);
    apisRef.current[live.current.activeId]?.focus();
  };

  // --- klávesy (nový/zavrieť/prepnúť tab, zoom, ukončenie podľa platformy); kopírovanie, vkladanie a Shift+Enter rieši terminál ---
  const keyRef = useRef(null);
  keyRef.current = (e) => {
    if (!live.current.isVisible || live.current.dialog) return;
    const tabNo = tabShortcutIndex(e);
    let handled = true;
    if (matchShortcut(e, 'newTab')) setDialog({ type: 'new' });
    else if (matchShortcut(e, 'closeTab')) {
      if (live.current.activeId) requestClose(live.current.activeId);
    } else if (tabNo) {
      const t = live.current.tabs[tabNo - 1];
      if (t) select(t.id);
    } else if (matchShortcut(e, 'zoomIn')) changeZoom((z) => z + 1);
    else if (matchShortcut(e, 'zoomOut')) changeZoom((z) => z - 1);
    else if (matchShortcut(e, 'zoomReset')) changeZoom(() => 0);
    else if (isLinux && matchShortcut(e, 'quit')) {
      // Rust premení zatvorenie okna na `close-requested`; potvrdenie rieši onQuit nižšie
      getCurrentWindow().close().catch((err) => console.error('Zatvorenie okna zlyhalo:', err));
    } else handled = false;
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  };
  useEffect(() => {
    const onKey = (e) => keyRef.current(e);
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  // --- udalosti z App ---
  useEffect(() => {
    const onLogin = () => openLoginTab();
    const onQuit = (e) => {
      const n = runningCount();
      if (n === 0) return;
      e.preventDefault();
      setDialog({
        type: 'confirm',
        title: 'Ukončiť appku?',
        message: `Beží ${n} session. Ukončiť?`,
        confirmLabel: 'Ukončiť',
        danger: true,
        onConfirm: () => {
          setDialog(null);
          e.detail.quit();
        },
      });
    };
    window.addEventListener('whcc:open-login-tab', onLogin);
    window.addEventListener('whcc:confirm-quit', onQuit);
    return () => {
      window.removeEventListener('whcc:open-login-tab', onLogin);
      window.removeEventListener('whcc:confirm-quit', onQuit);
    };
  }, [openLoginTab]);

  // --- drag & drop súborov do aktívneho tabu ---
  useEffect(() => {
    let unlisten = null;
    let cancelled = false;
    getCurrentWebview()
      .onDragDropEvent((event) => {
        const p = event.payload;
        if (!live.current.isVisible) return;
        if (p.type === 'enter' || p.type === 'over') {
          setDropActive(true);
        } else if (p.type === 'drop') {
          setDropActive(false);
          const id = live.current.activeId;
          const rt = runtimeRef.current[id];
          if (!id || rt?.status !== 'running' || !p.paths?.length) return;
          const text = p.paths.map(escapePath).join(' ');
          const api = apisRef.current[id];
          // chatový tab nemá PTY, cesty idú do poľa na písanie
          if (api?.insertText) api.insertText(text);
          else ptyWrite(rt.ptyId, bracketed(text)).catch(() => {});
          apisRef.current[id]?.focus();
        } else {
          setDropActive(false);
        }
      })
      .then((fn) => {
        if (cancelled) fn();
        else unlisten = fn;
      })
      .catch((e) => console.error('Drag & drop nie je dostupný:', e));
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  // taby na obrazovke: aktívny, alebo celé „vedľa seba“, v ktorom je
  const panes = isVisible ? visiblePanes(tabs, groups, activeId) : [];

  // --- šablóny ---
  const activeRuntime = activeId ? runtime[activeId] : null;
  const activeRunning = activeRuntime?.status === 'running';
  const runTemplate = (tpl) => {
    if (!activeRunning) return;
    const api = apisRef.current[activeId];
    if (api?.insertText) {
      // chatový tab: „odoslať“ pošle rovno, inak len vloží do poľa
      if (tpl.mode === 'send') api.sendText(tpl.content);
      else api.insertText(tpl.content);
      api.focus();
      return;
    }
    const ptyId = activeRuntime.ptyId;
    ptyWrite(ptyId, bracketed(tpl.content)).catch(() => {});
    if (tpl.mode === 'send') {
      // Enter až po vložení, nech ho claude nezlúči s pastom
      setTimeout(() => ptyWrite(ptyId, '\r').catch(() => {}), 80);
    }
    apisRef.current[activeId]?.focus();
  };

  return (
    <div className="claude-panel">
      {host &&
        createPortal(
          <>
            <TabBar
              tabs={tabs}
              groups={groups}
              activeId={activeId}
              runtime={runtime}
              actions={barActions}
              themes={allThemes}
              remoteClients={remoteClients}
            />
            <FontZoom
              zoom={settings.fontZoom || 0}
              onSmaller={() => zoomFromBar(-1)}
              onBigger={() => zoomFromBar(1)}
            />
          </>,
          host,
        )}

      <div className="claude-terms">
        {tabs.map((t) => {
          // prehliadač sedí v rovnakom obale ako terminál, inak by pri „vedľa seba“
          // natívne webview prekrylo susednú polovicu
          if (t.kind === 'browser') {
            const pane = panes.length > 1 ? { index: panes.indexOf(t.id), count: panes.length } : null;
            return (
              <div
                key={t.id}
                className={`claude-term-wrap${panes.includes(t.id) ? '' : ' hidden'}${pane ? ' pane' : ''}${
                  pane?.index === 0 ? ' first' : ''
                }${pane && t.id === activeId ? ' focused' : ''}`}
                style={pane ? { left: `${(pane.index * 100) / pane.count}%`, width: `${100 / pane.count}%` } : undefined}
                onPointerDownCapture={() => pane && t.id !== activeId && select(t.id)}
              >
                <BrowserPane
                  tab={t}
                  hidden={!panes.includes(t.id)}
                  suspended={Boolean(dialog)}
                  supported={isLinux}
                  onChangeTab={updateBrowserTab}
                  onCloseTab={() => requestClose(t.id)}
                  onToast={showToast}
                />
              </div>
            );
          }
          if (t.view === 'chat' && canChat(t)) {
            return (
              <ChatView
                key={`${t.id}-chat`}
                tab={t}
                shown={panes.includes(t.id)}
                focused={t.id === activeId}
                pane={panes.length > 1 ? { index: panes.indexOf(t.id), count: panes.length } : null}
                theme={resolveChatTheme({ terminalThemes: customThemes, settings }, t)}
                onActivate={select}
                restoreSessions={settings.restoreSessions}
                forceResume={switchedRef.current.has(t.id)}
                remoteRun={remoteRun[t.id] || 0}
                onRuntime={onRuntime}
                onSessionId={onSessionId}
                registerApi={registerApi}
                onOpenUrl={(uri, ev) => openTerminalLink(uri, ev, t.id)}
                onSwitchView={barActions.setTabView}
              />
            );
          }
          return (
            <TerminalView
              key={t.id}
              tab={t}
              shown={panes.includes(t.id)}
              focused={t.id === activeId}
              pane={panes.length > 1 ? { index: panes.indexOf(t.id), count: panes.length } : null}
              onActivate={select}
              theme={resolveTabTheme({ terminalThemes: customThemes, settings }, t)}
              fontZoom={settings.fontZoom}
              restoreSessions={settings.restoreSessions || switchedRef.current.has(t.id)}
              onRuntime={onRuntime}
              onSessionId={onSessionId}
              registerApi={registerApi}
              onOpenUrl={(uri, ev) => openTerminalLink(uri, ev, t.id)}
              forceStart={Boolean(remoteRun[t.id])}
              restartToken={remoteRun[t.id] || 0}
              remoteOwner={remoteSize[t.id] === 'remote'}
              onReturnSize={returnSize}
              notifyRemote={Boolean(remoteRun[t.id])}
              onStarted={notifyRemoteStarted}
              onLoginDone={(id) => {
                doClose(id);
                setDialog({ type: 'new' });
              }}
            />
          );
        })}
        {tabs.length === 0 && (
          <div className="claude-empty">
            <button className="claude-btn big primary" onClick={() => setDialog({ type: 'new' })}>
              Nová Claude session
            </button>
            <span className="claude-empty-hint">alebo {shortcutLabel('newTab')}</span>
          </div>
        )}
        {dropActive && <div className="claude-drop">Pusti sem obrázok alebo súbor</div>}
      </div>

      {settings.showTemplateBar && tabs.length > 0 && (
        <TemplateBar templates={templates} disabled={!activeRunning} onRun={runTemplate} />
      )}

      <Toast />

      {dialog?.type === 'new' && (
        <NewTabDialog
          baseDir={settings.baseDir}
          launchersDir={settings.launchersDir}
          themes={allThemes}
          defaultTheme={resolveTabTheme({ terminalThemes: customThemes, settings }, {})}
          folderThemes={folderThemes}
          onCreate={createTab}
          onCreateLauncher={createLauncherTab}
          onCreateShell={createShellTab}
          onCancel={() => setDialog(null)}
        />
      )}
      {dialog?.type === 'args' && (
        <LauncherArgsDialog
          label={dialog.label}
          value={dialog.value}
          onSave={(v) => {
            patchTab(dialog.tabId, { launcherArgs: v });
            setDialog(null);
          }}
          onCancel={() => setDialog(null)}
        />
      )}
      {dialog?.type === 'confirm' && (
        <ConfirmDialog
          title={dialog.title}
          message={dialog.message}
          confirmLabel={dialog.confirmLabel}
          danger={dialog.danger}
          onConfirm={dialog.onConfirm}
          onCancel={() => setDialog(null)}
        />
      )}
    </div>
  );
}
