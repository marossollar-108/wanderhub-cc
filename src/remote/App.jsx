import { useCallback, useEffect, useRef, useState } from 'react';
import * as api from './api.js';
import PairScreen from './PairScreen.jsx';
import SessionsScreen from './SessionsScreen.jsx';
import TerminalScreen from './TerminalScreen.jsx';
import ChatScreen from './ChatScreen.jsx';
import NewsScreen from './NewsScreen.jsx';
import TabStrip from './TabStrip.jsx';

const WIDE = '(min-width: 900px)';

/** Široké okno (počítač, tablet na šírku): zoznam vľavo, záložky a obsah vpravo. */
function useWide() {
  const [wide, setWide] = useState(() => window.matchMedia(WIDE).matches);
  useEffect(() => {
    const mq = window.matchMedia(WIDE);
    const onChange = () => setWide(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return wide;
}

/**
 * Mobilná PWA: spárovanie → zoznam sessionov → terminál.
 * Na šírku (≥ 900 px) ostáva zoznam vľavo a pribudne lišta tabov ako na desktope.
 * `me` a `data` (taby, skupiny, témy) drží App, obrazovky ich dostávajú hotové.
 */
export default function App() {
  const [screen, setScreen] = useState('boot'); // boot | pair | sessions | term | offline
  const wide = useWide();
  const [me, setMe] = useState(null);
  const [data, setData] = useState(null);
  const [term, setTerm] = useState(null); // tab otvorený v termináli
  const [chatTab, setChatTab] = useState(null); // tab otvorený ako chat
  const [offline, setOffline] = useState(null);
  const screenRef = useRef(screen);
  screenRef.current = screen;

  const load = useCallback(async () => {
    try {
      const who = await api.getMe();
      setMe(who);
      const tabs = await api.getTabs();
      setData(tabs);
      setScreen('sessions');
      setOffline(null);
      return true;
    } catch (e) {
      if (e.status === 401 || e.status === 403) {
        setScreen('pair');
      } else {
        setOffline(e);
        setScreen('offline');
      }
      return false;
    }
  }, []);

  /** Otvorí tab podľa jeho zobrazenia (chat / terminál); druhé zobrazenie zavrie. */
  const openTab = useCallback((tab) => {
    if (!tab) return;
    if (tab.view === 'chat') {
      setChatTab(tab);
      setTerm(null);
    } else {
      setTerm(tab);
      setChatTab(null);
    }
  }, []);

  useEffect(() => {
    load();
    // PWA sa vracia z pozadia → obnov stav (mohol sa zmeniť zoznam tabov)
    const onVisible = () => {
      if (document.visibilityState === 'visible' && (screenRef.current === 'sessions' || screenRef.current === 'boot')) load();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load]);

  useEffect(() => {
    if (me?.profile) {
      document.title = `CC ${me.profile.name}`;
      document.documentElement.style.setProperty('--accent', me.profile.color || '#EB002F');
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute('content', me.profile.color || '#EB002F');
    }
  }, [me]);

  if (screen === 'boot') {
    return (
      <div className="rm-boot">
        <span className="rm-spinner" aria-hidden="true" />
        <span>Pripájam sa…</span>
      </div>
    );
  }

  if (screen === 'pair') {
    return <PairScreen onApproved={load} />;
  }

  if (screen === 'offline') {
    return (
      <div className="rm-offline">
        <h1>Mac je nedostupný</h1>
        <p>
          {navigator.onLine === false
            ? 'Telefón nie je na sieti.'
            : 'Skontroluj, či je na telefóne zapnutý Tailscale a či Mac beží s appkou.'}
        </p>
        {offline?.message && <p className="rm-muted">{offline.message}</p>}
        <button type="button" className="rm-btn primary" onClick={load}>
          Skúsiť znova
        </button>
      </div>
    );
  }

  if (screen === 'news') {
    return (
      <NewsScreen
        onBack={() => {
          setScreen('sessions');
          load();
        }}
      />
    );
  }

  // široký režim: zoznam ostáva ako na mobile, vľavo; vpravo sú záložky a obsah
  if (wide) {
    const active = chatTab || term;
    // údaje sa medzitým mohli zmeniť (chat dobehol, session sa zastavila, zmenil sa view)
    const fresh = active ? (data?.tabs || []).find((t) => t.id === active.id) : null;
    const activeTab = fresh || active;
    return (
      <div className="rm-wide">
        <aside className="rm-wide-side">
          <SessionsScreen
            me={me}
            data={data}
            onData={setData}
            onOpen={openTab}
            onOpenNews={() => setScreen('news')}
            onReload={load}
          />
        </aside>
        <section className="rm-wide-main">
          <TabStrip
            tabs={data?.tabs || []}
            groups={data?.groups || []}
            activeId={activeTab?.id || null}
            onSelect={openTab}
          />
          {!activeTab && (
            <div className="rm-wide-empty">
              <p>Vyber session zo zoznamu alebo z lišty tabov.</p>
            </div>
          )}
          {activeTab?.view === 'chat' && (
            <ChatScreen
              key={activeTab.id}
              data={data}
              tab={activeTab}
              onBack={() => {
                setChatTab(null);
                setTerm(null);
                load();
              }}
            />
          )}
          {activeTab && activeTab.view !== 'chat' && (
            <TerminalScreen
              key={activeTab.id}
              me={me}
              data={data}
              tab={activeTab}
              onBack={(next) => {
                setChatTab(null);
                setTerm(null);
                if (next) setData(next);
                else load();
              }}
              onData={setData}
            />
          )}
        </section>
      </div>
    );
  }

  if (chatTab) {
    return (
      <ChatScreen
        data={data}
        tab={chatTab}
        onBack={() => {
          setChatTab(null);
          load();
        }}
      />
    );
  }

  if (term) {
    return (
      <TerminalScreen
        me={me}
        data={data}
        tab={term}
        onBack={(next) => {
          setTerm(null);
          if (next) setData(next);
          else load();
        }}
        onData={setData}
      />
    );
  }

  return (
    <SessionsScreen
      me={me}
      data={data}
      onData={setData}
      onOpen={openTab}
      onOpenNews={() => setScreen('news')}
      onReload={load}
    />
  );
}
