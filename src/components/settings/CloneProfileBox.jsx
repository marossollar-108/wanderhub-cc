import { useEffect, useState } from 'react';
import { profileGet, profileClone, appOpen } from '../../api.js';
import { isLinux } from '../../platform.js';
import { DEEPSEEK_DATA_WARNING, GROK_DATA_WARNING, OPENUNCENSORED_DATA_WARNING } from '../../profileLabel.js';
import ColorSwatches from './ColorSwatches.jsx';

const CLONE_TYPES = [
  ['claude', 'Claude'],
  ['deepseek', 'DeepSeek'],
  ['grok', 'Grok'],
  ['openuncensored', 'OpenUncensored'],
];
const CLAUDE_COLOR = '#3B82F6';
const DEEPSEEK_COLOR = '#4D6BFE';
const DEEPSEEK_NAME = 'DeepSeek';
const GROK_COLOR = '#111827';
const GROK_NAME = 'Grok';
const OPENUNCENSORED_COLOR = '#8B5CF6';
const OPENUNCENSORED_NAME = 'OpenUncensored';

/** Predvolené meno a farba typu; iné hodnoty znamenajú, že ich používateľ prepísal. */
const CLONE_DEFAULTS = {
  claude: { name: '', color: CLAUDE_COLOR },
  deepseek: { name: DEEPSEEK_NAME, color: DEEPSEEK_COLOR },
  grok: { name: GROK_NAME, color: GROK_COLOR },
  openuncensored: { name: OPENUNCENSORED_NAME, color: OPENUNCENSORED_COLOR },
};

/** Pole API kľúča pre typy, ktoré sa neprihlasujú (Claude má prihlásenie). */
const KEY_FIELDS = {
  deepseek: { label: 'DeepSeek API kľúč', placeholder: 'sk-…', source: 'platform.deepseek.com/api_keys', warning: DEEPSEEK_DATA_WARNING },
  grok: { label: 'Grok API kľúč', placeholder: 'xai-…', source: 'console.x.ai', warning: GROK_DATA_WARNING },
  openuncensored: { label: 'OpenUncensored API kľúč', placeholder: 'ou-…', source: 'openuncensored.com/credits', warning: OPENUNCENSORED_DATA_WARNING },
};

/** „Vytvoriť klon appky“ – klon .app s vlastným menom, farbou a typom (Claude, DeepSeek, Grok alebo OpenUncensored). */
export default function CloneProfileBox({ onLockedOut }) {
  const [bundled, setBundled] = useState(null);
  const [linux, setLinux] = useState(isLinux);
  const [name, setName] = useState('');
  const [color, setColor] = useState(CLAUDE_COLOR);
  const [type, setType] = useState('claude');
  const [apiKey, setApiKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [path, setPath] = useState(null);
  const [openError, setOpenError] = useState(null);

  useEffect(() => {
    profileGet()
      .then((p) => {
        setBundled(!!p.bundled);
        if (p.platform) setLinux(p.platform === 'linux');
      })
      .catch(() => setBundled(false));
  }, []);

  const trimmed = name.trim();
  const valid = trimmed.length >= 1 && trimmed.length <= 24;

  const apiMode = type !== 'claude';
  const keyField = KEY_FIELDS[type] || null;

  // predvolené meno a farbu mení len kým ich nikto neprepísal
  const chooseType = (t) => {
    if (t === type) return;
    const prev = CLONE_DEFAULTS[type];
    const next = CLONE_DEFAULTS[t];
    setType(t);
    if (!trimmed || trimmed === prev.name) setName(next.name);
    if (color === prev.color) setColor(next.color);
    setApiKey('');
  };

  const create = async () => {
    setBusy(true);
    setError(null);
    setPath(null);
    try {
      setPath(await profileClone(trimmed, color, type, apiMode ? apiKey.trim() || null : null));
      setName('');
      setApiKey('');
    } catch (err) {
      setError(String(err));
      onLockedOut(String(err));
    }
    setBusy(false);
  };

  const open = async () => {
    setOpenError(null);
    try {
      await appOpen(path);
    } catch (err) {
      setOpenError(String(err));
    }
  };

  const disabled = bundled === false;

  return (
    <div className={`st-card${disabled ? ' st-disabled' : ''}`}>
      <h3 className="st-h3">Vytvoriť klon appky</h3>
      {disabled && <p className="st-msg err">Funguje len v nainštalovanej appke ({linux ? 'nainštaluj .deb balíček' : 'npm run release'}).</p>}
      <p className="st-hint">
        {linux
          ? `Vznikne spúšťač „CC ${trimmed || '<meno>'}“ v ponuke aplikácií s vlastnou ikonou${apiMode ? '' : ' a prihlásením'}.`
          : `Vznikne samostatná appka v /Applications s vlastným menom, farbou${apiMode ? '' : ' a prihlásením'}.`}
      </p>
      <fieldset className="st-fieldset" disabled={disabled || busy}>
        <div className="st-field">
          <span className="st-field-label">Typ</span>
          <div className="st-segmented">
            {CLONE_TYPES.map(([v, label]) => (
              <button key={v} type="button" className={type === v ? 'active' : ''} onClick={() => chooseType(v)}>
                {label}
              </button>
            ))}
          </div>
          <span className="st-hint">
            {type === 'deepseek'
              ? 'Claude Code na modeli DeepSeek, platí sa podľa spotreby. Prihlásenie netreba, stačí API kľúč.'
              : type === 'grok'
                ? 'Claude Code na modeli Grok od xAI, platí sa podľa spotreby. Prihlásenie netreba, stačí API kľúč; SuperGrok predplatné tu nefunguje.'
                : type === 'openuncensored'
                  ? 'Claude Code na modeli z OpenUncensored, platí sa podľa spotreby. Prihlásenie netreba, stačí API kľúč.'
                  : 'Ďalšie predplatné Claude s vlastným prihlásením.'}
          </span>
        </div>
        <label className="st-field">
          <span className="st-field-label">Meno (1–24 znakov)</span>
          <input className="st-input" value={name} maxLength={24} placeholder="napr. Firma" onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="st-field">
          <span className="st-field-label">Farba</span>
          <ColorSwatches value={color} onChange={setColor} />
        </div>
        {keyField && (
          <>
            <label className="st-field">
              <span className="st-field-label">{keyField.label}</span>
              <input
                className="st-input mono"
                type="password"
                autoComplete="off"
                spellCheck={false}
                placeholder={keyField.placeholder}
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
              />
              <span className="st-hint">
                Získaš ho na {keyField.source}. Uloží sa do {linux ? 'GNOME Keyringu' : 'Keychainu macOS'}. Môžeš ho doplniť aj neskôr v klone: Nastavenia → Účet.
              </span>
            </label>
            <p className="st-msg warn">{keyField.warning}</p>
          </>
        )}
        <div className="st-toolbar">
          <button className="st-btn primary" onClick={create} disabled={!valid}>
            {busy ? 'Vytváram… (chvíľu to potrvá)' : 'Vytvoriť appku'}
          </button>
        </div>
      </fieldset>
      {error && <p className="st-msg err">{error}</p>}
      {path && (
        <div className="st-result">
          <span className="st-msg ok">Hotovo ✓</span>
          <code className="st-code">{path}</code>
          <button className="st-btn small" onClick={open}>
            {linux ? 'Spustiť' : 'Otvoriť'}
          </button>
          {openError && <p className="st-msg err">{openError}</p>}
        </div>
      )}
    </div>
  );
}
