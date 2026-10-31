import { flushSave, useAppState } from '../../store.js';
import { DEEPSEEK_DATA_WARNING, DEEPSEEK_MODELS } from '../../profileLabel.js';
import { setSetting } from './stateActions.js';

// Rust číta model zo state.json pri spustení tabu, oneskorené uloženie by ho nemuselo stihnúť.
function chooseModel(id) {
  setSetting('deepseekModel', id);
  flushSave();
}

/** Výber modelu pre režim DeepSeek a upozornenie, kam odchádzajú dáta. */
export default function DeepSeekModelBox() {
  const model = useAppState((s) => s.settings.deepseekModel);
  const info = DEEPSEEK_MODELS.find(([id]) => id === model);
  return (
    <div className="st-card">
      <h3 className="st-h3">Model DeepSeek</h3>
      <div className="st-segmented">
        {DEEPSEEK_MODELS.map(([id, label]) => (
          <button key={id} type="button" className={model === id ? 'active' : ''} onClick={() => chooseModel(id)}>
            {label}
          </button>
        ))}
      </div>
      {info && <p className="st-hint">{info[2]}</p>}
      <p className="st-hint">Platí pre nové taby. Prihlásenie netreba, stačí kľúč.</p>
      <p className="st-msg warn">{DEEPSEEK_DATA_WARNING}</p>
    </div>
  );
}
