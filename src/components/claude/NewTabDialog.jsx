import { useEffect, useMemo, useRef, useState } from 'react';
import { foldersList, launchersList } from '../../api.js';
import Modal from './Modal.jsx';
import ColorPicker from './ColorPicker.jsx';
import { folderThemeFor } from './tabLogic.js';

const MODE_KEY = 'whcc:newTabMode';
const readMode = () => {
  try {
    const m = localStorage.getItem(MODE_KEY);
    return m === 'launcher' || m === 'shell' ? m : 'folder';
  } catch {
    return 'folder';
  }
};
const VIEW_KEY = 'whcc:newTabView';
const readView = () => {
  try {
    return localStorage.getItem(VIEW_KEY) === 'chat' ? 'chat' : 'terminal';
  } catch {
    return 'terminal';
  }
};

/**
 * Dialóg nového tabu: hľadanie priečinka, label, farba, téma okna. `folder` '' = základný priečinok.
 * Téma sa predvyplní tou, ktorú mal priečinok naposledy (`folderThemes`); `null` = predvolená.
 * Režim „Spúšťač“ namiesto priečinka vyberie skript z `launchersDir` (+ voliteľné argumenty).
 * Režim „Terminál“ spustí čistý shell v priečinku – bez výberu témy okna (tú netreba).
 */
export default function NewTabDialog({
  baseDir,
  launchersDir,
  themes,
  defaultTheme,
  folderThemes,
  onCreate,
  onCreateLauncher,
  onCreateShell,
  onCancel,
}) {
  const [mode, setModeState] = useState(readMode);
  const [view, setViewState] = useState(readView);
  const [launchers, setLaunchers] = useState([]);
  const [lLoading, setLLoading] = useState(true);
  const [lError, setLError] = useState(null);
  const [launcherId, setLauncherId] = useState(null);
  const [args, setArgs] = useState('');
  const setMode = (m) => {
    setModeState(m);
    try {
      localStorage.setItem(MODE_KEY, m);
    } catch {
      // localStorage nemusí byť dostupné – voľba sa len nezapamätá
    }
  };
  // posledná voľba (chat/terminál) platí aj pre ďalšiu novú session
  const setView = (v) => {
    setViewState(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      // localStorage nemusí byť dostupné
    }
  };
  const [folders, setFolders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState('');
  const [label, setLabel] = useState('');
  const [labelTouched, setLabelTouched] = useState(false);
  const [color, setColor] = useState(null);
  const [themeId, setThemeId] = useState(() => folderThemeFor(folderThemes, '', themes));
  const listRef = useRef(null);

  useEffect(() => {
    let alive = true;
    foldersList(baseDir)
      .then((list) => alive && setFolders(Array.isArray(list) ? list : []))
      .catch((e) => alive && setError(String(e)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [baseDir]);

  useEffect(() => {
    let alive = true;
    setLLoading(true);
    launchersList(launchersDir)
      .then((list) => {
        if (!alive) return;
        const l = Array.isArray(list) ? list : [];
        setLaunchers(l);
        setLauncherId((cur) => (l.some((x) => x.id === cur) ? cur : l[0]?.id ?? null));
      })
      .catch((e) => alive && setLError(String(e)))
      .finally(() => alive && setLLoading(false));
    return () => {
      alive = false;
    };
  }, [launchersDir]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? folders.filter((f) => f.toLowerCase().includes(q)) : folders;
  }, [folders, query]);

  // Po zmene hľadania vyber prvý nájdený priečinok
  useEffect(() => {
    if (query.trim() && filtered.length > 0) pick(filtered[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  function pick(folder) {
    setSelected(folder);
    if (!labelTouched) setLabel(folder);
    setThemeId(folderThemeFor(folderThemes, folder, themes));
  }

  const move = (delta) => {
    const options = ['', ...filtered];
    const idx = Math.max(0, options.indexOf(selected));
    const next = options[Math.min(options.length - 1, Math.max(0, idx + delta))];
    pick(next);
    requestAnimationFrame(() => listRef.current?.querySelector('.selected')?.scrollIntoView({ block: 'nearest' }));
  };

  const isLauncher = mode === 'launcher';
  const isShell = mode === 'shell';
  const currentLauncher = launchers.find((l) => l.id === launcherId) || null;

  const moveLauncher = (delta) => {
    if (launchers.length === 0) return;
    const idx = Math.max(0, launchers.findIndex((l) => l.id === launcherId));
    setLauncherId(launchers[Math.min(launchers.length - 1, Math.max(0, idx + delta))].id);
    requestAnimationFrame(() => listRef.current?.querySelector('.selected')?.scrollIntoView({ block: 'nearest' }));
  };

  const submit = () => {
    if (isLauncher) {
      if (currentLauncher) onCreateLauncher(currentLauncher, args);
      return;
    }
    if (isShell) {
      onCreateShell({ folder: selected, label: label.trim() || selected || 'Terminál', color });
      return;
    }
    onCreate({ folder: selected, label: label.trim() || selected || 'Claude', color, themeId, view });
  };

  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      isLauncher ? moveLauncher(1) : move(1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      isLauncher ? moveLauncher(-1) : move(-1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      submit();
    }
  };

  return (
    <Modal title={isShell ? 'Nový terminál' : 'Nová Claude session'} onClose={onCancel} wide>
      <div className="claude-form" onKeyDown={onKeyDown}>
        <div className="claude-mode-switch" role="tablist">
          <button type="button" role="tab" aria-selected={mode === 'folder'} className={`claude-mode${mode === 'folder' ? ' active' : ''}`} onClick={() => setMode('folder')}>
            Priečinok
          </button>
          <button type="button" role="tab" aria-selected={mode === 'launcher'} className={`claude-mode${mode === 'launcher' ? ' active' : ''}`} onClick={() => setMode('launcher')}>
            Spúšťač
          </button>
          <button type="button" role="tab" aria-selected={isShell} className={`claude-mode${isShell ? ' active' : ''}`} onClick={() => setMode('shell')}>
            Terminál
          </button>
        </div>
        {isLauncher ? (
          <>
            <div className="claude-folder-list" ref={listRef}>
              {lLoading && <div className="claude-folder-note">Načítavam…</div>}
              {lError && <div className="claude-folder-note error">{lError}</div>}
              {!lLoading && !lError && launchers.length === 0 && (
                <div className="claude-folder-note">
                  V <code>{launchersDir}</code> nie sú žiadne spúšťače so značkou <code># cc-launcher:</code>.{' '}
                  <a
                    href="#"
                    onClick={(e) => {
                      e.preventDefault();
                      onCancel();
                      window.dispatchEvent(new CustomEvent('whcc:open-settings', { detail: { section: 'general' } }));
                    }}
                  >
                    Nastavenia → Všeobecné
                  </a>
                </div>
              )}
              {launchers.map((l) => (
                <button
                  type="button"
                  key={l.id}
                  className={`claude-launcher${launcherId === l.id ? ' selected' : ''}`}
                  onClick={() => setLauncherId(l.id)}
                  onDoubleClick={submit}
                >
                  <span className="claude-launcher-dot" style={{ background: l.color || 'var(--text-muted)' }} />
                  <span className="claude-launcher-text">
                    <strong>{l.name}</strong>
                    {l.description && <span className="claude-launcher-desc">{l.description}</span>}
                  </span>
                </button>
              ))}
            </div>
            <label className="claude-field">
              <span>Argumenty (voliteľné)</span>
              <input
                autoFocus
                className="claude-input"
                placeholder="napr. teatro-cinema, ocean lamatax alebo nova"
                value={args}
                spellCheck={false}
                onChange={(e) => setArgs(e.target.value)}
              />
            </label>
          </>
        ) : (
          <>
        <label className="claude-field">
          <span>Priečinok</span>
          <input
            autoFocus
            className="claude-input"
            placeholder="Hľadať priečinok…"
            value={query}
            spellCheck={false}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <div className="claude-folder-list" ref={listRef}>
          <button type="button" className={`claude-folder${selected === '' ? ' selected' : ''}`} onClick={() => pick('')}>
            <em>(základný priečinok)</em>
          </button>
          {loading && <div className="claude-folder-note">Načítavam…</div>}
          {error && <div className="claude-folder-note error">{error}</div>}
          {!loading && !error && filtered.length === 0 && <div className="claude-folder-note">Nič sa nenašlo.</div>}
          {filtered.map((f) => (
            <button
              type="button"
              key={f}
              className={`claude-folder${selected === f ? ' selected' : ''}`}
              onClick={() => pick(f)}
              onDoubleClick={submit}
            >
              {f}
            </button>
          ))}
        </div>
        <label className="claude-field">
          <span>Názov tabu</span>
          <input
            className="claude-input"
            value={label}
            placeholder={isShell ? 'Terminál' : 'Claude'}
            onChange={(e) => {
              setLabel(e.target.value);
              setLabelTouched(true);
            }}
          />
        </label>
        <div className="claude-field">
          <span>Farba</span>
          <ColorPicker value={color} onPick={setColor} />
        </div>
        {!isShell && (
          <div className="claude-field">
            <span>Téma okna</span>
            <div className="claude-theme-chips">
              {[{ id: null, name: 'Predvolená', colors: defaultTheme.colors, title: `Predvolená (${defaultTheme.name})` }, ...themes].map(
                (th) => (
                  <button
                    type="button"
                    key={th.id ?? ''}
                    title={th.title || th.name}
                    className={`claude-theme-chip${themeId === th.id ? ' selected' : ''}`}
                    style={{ '--chip-bg': th.colors.background, '--chip-fg': th.colors.foreground }}
                    onClick={() => setThemeId(th.id)}
                  >
                    {th.name}
                  </button>
                ),
              )}
            </div>
          </div>
        )}
        {!isShell && (
          <div className="claude-field">
            <span>Zobrazenie</span>
            <div className="claude-mode-switch" role="tablist" aria-label="Zobrazenie novej session">
              <button
                type="button"
                role="tab"
                aria-selected={view === 'terminal'}
                className={`claude-mode${view === 'terminal' ? ' active' : ''}`}
                onClick={() => setView('terminal')}
              >
                Terminál
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={view === 'chat'}
                className={`claude-mode${view === 'chat' ? ' active' : ''}`}
                onClick={() => setView('chat')}
              >
                Chat
              </button>
            </div>
          </div>
        )}
          </>
        )}
      </div>
      <div className="claude-modal-actions">
        <button className="claude-btn" onClick={onCancel}>
          Zrušiť
        </button>
        <button className="claude-btn primary" onClick={submit} disabled={isLauncher && !currentLauncher}>
          Spustiť
        </button>
      </div>
    </Modal>
  );
}
