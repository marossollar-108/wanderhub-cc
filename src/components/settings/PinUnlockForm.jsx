import { useEffect, useState } from 'react';
import { pinUnlock } from '../../api.js';

/** Odomknutie PINom; pri `lockedSeconds > 0` odpočítava a pole je zablokované. */
export default function PinUnlockForm({ lockedSeconds, onDone, onRefresh }) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [remaining, setRemaining] = useState(lockedSeconds);

  useEffect(() => setRemaining(lockedSeconds), [lockedSeconds]);

  useEffect(() => {
    if (remaining <= 0) return undefined;
    const t = setTimeout(() => {
      if (remaining <= 1) {
        setRemaining(0);
        onRefresh();
      } else {
        setRemaining(remaining - 1);
      }
    }, 1000);
    return () => clearTimeout(t);
  }, [remaining, onRefresh]);

  const blocked = remaining > 0;

  const submit = async (e) => {
    e.preventDefault();
    if (blocked || !pin) return;
    setBusy(true);
    setError(null);
    try {
      const ok = await pinUnlock(pin);
      if (ok) {
        onDone();
        return;
      }
      setError('Nesprávny PIN.');
      setPin('');
      onRefresh(); // po 5 chybách príde zámok
    } catch (err) {
      setError(String(err));
    }
    setBusy(false);
  };

  return (
    <form className="st-card st-narrow" onSubmit={submit}>
      <h3 className="st-h3">Sekcia je zamknutá 🔒</h3>
      <label className="st-field">
        <span className="st-field-label">PIN</span>
        <input
          className="st-input"
          type="password"
          inputMode="numeric"
          autoComplete="off"
          maxLength={8}
          value={pin}
          disabled={blocked}
          onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
          autoFocus
        />
      </label>
      {blocked && <p className="st-msg err">Príliš veľa pokusov. Skús znova o {remaining} s.</p>}
      {error && !blocked && <p className="st-msg err">{error}</p>}
      <div className="st-toolbar">
        <button className="st-btn primary" type="submit" disabled={blocked || busy || !pin}>
          Odomknúť
        </button>
      </div>
    </form>
  );
}
