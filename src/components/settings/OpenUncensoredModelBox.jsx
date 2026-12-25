import { flushSave, useAppState } from '../../store.js';
import { OPENUNCENSORED_DATA_WARNING, OPENUNCENSORED_MODELS } from '../../profileLabel.js';
import { setSetting } from './stateActions.js';

// Rust číta model zo state.json pri spustení tabu, oneskorené uloženie by ho nemuselo stihnúť.
function chooseModel(id) {
  setSetting('openuncensoredModel', id);
  flushSave();
}

/** Výber modelu pre režim OpenUncensored a upozornenie, kam odchádzajú dáta. */
export default function OpenUncensoredModelBox() {
  const model = useAppState((s) => s.settings.openuncensoredModel);
  const info = OPENUNCENSORED_MODELS.find(([id]) => id === model);
  return (
    <div className="st-card">
      <h3 className="st-h3">Model OpenUncensored</h3>
      <div className="st-segmented">
        {OPENUNCENSORED_MODELS.map(([id, label]) => (
          <button key={id} type="button" className={model === id ? 'active' : ''} onClick={() => chooseModel(id)}>
            {label}
          </button>
        ))}
      </div>
      {info && <p className="st-hint">{info[2]}</p>}
      <p className="st-hint">Platí pre nové taby. Prihlásenie netreba, stačí kľúč.</p>
      <p className="st-msg warn">{OPENUNCENSORED_DATA_WARNING}</p>
    </div>
  );
}
