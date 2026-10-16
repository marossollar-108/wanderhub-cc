import ColorSwatches from './ColorSwatches.jsx';
import { patchTemplate } from './stateActions.js';

const MODES = [
  ['insert', 'Vložiť', 'Vloží text do terminálu bez Enteru – môžeš ho ešte upraviť a odoslať sám.'],
  ['send', 'Odoslať', 'Vloží text a hneď stlačí Enter – claude ho dostane okamžite.'],
];

export default function TemplateEditor({ template, onDelete }) {
  const set = (partial) => patchTemplate(template.id, partial);
  const modeInfo = MODES.find(([v]) => v === template.mode);
  return (
    <div className="st-card st-template-editor">
      <label className="st-field">
        <span className="st-field-label">Názov</span>
        <input className="st-input" value={template.name} maxLength={40} onChange={(e) => set({ name: e.target.value })} />
      </label>
      <label className="st-field">
        <span className="st-field-label">Text šablóny</span>
        <textarea className="st-textarea mono" rows={8} value={template.content} spellCheck={false} onChange={(e) => set({ content: e.target.value })} />
      </label>
      <div className="st-field">
        <span className="st-field-label">Režim</span>
        <div className="st-segmented">
          {MODES.map(([v, label]) => (
            <button key={v} type="button" className={template.mode === v ? 'active' : ''} onClick={() => set({ mode: v })}>
              {label}
            </button>
          ))}
        </div>
        <span className="st-hint">{modeInfo?.[2]}</span>
      </div>
      <div className="st-field">
        <span className="st-field-label">Farba</span>
        <ColorSwatches value={template.color} onChange={(c) => set({ color: c })} />
      </div>
      <div className="st-toolbar">
        <button className="st-btn danger" onClick={onDelete}>
          Zmazať šablónu
        </button>
      </div>
    </div>
  );
}
