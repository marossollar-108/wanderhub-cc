import { useState } from 'react';
import Modal from './Modal.jsx';
import { parseImportedTheme } from './themeUtils.js';

export default function ThemeImportModal({ onImport, onClose }) {
  const [text, setText] = useState('');
  const [error, setError] = useState(null);

  const submit = () => {
    const res = parseImportedTheme(text);
    if (res.error) {
      setError(res.error);
      return;
    }
    onImport(res.theme);
  };

  return (
    <Modal
      title="Import témy"
      wide
      onClose={onClose}
      footer={
        <>
          {error && <span className="st-msg err">{error}</span>}
          <button className="st-btn" onClick={onClose}>
            Zrušiť
          </button>
          <button className="st-btn primary" onClick={submit} disabled={!text.trim()}>
            Importovať
          </button>
        </>
      }
    >
      <p className="st-hint">Vlož JSON témy (z exportu). Téma dostane nové id a pridá sa medzi vlastné.</p>
      <textarea
        className="st-textarea mono tall"
        value={text}
        spellCheck={false}
        placeholder='{ "name": "…", "appearance": "dark", "colors": { … } }'
        onChange={(e) => {
          setText(e.target.value);
          setError(null);
        }}
        autoFocus
      />
    </Modal>
  );
}
