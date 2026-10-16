import { useState } from 'react';
import { accountStatus, accountLogout } from '../../api.js';
import ConfirmDialog from './ConfirmDialog.jsx';

/** Kontrola prihlásenia, prihlásenie (tab `login`) a odhlásenie. */
export default function AccountLoginBox({ mode, onOpenLoginTab, onLockedOut }) {
  const [output, setOutput] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [confirmLogout, setConfirmLogout] = useState(false);

  const run = async (fn) => {
    setBusy(true);
    setError(null);
    try {
      setOutput(await fn());
    } catch (err) {
      setError(String(err));
      onLockedOut(String(err));
    }
    setBusy(false);
  };

  return (
    <div className="st-card">
      <h3 className="st-h3">Prihlásenie</h3>
      <div className="st-toolbar">
        <button className="st-btn" disabled={busy} onClick={() => run(accountStatus)}>
          Skontrolovať prihlásenie
        </button>
        {mode === 'subscription' && (
          <button className="st-btn primary" onClick={onOpenLoginTab}>
            Prihlásiť sa
          </button>
        )}
        <button className="st-btn danger" disabled={busy} onClick={() => setConfirmLogout(true)}>
          Odhlásiť
        </button>
      </div>
      {error && <p className="st-msg err">{error}</p>}
      {output !== null && <pre className="st-output">{output || '(prázdny výstup)'}</pre>}

      {confirmLogout && (
        <ConfirmDialog
          title="Odhlásiť?"
          message="Účet v tejto appke sa odhlási. Nové taby budú potrebovať prihlásenie."
          confirmLabel="Odhlásiť"
          danger
          onCancel={() => setConfirmLogout(false)}
          onConfirm={() => {
            setConfirmLogout(false);
            run(accountLogout);
          }}
        />
      )}
    </div>
  );
}
