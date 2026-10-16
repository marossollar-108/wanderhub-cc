import { useState } from 'react';
import { pinSet } from '../../api.js';
import { PIN_RE } from './PinSetupForm.jsx';

export default function ChangePinForm() {
  const [open, setOpen] = useState(false);
  const [oldPin, setOldPin] = useState('');
  const [pin, setPin] = useState('');
  const [pin2, setPin2] = useState('');
  const [error, setError] = useState(null);
  const [done, setDone] = useState(false);

  const digits = (setter) => (e) => setter(e.target.value.replace(/\D/g, ''));

  const submit = async (e) => {
    e.preventDefault();
    setDone(false);
    if (!PIN_RE.test(pin)) return setError('Nový PIN musí mať 4 až 8 číslic.');
    if (pin !== pin2) return setError('Nové PINy sa nezhodujú.');
    try {
      await pinSet(pin, oldPin);
      setError(null);
      setDone(true);
      setOpen(false);
      setOldPin('');
      setPin('');
      setPin2('');
    } catch (err) {
      setError(String(err));
    }
  };

  return (
    <div className="st-card">
      <h3 className="st-h3">PIN</h3>
      {!open ? (
        <div className="st-toolbar">
          <button className="st-btn" onClick={() => setOpen(true)}>
            Zmeniť PIN
          </button>
          {done && <span className="st-msg ok">PIN zmenený ✓</span>}
        </div>
      ) : (
        <form className="st-narrow" onSubmit={submit}>
          <label className="st-field">
            <span className="st-field-label">Terajší PIN</span>
            <input className="st-input" type="password" inputMode="numeric" autoComplete="off" maxLength={8} value={oldPin} onChange={digits(setOldPin)} autoFocus />
          </label>
          <label className="st-field">
            <span className="st-field-label">Nový PIN (4–8 číslic)</span>
            <input className="st-input" type="password" inputMode="numeric" autoComplete="off" maxLength={8} value={pin} onChange={digits(setPin)} />
          </label>
          <label className="st-field">
            <span className="st-field-label">Nový PIN znova</span>
            <input className="st-input" type="password" inputMode="numeric" autoComplete="off" maxLength={8} value={pin2} onChange={digits(setPin2)} />
          </label>
          {error && <p className="st-msg err">{error}</p>}
          <div className="st-toolbar">
            <button className="st-btn primary" type="submit" disabled={!oldPin || !pin}>
              Uložiť PIN
            </button>
            <button
              className="st-btn"
              type="button"
              onClick={() => {
                setOpen(false);
                setError(null);
              }}
            >
              Zrušiť
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
