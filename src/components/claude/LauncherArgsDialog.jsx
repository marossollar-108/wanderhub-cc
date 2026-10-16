import { useState } from 'react';
import Modal from './Modal.jsx';

/** Úprava argumentov spúšťača tabu. Prejaví sa až po „Spustiť znova“. */
export default function LauncherArgsDialog({ label, value, onSave, onCancel }) {
  const [text, setText] = useState(value);
  const submit = () => onSave(text.trim());

  return (
    <Modal title={`Argumenty: ${label}`} onClose={onCancel}>
      <div className="claude-form">
        <label className="claude-field">
          <span>Argumenty spúšťača</span>
          <input
            autoFocus
            className="claude-input"
            value={text}
            spellCheck={false}
            placeholder="napr. teatro-cinema"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                submit();
              }
            }}
          />
        </label>
        <p className="claude-folder-note">Zmena sa prejaví po „Spustiť znova“, bežiaca session ostáva, ako je.</p>
      </div>
      <div className="claude-modal-actions">
        <button className="claude-btn" onClick={onCancel}>
          Zrušiť
        </button>
        <button className="claude-btn primary" onClick={submit}>
          Uložiť
        </button>
      </div>
    </Modal>
  );
}
