import { flushSave, useAppState } from '../../store.js';
import { GROK_DATA_WARNING, GROK_MODELS } from '../../profileLabel.js';
import { setSetting } from './stateActions.js';

// Rust číta model zo state.json pri spustení tabu, oneskorené uloženie by ho nemuselo stihnúť.
function chooseModel(id) {
  setSetting('grokModel', id);
  flushSave();
}

/** Výber modelu pre režim Grok a upozornenie, kam odchádzajú dáta. */
export default function GrokModelBox() {
  const model = useAppState((s) => s.settings.grokModel);
  const info = GROK_MODELS.find(([id]) => id === model);
  return (
    <div className="st-card">
      <h3 className="st-h3">Model Grok</h3>
      <div className="st-segmented">
        {GROK_MODELS.map(([id, label]) => (
          <button key={id} type="button" className={model === id ? 'active' : ''} onClick={() => chooseModel(id)}>
            {label}
          </button>
        ))}
      </div>
      {info && <p className="st-hint">{info[2]}</p>}
      <p className="st-hint">Platí pre nové taby. Prihlásenie netreba, stačí kľúč; SuperGrok predplatné v Claude Code nefunguje.</p>
      <p className="st-msg warn">{GROK_DATA_WARNING}</p>
    </div>
  );
}
