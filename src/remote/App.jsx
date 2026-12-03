import { useCallback, useEffect, useRef, useState } from 'react';
import * as api from './api.js';
import PairScreen from './PairScreen.jsx';
import SessionsScreen from './SessionsScreen.jsx';
import TerminalScreen from './TerminalScreen.jsx';
import ChatScreen from './ChatScreen.jsx';

/**
 * Mobilná PWA: spárovanie → zoznam sessionov → terminál.
 * `me` a `data` (taby, skupiny, témy) drží App, obrazovky ich dostávajú hotové.
 */
export default function App() {
  const [screen, setScreen] = useState('boot'); // boot | pair | sessions | term | offline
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
      onOpen={(tab) => (tab.view === 'chat' ? setChatTab(tab) : setTerm(tab))}
      onReload={load}
    />
  );
}
