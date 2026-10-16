import { TAB_COLORS } from './tabLogic.js';

/** Rad farebných bodiek; `null` = predvolená. */
export default function ColorPicker({ value, onPick }) {
  return (
    <div className="claude-colors">
      {TAB_COLORS.map((c) => (
        <button
          type="button"
          key={c.name}
          title={c.name}
          aria-label={c.name}
          className={`claude-swatch${c.value ? '' : ' none'}${(value || null) === c.value ? ' selected' : ''}`}
          style={c.value ? { '--swatch': c.value } : undefined}
          onClick={() => onPick(c.value)}
        />
      ))}
    </div>
  );
}
