/** Riadok s prepínačom: názov, vysvetlenie a switch vpravo. */
export default function Toggle({ checked, onChange, label, description }) {
  return (
    <label className="st-toggle">
      <span className="st-toggle-text">
        <span className="st-toggle-label">{label}</span>
        {description && <span className="st-hint">{description}</span>}
      </span>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="st-switch" aria-hidden="true" />
    </label>
  );
}
