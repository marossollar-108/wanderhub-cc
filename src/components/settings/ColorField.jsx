import { useEffect, useState } from 'react';
import { isValidHex, withHash } from './themeUtils.js';

/** Farba: color picker + hex pole. `colorKey` určuje, či je povolená aj alfa (selectionBackground). */
export default function ColorField({ label, colorKey, value, onChange }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);

  const allowAlpha = colorKey === 'selectionBackground';

  const onText = (e) => {
    const text = e.target.value;
    setDraft(text);
    const hex = withHash(text);
    if (isValidHex(colorKey, hex)) onChange(hex);
  };

  const onPicker = (e) => {
    const rgb = e.target.value;
    // alfa kanál (ak je) ostáva
    onChange(allowAlpha && value.length === 9 ? rgb + value.slice(7) : rgb);
  };

  const invalid = !isValidHex(colorKey, withHash(draft));

  return (
    <div className="st-colorfield">
      <input type="color" value={value.slice(0, 7).toLowerCase()} onChange={onPicker} aria-label={label} />
      <div className="st-colorfield-main">
        <span className="st-colorfield-label">{label}</span>
        <input
          className={`st-input mono${invalid ? ' invalid' : ''}`}
          value={draft}
          maxLength={allowAlpha ? 9 : 7}
          spellCheck={false}
          onChange={onText}
          onBlur={() => setDraft(value)}
        />
      </div>
    </div>
  );
}
