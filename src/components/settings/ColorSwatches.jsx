const PALETTE = ['#EB002F', '#F97316', '#EAB308', '#22C55E', '#06B6D4', '#3B82F6', '#8B5CF6', '#EC4899'];

/** Paleta 8 farieb + vlastná farba cez color picker. */
export default function ColorSwatches({ value, onChange }) {
  const current = (value || '').toLowerCase();
  const isCustom = !PALETTE.some((c) => c.toLowerCase() === current);
  return (
    <div className="st-swatches">
      {PALETTE.map((c) => (
        <button
          key={c}
          type="button"
          className={`st-swatch${c.toLowerCase() === current ? ' active' : ''}`}
          style={{ background: c }}
          onClick={() => onChange(c)}
          aria-label={c}
        />
      ))}
      <label className={`st-swatch custom${isCustom ? ' active' : ''}`} style={isCustom ? { background: value } : undefined} title="Vlastná farba">
        {!isCustom && '+'}
        <input type="color" value={/^#[0-9a-f]{6}$/i.test(value || '') ? value : '#888888'} onChange={(e) => onChange(e.target.value)} />
      </label>
    </div>
  );
}
