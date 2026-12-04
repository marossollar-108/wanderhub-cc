import { useState } from 'react';
import { useAppState, updateState } from '../../store.js';
import { BUILTIN_THEMES, getTheme } from '../../terminal/themes.js';
import ThemeCard from './ThemeCard.jsx';
import ThemePreview from './ThemePreview.jsx';
import ThemeEditor from './ThemeEditor.jsx';
import ThemeExportModal from './ThemeExportModal.jsx';
import ThemeImportModal from './ThemeImportModal.jsx';
import ColorProfileModal from './ColorProfileModal.jsx';
import ConfirmDialog from './ConfirmDialog.jsx';
import { duplicateTheme } from './themeUtils.js';
import { setSetting } from './stateActions.js';
import { showToast } from '../claude/toast.js';

const APP_THEMES = [
  ['system', 'Podľa systému'],
  ['light', 'Svetlá'],
  ['dark', 'Tmavá'],
];
const ZOOM_MIN = -4;
const ZOOM_MAX = 16;

export default function AppearanceSection() {
  const settings = useAppState((s) => s.settings);
  const customThemes = useAppState((s) => s.terminalThemes);
  const [modal, setModal] = useState(null); // 'export' | 'import' | 'delete' | null
  const [profileModal, setProfileModal] = useState(null); // 'export' | 'import' | null

  const active = getTheme({ terminalThemes: customThemes }, settings.terminalThemeId);
  const zoom = settings.fontZoom || 0;

  const addTheme = (theme) => {
    updateState((s) => ({
      ...s,
      terminalThemes: [...s.terminalThemes, theme],
      settings: { ...s.settings, terminalThemeId: theme.id },
    }));
  };

  const deleteActive = () => {
    const id = active.id;
    updateState((s) => ({
      ...s,
      terminalThemes: s.terminalThemes.filter((t) => t.id !== id),
      settings: s.settings.terminalThemeId === id ? { ...s.settings, terminalThemeId: 'wh-dark' } : s.settings,
    }));
    setModal(null);
  };

  const applyProfile = (profile) => {
    updateState((s) => ({
      ...s,
      terminalThemes: [...s.terminalThemes, ...profile.themes],
      settings: {
        ...s.settings,
        ...(profile.defaultThemeId ? { terminalThemeId: profile.defaultThemeId } : null),
        ...(profile.appTheme ? { appTheme: profile.appTheme } : null),
      },
      folderThemes: { ...s.folderThemes, ...profile.folderThemes },
    }));
    setProfileModal(null);
    showToast(
      profile.themes.length
        ? `Profil farieb importovaný (${profile.themes.length} tém)`
        : 'Profil farieb importovaný',
    );
  };

  const setZoom = (z) => setSetting('fontZoom', Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z)));

  return (
    <section className="st-section">
      <h2 className="st-h2">Vzhľad</h2>

      <div className="st-card">
        <h3 className="st-h3">Téma appky</h3>
        <div className="st-segmented">
          {APP_THEMES.map(([v, label]) => (
            <button key={v} type="button" className={settings.appTheme === v ? 'active' : ''} onClick={() => setSetting('appTheme', v)}>
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="st-card">
        <h3 className="st-h3">Predvolená téma terminálu</h3>
        <p className="st-hint">Každý tab môže mať vlastnú: pravý klik na tab → Téma okna.</p>
        <div className="st-themegrid">
          {[...BUILTIN_THEMES, ...customThemes].map((t) => (
            <ThemeCard key={t.id} theme={t} active={t.id === active.id} onSelect={() => setSetting('terminalThemeId', t.id)} />
          ))}
        </div>

        <div className="st-toolbar">
          <button className="st-btn" onClick={() => addTheme(duplicateTheme(active))}>
            Duplikovať „{active.name}“
          </button>
          <button className="st-btn" onClick={() => setModal('export')}>
            Export JSON
          </button>
          <button className="st-btn" onClick={() => setModal('import')}>
            Import JSON
          </button>
          {!active.builtin && (
            <button className="st-btn danger" onClick={() => setModal('delete')}>
              Zmazať tému
            </button>
          )}
        </div>

        <h3 className="st-h3">Náhľad</h3>
        <ThemePreview theme={active} fontZoom={zoom} />

        <div className="st-zoom">
          <span className="st-field-label">Zoom písma</span>
          <button className="st-btn small" onClick={() => setZoom(zoom - 1)} disabled={zoom <= ZOOM_MIN} aria-label="Zmenšiť">
            −
          </button>
          <span className="st-zoom-value">
            {zoom > 0 ? `+${zoom}` : zoom} ({Math.max(9, active.font.size + zoom)} px)
          </span>
          <button className="st-btn small" onClick={() => setZoom(zoom + 1)} disabled={zoom >= ZOOM_MAX} aria-label="Zväčšiť">
            +
          </button>
          <button className="st-btn small" onClick={() => setZoom(0)} disabled={zoom === 0}>
            Reset
          </button>
        </div>
      </div>

      {active.builtin ? (
        <div className="st-card st-note">
          „{active.name}“ je vstavaná téma a upraviť sa nedá. Klikni na <b>Duplikovať</b> a upravuj kópiu.
        </div>
      ) : (
        <div className="st-card">
          <ThemeEditor key={active.id} theme={active} />
        </div>
      )}

      <div className="st-card">
        <h3 className="st-h3">Prenos farieb medzi klonmi</h3>
        <p className="st-hint">
          Vlastné témy, predvolená téma, priradenie k priečinkom a svetlá/tmavá téma appky v jednom
          JSON. Skopíruj ho do iného klonu appky a tam ho vlož cez Import profilu.
        </p>
        <div className="st-toolbar">
          <button className="st-btn" onClick={() => setProfileModal('export')}>
            Export profilu
          </button>
          <button className="st-btn" onClick={() => setProfileModal('import')}>
            Import profilu
          </button>
        </div>
      </div>

      {modal === 'export' && <ThemeExportModal theme={active} onClose={() => setModal(null)} />}
      {profileModal && (
        <ColorProfileModal
          mode={profileModal}
          onImport={applyProfile}
          onClose={() => setProfileModal(null)}
        />
      )}
      {modal === 'import' && (
        <ThemeImportModal
          onClose={() => setModal(null)}
          onImport={(t) => {
            addTheme(t);
            setModal(null);
          }}
        />
      )}
      {modal === 'delete' && (
        <ConfirmDialog
          title="Zmazať tému?"
          message={`Téma „${active.name}“ sa natrvalo zmaže a terminál sa prepne na WanderHUB Dark.`}
          confirmLabel="Zmazať"
          danger
          onConfirm={deleteActive}
          onCancel={() => setModal(null)}
        />
      )}
    </section>
  );
}
