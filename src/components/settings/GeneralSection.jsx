import { useEffect, useState } from 'react';
import { useAppState } from '../../store.js';
import Toggle from './Toggle.jsx';
import { setSetting } from './stateActions.js';

const DEFAULT_BASE = '~/Documents/GitHub';

export default function GeneralSection() {
  const settings = useAppState((s) => s.settings);
  const [base, setBase] = useState(settings.baseDir);
  useEffect(() => setBase(settings.baseDir), [settings.baseDir]);

  return (
    <section className="st-section">
      <h2 className="st-h2">Všeobecné</h2>

      <div className="st-card">
        <label className="st-field">
          <span className="st-field-label">Základný priečinok projektov</span>
          <input
            className="st-input mono"
            value={base}
            spellCheck={false}
            onChange={(e) => {
              setBase(e.target.value);
              if (e.target.value.trim()) setSetting('baseDir', e.target.value);
            }}
            onBlur={() => {
              if (!base.trim()) {
                setBase(DEFAULT_BASE);
                setSetting('baseDir', DEFAULT_BASE);
              }
            }}
          />
          <span className="st-hint">Nové taby hľadajú priečinky tu. „~“ znamená tvoj domovský priečinok.</span>
        </label>
      </div>

      <div className="st-card">
        <Toggle
          checked={settings.restoreSessions}
          onChange={(v) => setSetting('restoreSessions', v)}
          label="Po reštarte obnoviť konverzácie"
          description="Pri štarte sa taby otvoria znova a claude naváže na predchádzajúcu konverzáciu."
        />
        <Toggle
          checked={settings.shareClaudeSetup}
          onChange={(v) => setSetting('shareClaudeSetup', v)}
          label="Zdieľať moje pravidlá, skilly, agentov, hooky a pamäť z ~/.claude"
          description="Platí pre appky s vlastným predplatným alebo API kľúčom. Prihlásenie a história účtu ostávajú oddelené."
        />
      </div>
    </section>
  );
}
