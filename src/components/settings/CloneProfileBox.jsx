import { useEffect, useState } from 'react';
import { profileGet, profileClone, appOpen } from '../../api.js';
import { isLinux } from '../../platform.js';
import ColorSwatches from './ColorSwatches.jsx';

/** „Vytvoriť appku pre ďalšie predplatné“ – klon .app s vlastným menom a farbou. */
export default function CloneProfileBox({ onLockedOut }) {
  const [bundled, setBundled] = useState(null);
  const [linux, setLinux] = useState(isLinux);
  const [name, setName] = useState('');
  const [color, setColor] = useState('#3B82F6');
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

  const create = async () => {
    setBusy(true);
    setError(null);
    setPath(null);
    try {
      setPath(await profileClone(trimmed, color));
      setName('');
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
      <h3 className="st-h3">Vytvoriť appku pre ďalšie predplatné</h3>
      {disabled && <p className="st-msg err">Funguje len v nainštalovanej appke ({linux ? 'nainštaluj .deb balíček' : 'npm run release'}).</p>}
      <p className="st-hint">
        {linux
          ? trimmed
            ? `Vznikne spúšťač „CC ${trimmed}“ v ponuke aplikácií s vlastnou ikonou a prihlásením.`
            : 'Vznikne spúšťač „CC <meno>“ v ponuke aplikácií s vlastnou ikonou a prihlásením.'
          : 'Vznikne samostatná appka v /Applications s vlastným menom, farbou a prihlásením.'}
      </p>
      <fieldset className="st-fieldset" disabled={disabled || busy}>
        <label className="st-field">
          <span className="st-field-label">Meno (1–24 znakov)</span>
          <input className="st-input" value={name} maxLength={24} placeholder="napr. Firma" onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="st-field">
          <span className="st-field-label">Farba</span>
          <ColorSwatches value={color} onChange={setColor} />
        </div>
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
