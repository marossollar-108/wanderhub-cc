import { useEffect, useMemo, useRef, useState } from 'react';
import { foldersList } from '../../api.js';
import Modal from './Modal.jsx';
import ColorPicker from './ColorPicker.jsx';

/** Dialóg nového tabu: hľadanie priečinka, label, farba. `folder` '' = základný priečinok. */
export default function NewTabDialog({ baseDir, onCreate, onCancel }) {
  const [folders, setFolders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState('');
  const [label, setLabel] = useState('');
  const [labelTouched, setLabelTouched] = useState(false);
  const [color, setColor] = useState(null);
  const listRef = useRef(null);

  useEffect(() => {
    let alive = true;
    foldersList(baseDir)
      .then((list) => alive && setFolders(Array.isArray(list) ? list : []))
      .catch((e) => alive && setError(String(e)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [baseDir]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? folders.filter((f) => f.toLowerCase().includes(q)) : folders;
  }, [folders, query]);

  // Po zmene hľadania vyber prvý nájdený priečinok
  useEffect(() => {
    if (query.trim() && filtered.length > 0) pick(filtered[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  function pick(folder) {
    setSelected(folder);
    if (!labelTouched) setLabel(folder);
  }

  const move = (delta) => {
    const options = ['', ...filtered];
    const idx = Math.max(0, options.indexOf(selected));
    const next = options[Math.min(options.length - 1, Math.max(0, idx + delta))];
    pick(next);
    requestAnimationFrame(() => listRef.current?.querySelector('.selected')?.scrollIntoView({ block: 'nearest' }));
  };

  const submit = () => onCreate({ folder: selected, label: label.trim() || selected || 'Claude', color });

  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      move(1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      move(-1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      submit();
    }
  };

  return (
    <Modal title="Nová Claude session" onClose={onCancel} wide>
      <div className="claude-form" onKeyDown={onKeyDown}>
        <label className="claude-field">
          <span>Priečinok</span>
          <input
            autoFocus
            className="claude-input"
            placeholder="Hľadať priečinok…"
            value={query}
            spellCheck={false}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <div className="claude-folder-list" ref={listRef}>
          <button type="button" className={`claude-folder${selected === '' ? ' selected' : ''}`} onClick={() => pick('')}>
            <em>(základný priečinok)</em>
          </button>
          {loading && <div className="claude-folder-note">Načítavam…</div>}
          {error && <div className="claude-folder-note error">{error}</div>}
          {!loading && !error && filtered.length === 0 && <div className="claude-folder-note">Nič sa nenašlo.</div>}
          {filtered.map((f) => (
            <button
              type="button"
              key={f}
              className={`claude-folder${selected === f ? ' selected' : ''}`}
              onClick={() => pick(f)}
              onDoubleClick={submit}
            >
              {f}
            </button>
          ))}
        </div>
        <label className="claude-field">
          <span>Názov tabu</span>
          <input
            className="claude-input"
            value={label}
            placeholder="Claude"
            onChange={(e) => {
              setLabel(e.target.value);
              setLabelTouched(true);
            }}
          />
        </label>
        <div className="claude-field">
          <span>Farba</span>
          <ColorPicker value={color} onPick={setColor} />
        </div>
      </div>
      <div className="claude-modal-actions">
        <button className="claude-btn" onClick={onCancel}>
          Zrušiť
        </button>
        <button className="claude-btn primary" onClick={submit}>
          Spustiť
        </button>
      </div>
    </Modal>
  );
}
