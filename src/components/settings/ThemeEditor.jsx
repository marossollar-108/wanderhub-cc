import { useState } from 'react';
import ColorField from './ColorField.jsx';
import NumberField from './NumberField.jsx';
import { CHAT_DIFF_KEYS, COLOR_GROUPS, FONT_CHOICES } from './themeUtils.js';
import { chatDiffColors } from '../../terminal/themes.js';
import { patchTheme } from './stateActions.js';

const CURSOR_STYLES = [
  ['bar', 'Čiara'],
  ['block', 'Blok'],
  ['underline', 'Podčiarknutie'],
];

/** Editor vlastnej témy; zmeny sa zapisujú hneď do state.json. */
export default function ThemeEditor({ theme }) {
  const id = theme.id;
  const known = FONT_CHOICES.find((f) => f.family === theme.font.family);
  const [forceCustom, setForceCustom] = useState(false);
  const fontChoice = forceCustom || !known ? 'custom' : known.id;

  const set = (partial) => patchTheme(id, (t) => ({ ...t, ...partial }));
  const setFont = (partial) => patchTheme(id, (t) => ({ ...t, font: { ...t.font, ...partial } }));
  const setColor = (key, value) => patchTheme(id, (t) => ({ ...t, colors: { ...t.colors, [key]: value } }));
  // ukladá sa len zmenený kľúč; zvyšok ďalej dopočíta `chatDiffColors` podľa vzhľadu
  const setChatColor = (key, value) =>
    patchTheme(id, (t) => ({ ...t, chatDiff: { ...(t.chatDiff || {}), [key]: value } }));
  const diff = chatDiffColors(theme);

  const onFontSelect = (e) => {
    const v = e.target.value;
    if (v === 'custom') {
      setForceCustom(true);
      return;
    }
    setForceCustom(false);
    setFont({ family: FONT_CHOICES.find((f) => f.id === v).family });
  };

  return (
    <div className="st-editor">
      <h3 className="st-h3">Úprava témy</h3>

      <div className="st-grid2">
        <label className="st-field">
          <span className="st-field-label">Meno</span>
          <input className="st-input" value={theme.name} maxLength={40} onChange={(e) => set({ name: e.target.value })} />
        </label>
        <label className="st-field">
          <span className="st-field-label">Vzhľad</span>
          <select className="st-input" value={theme.appearance} onChange={(e) => set({ appearance: e.target.value })}>
            <option value="dark">Tmavá</option>
            <option value="light">Svetlá</option>
          </select>
        </label>
      </div>

      {COLOR_GROUPS.map((g) => (
        <div key={g.title} className="st-colorgroup">
          <h4 className="st-h4">{g.title}</h4>
          <div className="st-colorgrid">
            {g.keys.map(([key, label]) => (
              <ColorField key={key} colorKey={key} label={label} value={theme.colors[key]} onChange={(v) => setColor(key, v)} />
            ))}
          </div>
        </div>
      ))}

      <div className="st-colorgroup">
        <h4 className="st-h4">Farby diffu v chate</h4>
        <div className="st-colorgrid">
          {CHAT_DIFF_KEYS.map(([key, label]) => (
            <ColorField
              key={key}
              colorKey={key}
              label={label}
              value={diff[key]}
              onChange={(v) => setChatColor(key, v)}
            />
          ))}
        </div>
        <p className="st-hint">Používa ich chat pri karte Edit — zvýraznenie pridaných a odobraných riadkov.</p>
      </div>

      <h4 className="st-h4">Písmo</h4>
      <div className="st-grid2">
        <label className="st-field">
          <span className="st-field-label">Font</span>
          <select className="st-input" value={fontChoice} onChange={onFontSelect}>
            {FONT_CHOICES.map((f) => (
              <option key={f.id} value={f.id}>
                {f.label}
              </option>
            ))}
            <option value="custom">Vlastný…</option>
          </select>
        </label>
        {fontChoice === 'custom' && (
          <label className="st-field">
            <span className="st-field-label">Font family (CSS)</span>
            <input
              className="st-input mono"
              value={theme.font.family}
              spellCheck={false}
              onChange={(e) => setFont({ family: e.target.value })}
            />
          </label>
        )}
      </div>
      <p className="st-hint">Vstavaný je len JetBrains Mono. Ostatné fonty musia byť nainštalované v macOS, inak sa použije záložný.</p>
      <div className="st-grid4">
        <NumberField label="Veľkosť" unit="px" min={8} max={32} step={1} value={theme.font.size} onChange={(v) => setFont({ size: v })} />
        <NumberField label="Výška riadku" min={1} max={2.5} step={0.05} value={theme.font.lineHeight} onChange={(v) => setFont({ lineHeight: v })} />
        <NumberField label="Rozostup písmen" unit="px" min={-2} max={10} step={0.1} value={theme.font.letterSpacing} onChange={(v) => setFont({ letterSpacing: v })} />
        <NumberField label="Padding" unit="px" min={0} max={48} step={1} value={theme.padding} onChange={(v) => set({ padding: v })} />
      </div>

      <h4 className="st-h4">Kurzor</h4>
      <div className="st-grid2">
        <div className="st-field">
          <span className="st-field-label">Štýl</span>
          <div className="st-segmented">
            {CURSOR_STYLES.map(([v, label]) => (
              <button key={v} type="button" className={theme.cursorStyle === v ? 'active' : ''} onClick={() => set({ cursorStyle: v })}>
                {label}
              </button>
            ))}
          </div>
        </div>
        <label className="st-check">
          <input type="checkbox" checked={theme.cursorBlink} onChange={(e) => set({ cursorBlink: e.target.checked })} />
          Blikanie kurzora
        </label>
      </div>
    </div>
  );
}
