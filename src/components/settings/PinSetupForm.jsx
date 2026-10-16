import { useState } from 'react';
import { pinSet } from '../../api.js';

export const PIN_RE = /^\d{4,8}$/;

/** Prvé nastavenie PINu: 4–8 číslic, zadať 2×. */
export default function PinSetupForm({ onDone }) {
  const [pin, setPin] = useState('');
  const [pin2, setPin2] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    if (!PIN_RE.test(pin)) return setError('PIN musí mať 4 až 8 číslic.');
    if (pin !== pin2) return setError('PINy sa nezhodujú.');
    setBusy(true);
    setError(null);
    try {
      await pinSet(pin);
      onDone();
    } catch (err) {
      setError(String(err));
      setBusy(false);
    }
  };

  return (
    <form className="st-card st-narrow" onSubmit={submit}>
      <h3 className="st-h3">Nastav PIN</h3>
      <p className="st-hint">Táto sekcia je chránená PINom. Bez neho sa k účtu a predplatnému nikto nedostane.</p>
      <label className="st-field">
        <span className="st-field-label">PIN (4–8 číslic)</span>
        <input className="st-input" type="password" inputMode="numeric" autoComplete="off" maxLength={8} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} autoFocus />
      </label>
      <label className="st-field">
        <span className="st-field-label">PIN znova</span>
        <input className="st-input" type="password" inputMode="numeric" autoComplete="off" maxLength={8} value={pin2} onChange={(e) => setPin2(e.target.value.replace(/\D/g, ''))} />
      </label>
      {error && <p className="st-msg err">{error}</p>}
      <div className="st-toolbar">
        <button className="st-btn primary" type="submit" disabled={busy}>
          Nastaviť PIN
        </button>
      </div>
    </form>
  );
}
