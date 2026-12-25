import { useEffect, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { profileGet, onCloseRequested, appQuit, updateCheck, updateInstall, updateRestart, onRemotePairRequest } from './api.js';
import { isLinux, isMac } from './platform.js';
import { busyTabIds } from './components/claude/activity.js';
import { readableText } from './components/claude/tabLogic.js';
import { appLabel, engineOf, windowTitle } from './profileLabel.js';
import { getState, useAppState, flushSave } from './store.js';
import ClaudePanel from './components/claude/ClaudePanel.jsx';
import GithubSheet from './components/claude/GithubSheet.jsx';
import Settings from './components/settings/Settings.jsx';
import { setGithubSetting } from './components/settings/stateActions.js';
import RemotePairDialog from './components/RemotePairDialog.jsx';

const DEFAULT_PROFILE = { id: 'main', name: 'Hlavný', color: '#EB002F', accountMode: 'main' };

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

const UPDATE_EVERY_MS = 10 * 60 * 1000;
const IDLE_POLL_MS = 3000;

/**
 * Novšia verzia na GitHube → lišta s „Aktualizovať“ (kontrola pri štarte a každých 10 min).
 * Aktualizácia sa spustí, až keď Claude v žiadnom tabe nepracuje (viď activity.js);
 * dovtedy lišta čaká a dá sa zrušiť.
 */
function useUpdate() {
  const [info, setInfo] = useState(null); // { current, latest, ready }
  const [state, setState] = useState('idle'); // idle | waiting | installing | error | hidden
  const [busyTabs, setBusyTabs] = useState([]); // názvy tabov, v ktorých Claude pracuje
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
  useEffect(() => {
    if (state !== 'waiting') return undefined;
    let idleChecks = 0;
    const tick = async () => {
      const ids = busyTabIds();
      const tabs = getState().tabs || [];
      // názov tabu, nech je z lišty jasné, koho sa čakanie týka
      setBusyTabs(ids.map((id) => tabs.find((t) => t.id === id)?.label || id));
      // dve kontroly po sebe bez práce, aby sa nevošlo medzi dva kroky claude
      idleChecks = ids.length === 0 ? idleChecks + 1 : 0;
      if (idleChecks < 2) return;
      clearInterval(t);
      setState('installing');
      setError(null);
      try {
        await flushSave();
        // ready = novú verziu už nainštalovalo iné okno (hlavná appka / klon), stačí reštart
        await (info?.ready ? updateRestart() : updateInstall()); // pri úspechu sa appka reštartuje
      } catch (e) {
        setError(String(e));
        setState('error');
      }
    };
    const t = setInterval(tick, IDLE_POLL_MS);
    tick();
    return () => clearInterval(t);
  }, [state, info]);
  return {
    info: state === 'hidden' ? null : info,
    state,
    busyTabs,
    error,
    install: () => setState('waiting'),
    cancel: () => setState('idle'),
    hide: () => setState('hidden'),
  };
}

function UpdateBar({ update }) {
  const { info, state, busyTabs, error, install, cancel, hide } = update;
  const busyNames = busyTabs.map((l) => `„${l}“`).join(', ');
  const busyWho = busyTabs.length === 1 ? `tab ${busyNames}` : `taby ${busyNames}`;
  if (!info) return null;
  if (state === 'installing') {
    return (
      <div className="update-bar" role="status">
        <span>
          {info.ready
            ? `Reštartujem na verziu ${info.latest}…`
            : `Inštalujem verziu ${info.latest}… ${isLinux ? 'zadaj heslo v okne, ktoré vyskočí. ' : ''}Appka sa potom reštartuje.`}
        </span>
      </div>
    );
  }
  if (state === 'waiting') {
    return (
      <div className="update-bar" role="status">
        <span>
          {busyTabs.length > 0
            ? `Čakám, kým Claude dokončí prácu (${busyWho}). ${info.ready ? 'Reštartujem' : `Verziu ${info.latest} nainštalujem`} hneď potom.`
            : `Claude nepracuje, o chvíľu ${info.ready ? 'reštartujem' : `inštalujem verziu ${info.latest}`}…`}
        </span>
        <button className="update-bar-btn" onClick={cancel}>
          Zrušiť
        </button>
      </div>
    );
  }
  return (
    <div className="update-bar" role="status">
      {info.ready ? (
        <span>
          Verzia <b>{info.latest}</b> je už nainštalovaná (toto okno beží na {info.current}). Reštartuje sa, keď Claude
          v žiadnom tabe nepracuje; session sa obnovia.
        </span>
      ) : (
        <span>
          Je dostupná nová verzia <b>{info.latest}</b> (máš {info.current}). Nainštaluje sa, keď Claude v žiadnom
          tabe nepracuje; appka sa potom reštartuje a session sa obnovia.
          {isMac && ' Ak sa macOS opýta na prístup ku Keychainu, daj „Vždy povoliť“.'}
        </span>
      )}
      {state === 'error' && <span className="update-bar-error">{error}</span>}
      <button className="update-bar-btn primary" onClick={install}>
        {info.ready ? 'Reštartovať' : 'Aktualizovať'}
      </button>
      <button className="update-bar-btn" onClick={hide}>
        Neskôr
      </button>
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
  const [profile, setProfile] = useState(null); // null = ešte sa načítava, titulok ostáva z Rustu
  const [pairRequest, setPairRequest] = useState(null); // žiadosť telefónu o spárovanie
  const appTheme = useAppState((s) => s.settings.appTheme);
  const githubOpen = useAppState((s) => s.settings.github?.sheetOpen);
  const deepseekModel = useAppState((s) => s.settings.deepseekModel);
  const grokModel = useAppState((s) => s.settings.grokModel);
  const openuncensoredModel = useAppState((s) => s.settings.openuncensoredModel);
  const engine = profile && engineOf(profile, deepseekModel, grokModel, openuncensoredModel);
  const theme = useResolvedTheme(appTheme);
  const update = useUpdate();

  useEffect(() => {
    profileGet()
      .then(setProfile)
      .catch((e) => {
        console.error('profile_get zlyhal:', e);
        setProfile(DEFAULT_PROFILE);
      });
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    if (!profile) return;
    const title = windowTitle(profile, engine);
    document.title = title;
    document.documentElement.style.setProperty('--accent', profile.color);
    document.documentElement.style.setProperty('--accent-text', readableText(profile.color) || '#ffffff');
    getCurrentWindow()
      .setTitle(title)
      .catch(() => {});
  }, [profile, engine]);

  // režim účtu zmenený v Nastaveniach → lišta a titulok hneď ukážu nový model
  useEffect(() => {
    const onMode = (e) => setProfile((p) => p && { ...p, accountMode: e.detail });
    window.addEventListener('whcc:account-mode', onMode);
    return () => window.removeEventListener('whcc:account-mode', onMode);
  }, []);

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

  // Telefón sa chce pripojiť — dialóg patrí App, aby bol nad čímkoľvek (aj Nastaveniami).
  useEffect(() => {
    const unlisten = onRemotePairRequest(setPairRequest);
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
          {profile && <span className="profile-name">{appLabel(profile)}</span>}
          {engine && (
            <span className="profile-engine" title="Na tomto modeli bežia nové taby">
              {engine}
            </span>
          )}
        </div>
        {/* sem Claude panel môže vložiť lištu tabov (portál do #topbar-center) */}
        <div className="topbar-center" id="topbar-center" />
        <div className="topbar-switch">
          <button
            className={`topbar-btn${githubOpen ? ' active' : ''}`}
            onClick={() => {
              setGithubSetting('sheetOpen', !githubOpen);
              setView('claude');
            }}
            title="Vývoj z GitHubu"
          >
            Vývoj
          </button>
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
        <div className="view claude-view" style={{ display: view === 'claude' ? undefined : 'none' }}>
          {githubOpen && <GithubSheet />}
          <ClaudePanel isVisible={view === 'claude'} />
        </div>
        {view === 'settings' && (
          <div className="view">
            <Settings initialSection={settingsSection} onOpenLoginTab={openLoginTab} />
          </div>
        )}
      </main>
      {pairRequest && <RemotePairDialog request={pairRequest} onClose={() => setPairRequest(null)} />}
    </div>
  );
}
