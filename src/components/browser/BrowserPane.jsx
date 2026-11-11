// Vstavaný prehliadač: lišta sheetov, adresný riadok a miesto pre natívny WebKitGTK.
// Samotný webview je v Ruste; komponent mu len hlási polohu a viditeľnosť.
import { useCallback, useEffect, useRef, useState } from 'react';
import { openUrl } from '@tauri-apps/plugin-opener';
import {
  browserAction,
  browserClose,
  browserCreate,
  browserLayout,
  browserNavigate,
  browserSuspend,
  onBrowserDownload,
  onBrowserExternal,
  onBrowserNewWindow,
  onBrowserState,
} from '../../api.js';

const DEFAULT_LABEL = 'Prehliadač';

/** Label webview: len malé písmená, číslice a `-`. */
function labelFor(tabId, sheetId) {
  return `bw-${tabId}-${sheetId}`;
}

function newSheetId() {
  return `sheet-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

function hostOf(url) {
  if (!url) return '';
  try {
    return new URL(url).host || '';
  } catch {
    return '';
  }
}

function activeSheetOf(tab) {
  const browser = tab?.browser;
  if (!browser) return null;
  return browser.sheets.find((s) => s.id === browser.activeSheetId) || browser.sheets[0] || null;
}

/** Názov sheetu: title stránky, inak host z URL, inak „Nová karta“. */
export function sheetTitle(sheet) {
  return sheet?.title || hostOf(sheet?.url) || 'Nová karta';
}

/**
 * Z textu v adresnom riadku spraví URL: schému nechá, doméne pridá `https://`,
 * zvyšok pošle do DuckDuckGo. Prázdny vstup vráti ''.
 */
export function normalizeUrl(input) {
  const raw = String(input || '').trim();
  if (!raw) return '';
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) || /^about:/i.test(raw)) return raw;
  const lower = raw.toLowerCase();
  if (!/\s/.test(raw) && (raw.includes('.') || lower.startsWith('localhost'))) {
    return `https://${raw}`;
  }
  return `https://duckduckgo.com/?q=${encodeURIComponent(raw)}`;
}

export default function BrowserPane({ tab, hidden, suspended, supported, onChangeTab, onCloseTab, onToast }) {
  const sheets = tab?.browser?.sheets || [];
  const activeSheet = activeSheetOf(tab);

  const [addr, setAddr] = useState(() => activeSheet?.url || '');
  const [loadingSheets, setLoadingSheets] = useState({});

  // Najnovšie hodnoty pre handlery a async behy, ktoré sa registrujú raz.
  const tabRef = useRef(tab);
  tabRef.current = tab;
  const hiddenRef = useRef(hidden);
  hiddenRef.current = hidden;
  const suspendedRef = useRef(suspended);
  suspendedRef.current = suspended;
  const supportedRef = useRef(supported);
  supportedRef.current = supported;
  const onChangeTabRef = useRef(onChangeTab);
  onChangeTabRef.current = onChangeTab;
  const onCloseTabRef = useRef(onCloseTab);
  onCloseTabRef.current = onCloseTab;
  const onToastRef = useRef(onToast);
  onToastRef.current = onToast;

  const viewportRef = useRef(null);
  const addrInputRef = useRef(null);
  const addrFocusedRef = useRef(false);
  const createdRef = useRef(new Set()); // labely, ktoré už webview majú
  const creatingRef = useRef(new Set()); // browser_create práve beží
  const pendingCloseRef = useRef(new Set()); // zavrieť hneď po dokončení create
  const pendingNavigateRef = useRef(new Map()); // label -> URL zadaná počas create
  const frameRef = useRef(0);
  const scheduleRef = useRef(() => {});
  const mountedRef = useRef(false);
  const epochRef = useRef(0); // rozlíši create z minulého mountu (StrictMode)

  // prázdny (nový) sheet = rovno píš do adresy — panel sa otvára tlačidlom ◎
  useEffect(() => {
    const browser = tab.browser;
    const sheet = browser?.sheets?.find((s) => s.id === browser.activeSheetId);
    if (hidden || suspended || !sheet || sheet.url) return undefined;
    // až po predvolenom správaní kliku a po fokuse, ktorý medzitým dostane terminál
    const t = setTimeout(() => addrInputRef.current?.focus(), 60);
    return () => clearTimeout(t);
  }, [hidden, suspended, tab.browser?.activeSheetId]);

  const commit = useCallback((next) => {
    tabRef.current = next;
    onChangeTabRef.current?.(next);
  }, []);

  const setSheetLoading = useCallback((sheetId, value) => {
    setLoadingSheets((prev) => (prev[sheetId] === value ? prev : { ...prev, [sheetId]: value }));
  }, []);

  const dropSheetLoading = useCallback((sheetId) => {
    setLoadingSheets((prev) => {
      if (!(sheetId in prev)) return prev;
      const next = { ...prev };
      delete next[sheetId];
      return next;
    });
  }, []);

  // --- stav stránky z Rustu ---
  const applyState = useCallback(
    (entry) => {
      if (!mountedRef.current || !entry || typeof entry.label !== 'string') return;
      const current = tabRef.current;
      const browser = current?.browser;
      if (!browser) return;
      const prefix = labelFor(current.id, '');
      if (!entry.label.startsWith(prefix)) return;
      const sheetId = entry.label.slice(prefix.length);
      const sheet = browser.sheets.find((s) => s.id === sheetId);
      if (!sheet) return;

      if (typeof entry.loading === 'boolean') setSheetLoading(sheetId, entry.loading);

      // Prázdna URL v evente znamená „ešte neznáma“, nie navigáciu na prázdno.
      const url = typeof entry.url === 'string' && entry.url ? entry.url : sheet.url;
      const title = typeof entry.title === 'string' ? entry.title : sheet.title;
      if (url === sheet.url && title === sheet.title) return;

      // Label tabu meníme len kým je predvolený; používateľské premenovanie necháme.
      let label = current.label;
      if (browser.activeSheetId === sheetId && (label === DEFAULT_LABEL || !label)) {
        const derived = title || hostOf(url);
        if (derived) label = derived;
      }

      commit({
        ...current,
        label,
        browser: {
          ...browser,
          sheets: browser.sheets.map((s) => (s.id === sheetId ? { ...s, url, title } : s)),
        },
      });
    },
    [commit, setSheetLoading],
  );

  // --- webview lifecycle ---
  const ensureCreated = useCallback(
    (sheet, bounds) => {
      if (!supportedRef.current || !sheet?.url) return;
      const current = tabRef.current;
      const label = labelFor(current.id, sheet.id);
      if (createdRef.current.has(label) || creatingRef.current.has(label)) return;

      creatingRef.current.add(label);
      pendingCloseRef.current.delete(label);
      const epoch = epochRef.current;
      const url = sheet.url;
      browserCreate(label, url, bounds.x, bounds.y, bounds.w, bounds.h)
        .then(() => {
          // Sheet medzitým zavreli alebo sa panel odmountoval.
          if (pendingCloseRef.current.has(label)) {
            pendingCloseRef.current.delete(label);
            browserClose(label).catch(() => {});
            return;
          }
          // Create z minulého mountu (StrictMode) — novší mount si ho vytvorí sám.
          if (epochRef.current !== epoch) return;

          createdRef.current.add(label);
          const pendingUrl = pendingNavigateRef.current.get(label);
          pendingNavigateRef.current.delete(label);
          if (pendingUrl && pendingUrl !== url) {
            browserNavigate(label, pendingUrl).catch((err) => {
              if (!mountedRef.current) return;
              setSheetLoading(sheet.id, false);
              onToastRef.current?.(String(err));
            });
          }
          scheduleRef.current();
        })
        .catch((err) => {
          if (!mountedRef.current) return;
          setSheetLoading(sheet.id, false);
          onToastRef.current?.(String(err));
        })
        .finally(() => {
          creatingRef.current.delete(label);
        });
    },
    [setSheetLoading],
  );

  const sendLayout = useCallback(() => {
    if (!supportedRef.current) return;
    const el = viewportRef.current;
    const current = tabRef.current;
    const browser = current?.browser;
    if (!el || !browser || browser.sheets.length === 0) return;

    const rect = el.getBoundingClientRect();
    const bounds = {
      x: Math.round(rect.left),
      y: Math.round(rect.top),
      w: Math.round(rect.width),
      h: Math.round(rect.height),
    };
    const visible = !hiddenRef.current && !suspendedRef.current;
    const active = activeSheetOf(current);

    // Layout posielame pre všetky sheety; neexistujúce labely Rust ignoruje.
    browserLayout(
      browser.sheets.map((s) => ({
        label: labelFor(current.id, s.id),
        ...bounds,
        visible: visible && s.id === active?.id && s.url !== '',
      })),
    ).catch(() => {});

    // Webview vytvárame lenivo, až keď je sheet na obrazovke.
    if (visible && active?.url) ensureCreated(active, bounds);
  }, [ensureCreated]);

  const scheduleLayout = useCallback(() => {
    if (frameRef.current) return;
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = 0;
      sendLayout();
    });
  }, [sendLayout]);
  scheduleRef.current = scheduleLayout;

  const closeView = useCallback((label) => {
    createdRef.current.delete(label);
    pendingNavigateRef.current.delete(label);
    if (creatingRef.current.has(label)) {
      pendingCloseRef.current.add(label);
      return;
    }
    browserClose(label).catch(() => {});
  }, []);

  // --- akcie v lište a v adresnom riadku ---
  const selectSheet = useCallback(
    (sheetId) => {
      const current = tabRef.current;
      const browser = current?.browser;
      if (!browser || browser.activeSheetId === sheetId) return;
      commit({ ...current, browser: { ...browser, activeSheetId: sheetId } });
      const sheet = browser.sheets.find((s) => s.id === sheetId);
      addrFocusedRef.current = false;
      setAddr(sheet?.url || '');
      scheduleLayout();
    },
    [commit, scheduleLayout],
  );

  const addSheet = useCallback(() => {
    const current = tabRef.current;
    const browser = current?.browser;
    if (!browser) return;
    const sheetId = newSheetId();
    commit({
      ...current,
      browser: {
        ...browser,
        sheets: [...browser.sheets, { id: sheetId, url: '', title: '' }],
        activeSheetId: sheetId,
      },
    });
    addrFocusedRef.current = false;
    setAddr('');
    scheduleLayout();
  }, [commit, scheduleLayout]);

  const closeSheet = useCallback(
    (sheetId) => {
      const current = tabRef.current;
      const browser = current?.browser;
      if (!browser) return;

      closeView(labelFor(current.id, sheetId));
      dropSheetLoading(sheetId);

      // Zavretie posledného sheetu znamená zavretie celého tabu.
      if (browser.sheets.length <= 1) {
        onCloseTabRef.current?.();
        scheduleLayout();
        return;
      }

      const index = browser.sheets.findIndex((s) => s.id === sheetId);
      const remaining = browser.sheets.filter((s) => s.id !== sheetId);
      let activeSheetId = browser.activeSheetId;
      if (activeSheetId === sheetId) {
        activeSheetId = (remaining[index] || remaining[remaining.length - 1]).id;
      }
      commit({ ...current, browser: { ...browser, sheets: remaining, activeSheetId } });
      if (browser.activeSheetId === sheetId) {
        addrFocusedRef.current = false;
        setAddr(remaining.find((s) => s.id === activeSheetId)?.url || '');
      }
      scheduleLayout();
    },
    [closeView, commit, dropSheetLoading, scheduleLayout],
  );

  const runAction = useCallback((action, value) => {
    const current = tabRef.current;
    const browser = current?.browser;
    const active = activeSheetOf(current);
    if (!browser || !active?.url) return;
    const label = labelFor(current.id, active.id);
    if (!createdRef.current.has(label)) return;
    browserAction(label, action, value).catch(() => {});
  }, []);

  // Reload tlačidlo je počas načítavania tlačidlo „stop“.
  const reloadOrStop = () => {
    const active = activeSheetOf(tabRef.current);
    if (!active?.url) return;
    if (loadingSheets[active.id]) {
      setSheetLoading(active.id, false);
      runAction('stop');
    } else {
      setSheetLoading(active.id, true);
      runAction('reload');
    }
  };

  const submitAddress = () => {
    const url = normalizeUrl(addr);
    if (!url) return;
    const current = tabRef.current;
    const browser = current?.browser;
    const active = activeSheetOf(current);
    if (!browser || !active) return;

    const label = labelFor(current.id, active.id);
    commit({
      ...current,
      browser: {
        ...browser,
        sheets: browser.sheets.map((s) => (s.id === active.id ? { ...s, url } : s)),
      },
    });
    setAddr(url);
    setSheetLoading(active.id, true);

    if (createdRef.current.has(label)) {
      browserNavigate(label, url).catch((err) => {
        if (!mountedRef.current) return;
        setSheetLoading(active.id, false);
        onToastRef.current?.(String(err));
      });
    } else if (creatingRef.current.has(label)) {
      // Create beží so starou URL; po jeho dokončení navigujeme na novú.
      pendingNavigateRef.current.set(label, url);
    }
    scheduleLayout();
  };

  // --- eventy z Rustu ---
  const handleStateEvent = useCallback((payload) => applyState(payload), [applyState]);

  const handleNewWindow = useCallback(
    (payload) => {
      if (!mountedRef.current || !payload) return;
      const current = tabRef.current;
      const browser = current?.browser;
      if (!browser) return;
      if (typeof payload.label !== 'string' || !payload.label.startsWith(labelFor(current.id, ''))) return;
      const url = typeof payload.url === 'string' ? payload.url : '';
      if (!url) return;

      const sheetId = newSheetId();
      commit({
        ...current,
        browser: {
          ...browser,
          sheets: [...browser.sheets, { id: sheetId, url, title: '' }],
          activeSheetId: sheetId,
        },
      });
      addrFocusedRef.current = false;
      setAddr(url);
      scheduleLayout();
    },
    [commit, scheduleLayout],
  );

  const handleDownload = useCallback((payload) => {
    if (!mountedRef.current || !payload) return;
    const label = labelFor(tabRef.current?.id, '');
    if (typeof payload.label !== 'string' || !payload.label.startsWith(label)) return;
    if (payload.state === 'started') onToastRef.current?.('Sťahujem…');
    else if (payload.state === 'finished') {
      onToastRef.current?.(payload.path ? `Stiahnuté: ${payload.path}` : 'Stiahnuté');
    } else if (payload.state === 'failed') onToastRef.current?.('Sťahovanie zlyhalo');
  }, []);

  const handleExternal = useCallback((payload) => {
    if (!mountedRef.current || !payload) return;
    if (typeof payload.label !== 'string' || !payload.label.startsWith(labelFor(tabRef.current?.id, ''))) return;
    if (typeof payload.url !== 'string' || !payload.url) return;
    openUrl(payload.url).catch((err) => {
      if (mountedRef.current) onToastRef.current?.(String(err));
    });
  }, []);

  // --- životný cyklus komponentu ---
  useEffect(() => {
    if (!supported) return undefined;
    mountedRef.current = true;
    epochRef.current += 1;
    return () => {
      mountedRef.current = false;
      epochRef.current += 1;
      const labels = new Set([...createdRef.current, ...creatingRef.current]);
      creatingRef.current.forEach((label) => pendingCloseRef.current.add(label));
      createdRef.current.clear();
      creatingRef.current.clear();
      pendingNavigateRef.current.clear();
      labels.forEach((label) => browserClose(label).catch(() => {}));
      if (frameRef.current) {
        cancelAnimationFrame(frameRef.current);
        frameRef.current = 0;
      }
    };
  }, [supported]);

  useEffect(() => {
    if (!supported) return undefined;
    let cancelled = false;
    const unlisteners = [];
    const track = (promise) => {
      promise
        .then((unlisten) => {
          if (cancelled) unlisten();
          else unlisteners.push(unlisten);
        })
        .catch(() => {});
    };
    track(onBrowserState(handleStateEvent));
    track(onBrowserNewWindow(handleNewWindow));
    track(onBrowserDownload(handleDownload));
    track(onBrowserExternal(handleExternal));
    return () => {
      cancelled = true;
      unlisteners.forEach((unlisten) => unlisten());
    };
  }, [supported, handleStateEvent, handleNewWindow, handleDownload, handleExternal]);

  useEffect(() => {
    if (!supported) return undefined;
    const onResize = () => scheduleLayout();
    window.addEventListener('resize', onResize);
    let observer = null;
    if (viewportRef.current && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(onResize);
      observer.observe(viewportRef.current);
    }
    return () => {
      window.removeEventListener('resize', onResize);
      observer?.disconnect();
    };
  }, [supported, scheduleLayout]);

  // Všetky webview zdieľajú jeden globálny suspend (modál, Nastavenia).
  useEffect(() => {
    if (!supported) return undefined;
    browserSuspend(Boolean(suspended)).catch(() => {});
    return undefined;
  }, [supported, suspended]);

  // Layout pri zmene sheetu, panelu a rozmerov; samotné volanie throttluje rAF.
  const layoutKey = [
    hidden ? 1 : 0,
    suspended ? 1 : 0,
    activeSheet?.id || '',
    sheets.map((s) => `${s.id}:${s.url}`).join(','),
  ].join('|');

  useEffect(() => {
    if (!supported) return undefined;
    scheduleLayout();
    return undefined;
  }, [supported, layoutKey, scheduleLayout]);

  // Adresný riadok sa plní z aktívneho sheetu, kým doň používateľ nepíše.
  useEffect(() => {
    if (addrFocusedRef.current) return;
    setAddr(activeSheet?.url || '');
  }, [activeSheet?.url, activeSheet?.id]);

  if (!supported) {
    return (
      <div className={`browser-pane${hidden ? ' hidden' : ''}`}>
        <div className="browser-unsupported">Vstavaný prehliadač je zatiaľ len na Linuxe.</div>
      </div>
    );
  }

  const isLoading = Boolean(activeSheet && loadingSheets[activeSheet.id]);
  const canUseView = Boolean(activeSheet?.url);

  return (
    <div className={`browser-pane${hidden ? ' hidden' : ''}`}>
      <div className="browser-sheetbar">
        {sheets.map((sheet) => (
          <div key={sheet.id} className={`browser-sheet${sheet.id === activeSheet?.id ? ' active' : ''}`}>
            <button
              type="button"
              className="browser-sheet-title"
              title={sheetTitle(sheet)}
              onClick={() => selectSheet(sheet.id)}
            >
              {sheetTitle(sheet)}
            </button>
            <button
              type="button"
              className="browser-sheet-close"
              title="Zavrieť kartu"
              aria-label="Zavrieť kartu"
              onClick={() => closeSheet(sheet.id)}
            >
              ×
            </button>
          </div>
        ))}
        <button type="button" className="browser-sheet-add" title="Nová karta" onClick={addSheet}>
          +
        </button>
      </div>

      <div className="browser-toolbar">
        <button type="button" className="browser-nav" title="Späť" disabled={!canUseView} onClick={() => runAction('back')}>
          ←
        </button>
        <button type="button" className="browser-nav" title="Vpred" disabled={!canUseView} onClick={() => runAction('forward')}>
          →
        </button>
        <button
          type="button"
          className={`browser-nav${isLoading ? ' loading' : ''}`}
          title={isLoading ? 'Zastaviť načítavanie' : 'Obnoviť stránku'}
          disabled={!canUseView}
          onClick={reloadOrStop}
        >
          {isLoading ? <span className="browser-spinner" /> : '⟳'}
        </button>
        <input
          ref={addrInputRef}
          className="browser-addr"
          value={addr}
          autoFocus={!activeSheetOf(tab)?.url}
          placeholder="Zadaj adresu alebo hľadaj"
          spellCheck={false}
          autoComplete="off"
          onChange={(e) => setAddr(e.target.value)}
          onFocus={(e) => {
            addrFocusedRef.current = true;
            // ako v prehliadači: klik do adresy ju celú vyberie, písanie ju nahradí
            e.target.select();
          }}
          onClick={(e) => e.target.select()}
          onBlur={() => {
            addrFocusedRef.current = false;
            setAddr(activeSheetOf(tabRef.current)?.url || '');
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              submitAddress();
            } else if (e.key === 'Escape') {
              setAddr(activeSheetOf(tabRef.current)?.url || '');
              e.currentTarget.blur();
            }
          }}
        />
      </div>

      <div className="browser-viewport" ref={viewportRef}>
        {!activeSheet?.url && <div className="browser-empty">Zadaj adresu hore</div>}
      </div>
    </div>
  );
}
