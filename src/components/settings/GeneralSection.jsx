import { useEffect, useState } from 'react';
import { launchersList } from '../../api.js';
import { useAppState } from '../../store.js';
import Toggle from './Toggle.jsx';
import { setSetting } from './stateActions.js';

const DEFAULT_BASE = '~/Documents/GitHub';
const DEFAULT_LAUNCHERS = '~/Documents/GitHub/claudecode-setup/terminal';

export default function GeneralSection() {
  const settings = useAppState((s) => s.settings);
  const [base, setBase] = useState(settings.baseDir);
  useEffect(() => setBase(settings.baseDir), [settings.baseDir]);
  const [lDir, setLDir] = useState(settings.launchersDir);
  useEffect(() => setLDir(settings.launchersDir), [settings.launchersDir]);
  const [check, setCheck] = useState(null); // { busy } | { list } | { error }

  const runCheck = () => {
    setCheck({ busy: true });
    launchersList(settings.launchersDir)
      .then((list) => setCheck({ list: Array.isArray(list) ? list : [] }))
      .catch((e) => setCheck({ error: String(e) }));
  };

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
        <label className="st-field">
          <span className="st-field-label">Priečinok so spúšťačmi</span>
          <input
            className="st-input mono"
            value={lDir}
            spellCheck={false}
            onChange={(e) => {
              setLDir(e.target.value);
              if (e.target.value.trim()) setSetting('launchersDir', e.target.value);
            }}
            onBlur={() => {
              if (!lDir.trim()) {
                setLDir(DEFAULT_LAUNCHERS);
                setSetting('launchersDir', DEFAULT_LAUNCHERS);
              }
            }}
          />
          <span className="st-hint">
            Skripty s riadkom <code># cc-launcher: name=…; color=…; description=…</code> (medzi prvými 40 riadkami).
            Sú spoločné pre macOS aj Linux a pochádzajú z repa claudecode-setup. Nový tab ich vie spustiť namiesto holého claude.
          </span>
        </label>
        <div className="st-inline">
          <button type="button" className="st-btn small" onClick={runCheck} disabled={check?.busy}>
            {check?.busy ? 'Kontrolujem…' : 'Skontrolovať'}
          </button>
        </div>
        {check?.error && <span className="st-hint">{check.error}</span>}
        {check?.list && (
          <span className="st-hint">
            {check.list.length === 0
              ? 'Nenašiel sa žiadny spúšťač.'
              : `Nájdených: ${check.list.length} – ${check.list.map((l) => l.name).join(', ')}`}
          </span>
        )}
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
          description="Platí pre appky s vlastným predplatným, API kľúčom, DeepSeekom, Grokom alebo OpenUncensored (cloudové režimy pamäť nedostanú). Prihlásenie a história účtu ostávajú oddelené."
        />
      </div>
    </section>
  );
}
