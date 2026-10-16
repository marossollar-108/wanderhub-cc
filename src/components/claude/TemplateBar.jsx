/** Lišta šablón pod terminálom. `insert` vloží text, `send` vloží text a odošle. */
export default function TemplateBar({ templates, disabled, onRun }) {
  if (!templates || templates.length === 0) {
    return (
      <div className="claude-templatebar empty">
        <span>Šablóny pridáš v Nastaveniach</span>
      </div>
    );
  }
  return (
    <div className="claude-templatebar">
      {templates.map((t) => (
        <button
          key={t.id}
          className="claude-chip"
          style={t.color ? { '--chip': t.color } : undefined}
          disabled={disabled}
          title={t.mode === 'send' ? 'Vloží a odošle' : 'Vloží bez odoslania'}
          onClick={() => onRun(t)}
        >
          {t.name}
        </button>
      ))}
    </div>
  );
}
