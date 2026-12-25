import { useState } from 'react';
import { accountSetMode } from '../../api.js';
import { isLinux } from '../../platform.js';

const MODES = [
  ['main', 'Hlavný účet', 'Použije sa tvoj bežný účet z ~/.claude a existujúce prihlásenie.'],
  ['subscription', 'Vlastné predplatné', 'Samostatné prihlásenie len pre túto appku, oddelené od ostatných appiek.'],
  ['apiKey', 'API kľúč', 'Platí sa podľa spotreby cez Anthropic API kľúč (uložený v ' + (isLinux ? 'GNOME Keyringu' : 'Keychaine') + ').'],
  ['deepseek', 'DeepSeek', 'Claude Code beží na modeli DeepSeek. Platí sa podľa spotreby cez DeepSeek API kľúč, dáta idú do Číny.'],
  ['grok', 'Grok', 'Claude Code beží na modeli Grok od xAI. Platí sa podľa spotreby cez xAI API kľúč; SuperGrok predplatné tu nefunguje.'],
  ['openuncensored', 'OpenUncensored', 'Claude Code beží na modeli z OpenUncensored. Platí sa podľa spotreby cez OpenUncensored API kľúč. Dáta idú cez OpenUncensored a jeho poskytovateľov modelov.'],
];

export default function AccountModeCards({ mode, onChanged }) {
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const choose = async (m) => {
    if (m === mode || busy) return;
    setBusy(true);
    setError(null);
    try {
      await accountSetMode(m);
      window.dispatchEvent(new CustomEvent('whcc:account-mode', { detail: m }));
      onChanged();
    } catch (err) {
      setError(String(err));
    }
    setBusy(false);
  };

  return (
    <div className="st-card">
      <h3 className="st-h3">Režim účtu</h3>
      <div className="st-modecards">
        {MODES.map(([v, title, desc]) => (
          <button key={v} type="button" className={`st-modecard${mode === v ? ' active' : ''}`} onClick={() => choose(v)} disabled={busy}>
            <span className="st-modecard-title">{title}</span>
            <span className="st-hint">{desc}</span>
          </button>
        ))}
      </div>
      <p className="st-hint">Platí pre nové taby. Už otvorené taby bežia ďalej s pôvodným účtom.</p>
      {error && <p className="st-msg err">{error}</p>}
    </div>
  );
}
