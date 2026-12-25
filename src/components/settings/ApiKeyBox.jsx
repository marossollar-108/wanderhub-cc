import { useState } from 'react';
import { apiKeySet } from '../../api.js';
import { isLinux } from '../../platform.js';

const PROVIDERS = {
  anthropic: { title: 'Anthropic API kľúč', placeholder: 'sk-ant-…', mode: 'API kľúč', source: '' },
  deepseek: { title: 'DeepSeek API kľúč', placeholder: 'sk-…', mode: 'DeepSeek', source: ' Získaš ho na platform.deepseek.com/api_keys.' },
  grok: { title: 'Grok API kľúč', placeholder: 'xai-…', mode: 'Grok', source: ' Získaš ho na console.x.ai (platíš kreditom); SuperGrok predplatné tu nefunguje.' },
  openuncensored: { title: 'OpenUncensored API kľúč', placeholder: 'ou-…', mode: 'OpenUncensored', source: ' Získaš ho na openuncensored.com/credits.' },
};

/** API kľúč: po uložení sa hodnota nikdy nezobrazí, len stav „uložený ✓“. */
export default function ApiKeyBox({ provider = 'anthropic', apiKeyIsSet, onChanged, onLockedOut }) {
  const labels = PROVIDERS[provider];
  const [key, setKey] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const run = async (value) => {
    setBusy(true);
    setError(null);
    try {
      await apiKeySet(value, provider);
      setKey('');
      onChanged();
    } catch (err) {
      setError(String(err));
      onLockedOut(String(err));
    }
    setBusy(false);
  };

  return (
    <div className="st-card">
      <h3 className="st-h3">
        {labels.title} {apiKeyIsSet && <span className="st-badge ok">uložený ✓</span>}
      </h3>
      <form
        className="st-inline"
        onSubmit={(e) => {
          e.preventDefault();
          if (key.trim()) run(key.trim());
        }}
      >
        <input
          className="st-input mono"
          type="password"
          autoComplete="off"
          spellCheck={false}
          placeholder={apiKeyIsSet ? 'Nový kľúč (nahradí uložený)' : labels.placeholder}
          value={key}
          onChange={(e) => setKey(e.target.value)}
        />
        <button className="st-btn primary" type="submit" disabled={busy || !key.trim()}>
          Uložiť
        </button>
        {apiKeyIsSet && (
          <button className="st-btn danger" type="button" disabled={busy} onClick={() => run(null)}>
            Zmazať
          </button>
        )}
      </form>
      <p className="st-hint">
        Kľúč sa ukladá do {isLinux ? 'GNOME Keyringu' : 'Keychainu macOS'}, nie do súborov appky. Použije sa v režime „{labels.mode}“.{labels.source}
      </p>
      {error && <p className="st-msg err">{error}</p>}
    </div>
  );
}
