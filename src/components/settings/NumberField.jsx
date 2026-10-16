import { useEffect, useState } from 'react';

/** Číselné pole s lokálnym konceptom (dá sa prepísať aj cez prázdne pole); hodnota sa ukladá, len keď je platná. */
export default function NumberField({ label, value, min, max, step = 1, unit, onChange }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);

  const onInput = (e) => {
    setDraft(e.target.value);
    const n = parseFloat(e.target.value);
    if (Number.isFinite(n) && n >= min && n <= max) onChange(n);
  };

  return (
    <label className="st-field">
      <span className="st-field-label">{label}</span>
      <span className="st-numwrap">
        <input
          className="st-input"
          type="number"
          value={draft}
          min={min}
          max={max}
          step={step}
          onChange={onInput}
          onBlur={() => setDraft(String(value))}
        />
        {unit && <span className="st-unit">{unit}</span>}
      </span>
    </label>
  );
}
