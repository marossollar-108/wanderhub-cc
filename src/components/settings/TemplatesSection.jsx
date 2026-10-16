import { useState } from 'react';
import { useAppState, updateState } from '../../store.js';
import Toggle from './Toggle.jsx';
import TemplateEditor from './TemplateEditor.jsx';
import ConfirmDialog from './ConfirmDialog.jsx';
import { setSetting } from './stateActions.js';
import { newId } from './themeUtils.js';

export default function TemplatesSection() {
  const templates = useAppState((s) => s.templates);
  const showBar = useAppState((s) => s.settings.showTemplateBar);
  const [selectedId, setSelectedId] = useState(null);
  const [dragId, setDragId] = useState(null);
  const [overId, setOverId] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const selected = templates.find((t) => t.id === selectedId) || null;

  const add = () => {
    const t = { id: newId('tpl'), name: 'Nová šablóna', content: '', mode: 'insert', color: '#3B82F6' };
    updateState((s) => ({ ...s, templates: [...s.templates, t] }));
    setSelectedId(t.id);
  };

  const remove = () => {
    const id = selectedId;
    updateState((s) => ({ ...s, templates: s.templates.filter((t) => t.id !== id) }));
    setSelectedId(null);
    setConfirmDelete(false);
  };

  const move = (fromId, toId) => {
    if (!fromId || fromId === toId) return;
    updateState((s) => {
      const list = [...s.templates];
      const from = list.findIndex((t) => t.id === fromId);
      const to = list.findIndex((t) => t.id === toId);
      if (from < 0 || to < 0) return s;
      const [item] = list.splice(from, 1);
      list.splice(to, 0, item);
      return { ...s, templates: list };
    });
  };

  return (
    <section className="st-section">
      <h2 className="st-h2">Šablóny</h2>
      <div className="st-card">
        <Toggle
          checked={showBar}
          onChange={(v) => setSetting('showTemplateBar', v)}
          label="Zobraziť lištu šablón"
          description="Čipy so šablónami nad terminálom v paneli Claude."
        />
      </div>

      <div className="st-templates">
        <div className="st-card st-template-list">
          <div className="st-list-head">
            <h3 className="st-h3">Zoznam</h3>
            <button className="st-btn small primary" onClick={add}>
              + Pridať
            </button>
          </div>
          {templates.length === 0 && <p className="st-hint">Zatiaľ žiadne šablóny. Pridaj prvú.</p>}
          <ul className="st-list">
            {templates.map((t) => (
              <li
                key={t.id}
                className={`st-list-row${t.id === selectedId ? ' active' : ''}${t.id === overId && dragId !== t.id ? ' over' : ''}`}
                draggable
                onDragStart={(e) => {
                  setDragId(t.id);
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData('text/plain', t.id);
                }}
                onDragOver={(e) => {
                  e.preventDefault();
                  setOverId(t.id);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  move(dragId, t.id);
                  setDragId(null);
                  setOverId(null);
                }}
                onDragEnd={() => {
                  setDragId(null);
                  setOverId(null);
                }}
                onClick={() => setSelectedId(t.id)}
              >
                <span className="st-grip" aria-hidden="true">⋮⋮</span>
                <span className="st-dot" style={{ background: t.color }} />
                <span className="st-list-name">{t.name || 'Bez názvu'}</span>
                <span className="st-badge">{t.mode === 'send' ? 'odoslať' : 'vložiť'}</span>
              </li>
            ))}
          </ul>
          {templates.length > 1 && <p className="st-hint">Poradie zmeníš ťahaním za ⋮⋮.</p>}
        </div>

        {selected ? (
          <TemplateEditor key={selected.id} template={selected} onDelete={() => setConfirmDelete(true)} />
        ) : (
          <div className="st-card st-note">Vyber šablónu zo zoznamu alebo pridaj novú.</div>
        )}
      </div>

      {confirmDelete && selected && (
        <ConfirmDialog
          title="Zmazať šablónu?"
          message={`Šablóna „${selected.name}“ sa natrvalo zmaže.`}
          confirmLabel="Zmazať"
          danger
          onConfirm={remove}
          onCancel={() => setConfirmDelete(false)}
        />
      )}
    </section>
  );
}
