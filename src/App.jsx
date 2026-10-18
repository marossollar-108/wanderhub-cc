import { useEffect, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { profileGet, onCloseRequested, appQuit, updateCheck, updateInstall } from './api.js';
import { isLinux, isMac } from './platform.js';
import { useAppState, flushSave } from './store.js';
import ClaudePanel from './components/claude/ClaudePanel.jsx';
import Settings from './components/settings/Settings.jsx';

const DEFAULT_PROFILE = { id: 'main', name: 'Hlavný', color: '#EB002F' };

/**
 * Kontrakt zatvárania appky (pre Claude panel):
 * keď Rust pošle `close-requested` (zatvorenie okna alebo Cmd+Q), App vyhlási
 * cancelable udalosť `window` `whcc:confirm-quit` s `detail.quit()`.
 *  - Ak ju nikto nezruší (`preventDefault`), App rovno uloží stav a ukončí appku.
 *  - Ak ju Claude panel zruší cez `event.preventDefault()`, preberá rozhodnutie:
 *    ukáže potvrdenie (napr. „beží N session“) a po súhlase zavolá `event.detail.quit()`.
 * Zatiaľ nie je žiadny poslucháč, takže sa appka ukončí hneď.
 */
async function quitApp() {
  await flushSave();
  await appQuit();
}

function requestQuit() {
  const ev = new CustomEvent('whcc:confirm-quit', { cancelable: true, detail: { quit: quitApp } });
  if (window.dispatchEvent(ev)) quitApp();
}

const UPDATE_EVERY_MS = 6 * 60 * 60 * 1000;

/** Novšia verzia na GitHube → lišta s „Aktualizovať“ (kontrola pri štarte a každých 6 h). */
function useUpdate() {
  const [info, setInfo] = useState(null); // { current, latest }
  const [state, setState] = useState('idle'); // idle | installing | error | hidden
  const [error, setError] = useState(null);
  useEffect(() => {
    if (!isLinux && !isMac) return undefined;
    const check = () =>
      updateCheck()
        .then((i) => i && setInfo(i))
        .catch(() => {});
    check();
    const t = setInterval(check, UPDATE_EVERY_MS);
    return () => clearInterval(t);
  }, []);
  const install = async () => {
    setState('installing');
    setError(null);
    try {
      await flushSave();
      await updateInstall(); // pri úspechu sa appka reštartuje
    } catch (e) {
      setError(String(e));
      setState('error');
    }
  };
  return { info: state === 'hidden' ? null : info, state, error, install, hide: () => setState('hidden') };
}

function UpdateBar({ update }) {
  const { info, state, error, install, hide } = update;
  if (!info) return null;
  return (
    <div className="update-bar" role="status">
      {state === 'installing' ? (
        <span>
          Inštalujem verziu {info.latest}…{' '}
          {isLinux ? 'zadaj heslo v okne, ktoré vyskočí. ' : ''}Appka sa potom reštartuje.
        </span>
      ) : (
        <>
          <span>
            Je dostupná nová verzia <b>{info.latest}</b> (máš {info.current}). Appka sa po nej reštartuje, bežiace
            session sa ukončia.
            {isMac && ' Ak sa macOS opýta na prístup ku Keychainu, daj „Vždy povoliť“.'}
          </span>
          {state === 'error' && <span className="update-bar-error">{error}</span>}
          <button className="update-bar-btn primary" onClick={install}>
            Aktualizovať
          </button>
          <button className="update-bar-btn" onClick={hide}>
            Neskôr
          </button>
        </>
      )}
    </div>
  );
}

function useResolvedTheme(pref) {
  const [systemDark, setSystemDark] = useState(
    () => window.matchMedia('(prefers-color-scheme: dark)').matches,
  );
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e) => setSystemDark(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  if (pref === 'light' || pref === 'dark') return pref;
  return systemDark ? 'dark' : 'light';
}

export default function App() {
  const [view, setView] = useState('claude'); // 'claude' | 'settings'
  const [settingsSection, setSettingsSection] = useState('appearance');
  const [profile, setProfile] = useState(DEFAULT_PROFILE);
  const appTheme = useAppState((s) => s.settings.appTheme);
  const theme = useResolvedTheme(appTheme);
  const update = useUpdate();

  useEffect(() => {
    profileGet()
      .then(setProfile)
      .catch((e) => console.error('profile_get zlyhal:', e));
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    const title = `CC – ${profile.name}`;
    document.title = title;
    document.documentElement.style.setProperty('--accent', profile.color);
    getCurrentWindow()
      .setTitle(title)
      .catch(() => {});
  }, [profile]);

  // klik na tab v hornej lište, keď sú otvorené Nastavenia
  useEffect(() => {
    const show = () => setView('claude');
    window.addEventListener('whcc:show-claude', show);
    return () => window.removeEventListener('whcc:show-claude', show);
  }, []);

  // odkaz z dialógov (napr. prázdny zoznam spúšťačov) → Nastavenia v danej sekcii
  useEffect(() => {
    const open = (e) => {
      setSettingsSection(e.detail?.section || 'appearance');
      setView('settings');
    };
    window.addEventListener('whcc:open-settings', open);
    return () => window.removeEventListener('whcc:open-settings', open);
  }, []);

  useEffect(() => {
    const unlisten = onCloseRequested(requestQuit);
    return () => {
      unlisten.then((fn) => fn());
    };
  }, []);

  const openLoginTab = () => {
    setView('claude');
    window.dispatchEvent(new CustomEvent('whcc:open-login-tab'));
  };

  return (
    <div className="app">
      <header className="topbar">
        <div className="topbar-profile">
          <span className="profile-dot" />
          <span className="profile-name">{profile.name}</span>
        </div>
        {/* sem Claude panel môže vložiť lištu tabov (portál do #topbar-center) */}
        <div className="topbar-center" id="topbar-center" />
        <div className="topbar-switch">
          <button
            className={`topbar-btn${view === 'claude' ? ' active' : ''}`}
            onClick={() => setView('claude')}
          >
            Claude
          </button>
          <button
            className={`topbar-btn icon${view === 'settings' ? ' active' : ''}`}
            onClick={() => {
              if (view !== 'settings') setSettingsSection('appearance');
              setView('settings');
            }}
            title="Nastavenia"
            aria-label="Nastavenia"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h0a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h0a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v0a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
            </svg>
          </button>
        </div>
      </header>
      <UpdateBar update={update} />
      <main className="main">
        {/* ClaudePanel je vždy namontovaný, aby taby a buffery neprišli o stav */}
        <div className="view" style={{ display: view === 'claude' ? undefined : 'none' }}>
          <ClaudePanel isVisible={view === 'claude'} />
        </div>
        {view === 'settings' && (
          <div className="view">
            <Settings initialSection={settingsSection} onOpenLoginTab={openLoginTab} />
          </div>
        )}
      </main>
    </div>
  );
}
