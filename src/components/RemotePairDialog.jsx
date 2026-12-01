import { useEffect, useState } from 'react';
import { pinUnlock, remotePairApprove, remotePairReject, secureStatus } from '../api.js';

/**
 * Dialóg „Povoliť zariadeniu … ovládať túto appku?“ — App ho drží nad všetkým
 * (aj nad Nastaveniami). Povolenie vyžaduje PIN, ak je nastavený a zamknutý.
 */
export default function RemotePairDialog({ request, onClose }) {
  const [status, setStatus] = useState(null); // { pinSet, unlocked } | null
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    let alive = true;
    secureStatus()
      .then((s) => alive && setStatus({ pinSet: s.pinSet, unlocked: s.unlocked }))
      .catch(() => alive && setStatus({ pinSet: false, unlocked: true }));
    return () => {
      alive = false;
    };
  }, []);

  const code = (request?.code || '').replace(/(\d{3})(\d{3})/, '$1 $2');
  const needsPin = status?.pinSet && !status?.unlocked;

  const approve = async () => {
    setBusy(true);
    setError(null);
    try {
      if (needsPin) {
        if (!(await pinUnlock(pin))) {
          setError('PIN nesedí.');
          setBusy(false);
          return;
        }
      }
      await remotePairApprove(request.requestId);
      onClose();
    } catch (e) {
      setError(String(e));
      setBusy(false);
    }
  };

  const reject = async () => {
    setBusy(true);
    try {
      await remotePairReject(request.requestId);
    } catch {
      // žiadosť medzitým vypršala — zavrieť je správne aj tak
    }
    onClose();
  };

  return (
    <div className="pair-overlay" role="dialog" aria-modal="true">
      <div className="pair-card">
        <strong className="pair-title">Povoliť telefónu ovládať túto appku?</strong>
        <p className="pair-sub">
          Zariadenie <b>{request?.deviceName || 'neznáme'}</b> sa chce pripojiť
          {request?.login ? (
            <>
              {' '}
              (login <span className="pair-login">{request.login}</span>)
            </>
          ) : null}
          . Po povolení bude mať plný terminál so `--dangerously-skip-permissions`.
        </p>
        <div className="pair-code" aria-label={`Kód ${code}`}>
          {code || '······'}
        </div>
        <p className="pair-hint">Na telefóne musí byť rovnaký kód. Žiadosť platí 5 minút.</p>
        {needsPin && (
          <label className="pair-pin">
            <span>PIN</span>
            <input
              type="password"
              inputMode="numeric"
              autoFocus
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 8))}
              onKeyDown={(e) => e.key === 'Enter' && pin.length >= 4 && approve()}
              placeholder="••••"
            />
          </label>
        )}
        {error && <p className="pair-error">{error}</p>}
        <div className="pair-actions">
          <button type="button" className="st-btn" onClick={reject} disabled={busy}>
            Zamietnuť
          </button>
          <button
            type="button"
            className="st-btn primary"
            onClick={approve}
            disabled={busy || (needsPin && pin.length < 4)}
          >
            {busy ? 'Povoľujem…' : 'Povoliť'}
          </button>
        </div>
      </div>
    </div>
  );
}
