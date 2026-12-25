import { useCallback, useEffect, useState } from 'react';
import { secureStatus, pinLock } from '../../api.js';
import PinSetupForm from './PinSetupForm.jsx';
import PinUnlockForm from './PinUnlockForm.jsx';
import AccountModeCards from './AccountModeCards.jsx';
import AccountLoginBox from './AccountLoginBox.jsx';
import ApiKeyBox from './ApiKeyBox.jsx';
import ChangePinForm from './ChangePinForm.jsx';
import CloneProfileBox from './CloneProfileBox.jsx';
import DeepSeekModelBox from './DeepSeekModelBox.jsx';
import GrokModelBox from './GrokModelBox.jsx';
import OpenUncensoredModelBox from './OpenUncensoredModelBox.jsx';

/** Chránená sekcia. Stav účtu sa číta až tu; pri odchode (unmount) sa PIN zamkne. */
export default function AccountSection({ onOpenLoginTab }) {
  const [status, setStatus] = useState(null);
  const [loadError, setLoadError] = useState(null);

  const refresh = useCallback(async () => {
    try {
      setStatus(await secureStatus());
      setLoadError(null);
    } catch (err) {
      setLoadError(String(err));
    }
  }, []);

  useEffect(() => {
    refresh();
    return () => {
      pinLock().catch(() => {});
    };
  }, [refresh]);

  // Odomknutie vypršalo uprostred práce → obnov stav, formulár sa prepne na zámok.
  const onLockedOut = useCallback(
    (message) => {
      if (/odomkn/i.test(message)) refresh();
    },
    [refresh],
  );

  const lock = async () => {
    try {
      await pinLock();
    } catch {
      // aj tak načítaj skutočný stav
    }
    refresh();
  };

  let body;
  if (loadError) body = <p className="st-msg err">{loadError}</p>;
  else if (!status) body = <p className="st-hint">Načítavam…</p>;
  else if (!status.pinSet) body = <PinSetupForm onDone={refresh} />;
  else if (!status.unlocked) body = <PinUnlockForm lockedSeconds={status.lockedSeconds || 0} onDone={refresh} onRefresh={refresh} />;
  else {
    body = (
      <>
        <AccountModeCards mode={status.accountMode} onChanged={refresh} />
        {status.accountMode === 'deepseek' ? (
          <>
            <ApiKeyBox provider="deepseek" apiKeyIsSet={status.deepseekKeySet} onChanged={refresh} onLockedOut={onLockedOut} />
            <DeepSeekModelBox />
          </>
        ) : status.accountMode === 'grok' ? (
          <>
            <ApiKeyBox provider="grok" apiKeyIsSet={status.grokKeySet} onChanged={refresh} onLockedOut={onLockedOut} />
            <GrokModelBox />
          </>
        ) : status.accountMode === 'openuncensored' ? (
          <>
            <ApiKeyBox provider="openuncensored" apiKeyIsSet={status.openuncensoredKeySet} onChanged={refresh} onLockedOut={onLockedOut} />
            <OpenUncensoredModelBox />
          </>
        ) : (
          <>
            <AccountLoginBox mode={status.accountMode} onOpenLoginTab={onOpenLoginTab} onLockedOut={onLockedOut} />
            <ApiKeyBox apiKeyIsSet={status.apiKeySet} onChanged={refresh} onLockedOut={onLockedOut} />
          </>
        )}
        <ChangePinForm />
        <CloneProfileBox onLockedOut={onLockedOut} />
        <div className="st-toolbar">
          <button className="st-btn" onClick={lock}>
            🔒 Zamknúť
          </button>
        </div>
      </>
    );
  }

  return (
    <section className="st-section">
      <h2 className="st-h2">Účet a predplatné 🔒</h2>
      {body}
    </section>
  );
}
