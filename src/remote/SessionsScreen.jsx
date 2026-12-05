import { useCallback, useEffect, useRef, useState } from 'react';
import * as api from './api.js';

const rel = (ms) => {
  if (!ms) return '';
  const d = (Date.now() - ms) / 1000;
  if (d < 60) return 'práve teraz';
  if (d < 3600) return `pred ${Math.floor(d / 60)} min`;
  if (d < 86400) return `pred ${Math.floor(d / 3600)} h`;
  return new Date(ms).toLocaleDateString('sk-SK');
};

const ACTIVITY_TITLE = {
  working: 'Claude pracuje',
  waiting: 'Čaká na odpoveď alebo povolenie',
  idle: 'Nič nebeží ani nečaká',
  stopped: 'Session nebeží',
};

/** Jeden riadok sessionu: farebný pruh, názov, priečinok, bodka aktivity, čas. */
function TabRow({ tab, onOpen, onStart }) {
  const press = useRef(null);
  const longFired = useRef(false);
  const start = () => {
    longFired.current = false;
    press.current = setTimeout(() => {
      longFired.current = true;
      // chat z telefónu spustiť nevieme — musí bežať na Macu
      if (!tab.running && tab.view !== 'chat') onStart(tab);
    }, 550);
  };
  const cancel = () => clearTimeout(press.current);

  return (
    <button
      type="button"
      className="rm-tab"
      onPointerDown={start}
      onPointerUp={cancel}
      onPointerLeave={cancel}
      onPointerCancel={cancel}
      onClick={() => {
        if (longFired.current) {
          longFired.current = false;
          return;
        }
        onOpen(tab);
      }}
      style={tab.color ? { '--tab': tab.color } : undefined}
    >
      <span className={`rm-bar${tab.color ? ' colored' : ''}`} aria-hidden="true" />
      <span className="rm-tab-text">
        <span className="rm-tab-label">{tab.label}</span>
        <span className="rm-tab-sub">
          {tab.kind === 'shell' ? '>_ ' : tab.kind === 'launcher' ? '▸ ' : tab.view === 'chat' ? 'chat · ' : ''}
          {tab.folder || 'bez priečinka'}
        </span>
      </span>
      <span className={`rm-act ${tab.running ? tab.activity : 'stopped'}`} title={ACTIVITY_TITLE[tab.running ? tab.activity : 'stopped']} />
      <span className="rm-when">{tab.running ? rel(tab.lastOutputAt) : 'zastavené'}</span>
    </button>
  );
}

/** Priečinky z Macu s hľadaním; výber jedného pre nový tab. */
function NewTabSheet({ onClose, onCreated }) {
  const [kind, setKind] = useState('claude');
  const [q, setQ] = useState('');
  const [folders, setFolders] = useState([]);
  const [folder, setFolder] = useState('');
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    let alive = true;
    const t = setTimeout(() => {
      api
        .getFolders(q)
        .then((r) => alive && setFolders(r.folders || []))
        .catch(() => {});
    }, 180);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [q]);

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await api.createTab(kind, folder, label);
      onCreated(res);
    } catch (e) {
      setError(String(e));
      setBusy(false);
    }
  };

  return (
    <div className="rm-sheet-overlay" onClick={onClose}>
      <div className="rm-sheet" onClick={(e) => e.stopPropagation()}>
        <h2>Nová session</h2>
        <div className="rm-seg">
          <button type="button" className={kind === 'claude' ? 'on' : ''} onClick={() => setKind('claude')}>
            Claude
          </button>
          <button type="button" className={kind === 'shell' ? 'on' : ''} onClick={() => setKind('shell')}>
            Terminál
          </button>
        </div>
        <input
          className="rm-input"
          placeholder="Hľadať priečinok…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <div className="rm-folder-list">
          <button
            type="button"
            className={`rm-folder${folder === '' ? ' on' : ''}`}
            onClick={() => setFolder('')}
          >
            ~/Documents/GitHub <span className="rm-muted small">(základ)</span>
          </button>
          {folders.map((f) => (
            <button
              key={f}
              type="button"
              className={`rm-folder${folder === f ? ' on' : ''}`}
              onClick={() => setFolder(f)}
            >
              {f}
            </button>
          ))}
          {folders.length === 0 && q && <span className="rm-muted small">Nič sa nenašlo.</span>}
        </div>
        <input
          className="rm-input"
          placeholder="Názov tabu (voliteľné)"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
        />
        {error && <p className="rm-error">{error}</p>}
        <div className="rm-sheet-actions">
          <button type="button" className="rm-btn" onClick={onClose} disabled={busy}>
            Zrušiť
          </button>
          <button type="button" className="rm-btn primary" onClick={create} disabled={busy}>
            {busy ? 'Spúšťam…' : 'Vytvoriť'}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Zoznam sessionov živo cez WS /api/events; ťuk otvorí terminál, dlhý ťuk spustí zastavenú. */
export default function SessionsScreen({ me, data, onData, onOpen, onOpenNews, onReload }) {
  const [sheet, setSheet] = useState(false);
  const [tick, setTick] = useState(0);
  const dataRef = useRef(data);
  dataRef.current = data;

  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 30000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    let closed = false;
    let ws = null;
    let timer = null;
    let step = 0;
    const RETRY = [1000, 2000, 5000, 10000];

    const patch = (tabId, patchObj) => {
      const current = dataRef.current;
      if (!current) return;
      onData({
        ...current,
        tabs: (current.tabs || []).map((t) => (t.id === tabId ? { ...t, ...patchObj } : t)),
      });
    };
    const refresh = () => api.getTabs().then(onData).catch(() => {});

    const connect = () => {
      ws = new WebSocket(api.wsUrl('/api/events'));
      ws.onopen = () => {
        step = 0;
      };
      ws.onmessage = (ev) => {
        let msg;
        try {
          msg = JSON.parse(ev.data);
        } catch {
          return;
        }
        if (msg.type === 'tabs-changed') refresh();
        else if (msg.type === 'device-revoked') {
          // Mac zariadenie odobral → celá PWA sa vráti na spárovanie
          location.reload();
        } else if (msg.type === 'tab-activity') {
          patch(msg.tabId, { running: true, activity: msg.activity, title: msg.title, lastOutputAt: Date.now() });
        } else if (msg.type === 'tab-exit') patch(msg.tabId, { running: false, activity: 'stopped' });
      };
      ws.onclose = () => {
        if (closed) return;
        timer = setTimeout(connect, RETRY[Math.min(step, RETRY.length - 1)]);
        step += 1;
      };
    };
    connect();
    return () => {
      closed = true;
      clearTimeout(timer);
      ws?.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const startTab = useCallback(
    async (tab) => {
      try {
        await api.startTab(tab.id);
        onOpen(tab);
      } catch {
        onReload();
      }
    },
    [onOpen, onReload],
  );

  const tabs = data?.tabs || [];
  const groups = data?.groups || [];
  const pinned = tabs.filter((t) => t.pinned);
  const rest = tabs.filter((t) => !t.pinned);
  const groupIds = new Set(groups.map((g) => g.id));
  const byGroup = groups.map((g) => ({ group: g, tabs: rest.filter((t) => t.groupId === g.id) }));
  const loose = rest.filter((t) => !t.groupId || !groupIds.has(t.groupId));

  const row = (t) => (
    <TabRow key={t.id} tab={t} onOpen={onOpen} onStart={startTab} />
  );

  const blank = pinned.length + rest.length === 0;

  return (
    <div className="rm-sessions">
      <header className="rm-header">
        <div className="rm-header-title">
          <span className="rm-app-name">CC {me?.profile?.name || ''}</span>
          <span className="rm-muted small">{me?.device?.name || ''}</span>
        </div>
        <button type="button" className="rm-icon-btn" onClick={onReload} aria-label="Obnoviť">
          ↻
        </button>
      </header>

      <main className="rm-list" data-tick={tick}>
        <button type="button" className="rm-news-entry" onClick={onOpenNews}>
          <span className="rm-news-entry-icon" aria-hidden="true">
            ⎇
          </span>
          <span className="rm-news-entry-text">
            <span className="rm-news-entry-title">Vývoj aplikácií</span>
            <span className="rm-news-entry-sub">GitHub · posledné commity a zmeny</span>
          </span>
          <span className="rm-news-entry-arrow" aria-hidden="true">
            ›
          </span>
        </button>
        {pinned.length > 0 && <div className="rm-section-title">Pripnuté</div>}
        {pinned.map(row)}
        {byGroup.map(({ group, tabs: gt }) => (
          <div key={group.id}>
            <div className="rm-section-title" style={group.color ? { color: group.color } : undefined}>
              {group.name}
            </div>
            {gt.map(row)}
          </div>
        ))}
        {loose.length > 0 && byGroup.length > 0 && <div className="rm-section-title">Ostatné</div>}
        {loose.map(row)}
        {blank && (
          <div className="rm-empty">
            <p>Žiadne taby.</p>
            <p className="rm-muted small">Vytvor session tlačidlom +.</p>
          </div>
        )}
      </main>

      <button type="button" className="rm-fab" onClick={() => setSheet(true)} aria-label="Nová session">
        +
      </button>

      {sheet && (
        <NewTabSheet
          onClose={() => setSheet(false)}
          onCreated={async (res) => {
            setSheet(false);
            const tabId = res?.tabId;
            if (!tabId) {
              onReload();
              return;
            }
            // desktop ukladá stav s 500 ms debounce — chvíľu počkaj, kým sa tab objaví
            for (let i = 0; i < 20; i += 1) {
              try {
                const next = await api.getTabs();
                onData(next);
                const tab = (next.tabs || []).find((t) => t.id === tabId);
                if (tab) {
                  onOpen(tab);
                  return;
                }
              } catch {
                // skús znova
              }
              await new Promise((r) => setTimeout(r, 150));
            }
            // stav sa ešte neuložil → otvor terminál s údajmi, ktoré vrátil server
            onOpen({
              id: tabId,
              kind: res.kind || 'claude',
              label: res.label || (res.kind === 'shell' ? 'Terminál' : 'Claude'),
              color: null,
              folder: res.folder || '',
              groupId: null,
              pinned: false,
              running: true,
              activity: 'idle',
              themeId: data?.defaultThemeId,
            });
          }}
        />
      )}
    </div>
  );
}
