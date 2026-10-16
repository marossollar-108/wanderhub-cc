const CHIPS = ['red', 'green', 'yellow', 'blue', 'magenta', 'cyan'];

/** Dlaždica témy s miniatúrou farieb. */
export default function ThemeCard({ theme, active, onSelect }) {
  const c = theme.colors;
  return (
    <button type="button" className={`st-themecard${active ? ' active' : ''}`} onClick={onSelect}>
      <span className="st-themecard-mini" style={{ background: c.background, color: c.foreground }}>
        <span className="st-themecard-line">
          <span style={{ color: c.green }}>$</span> claude <span style={{ background: c.cursor }} className="st-themecard-cursor" />
        </span>
        <span className="st-themecard-chips">
          {CHIPS.map((k) => (
            <i key={k} style={{ background: c[k] }} />
          ))}
        </span>
      </span>
      <span className="st-themecard-name">{theme.name}</span>
      <span className="st-themecard-meta">
        {theme.builtin ? 'vstavaná' : 'vlastná'} · {theme.appearance === 'dark' ? 'tmavá' : 'svetlá'}
      </span>
    </button>
  );
}
