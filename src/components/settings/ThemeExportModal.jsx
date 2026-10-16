import { useState } from 'react';
import Modal from './Modal.jsx';
import { exportThemeJson } from './themeUtils.js';

export default function ThemeExportModal({ theme, onClose }) {
  const [msg, setMsg] = useState(null);
  const json = exportThemeJson(theme);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(json);
      setMsg({ ok: true, text: 'Skopírované ✓' });
    } catch {
      setMsg({ ok: false, text: 'Kopírovanie zlyhalo, označ text a skopíruj ho ručne.' });
    }
  };

  return (
    <Modal
      title={`Export témy „${theme.name}“`}
      wide
      onClose={onClose}
      footer={
        <>
          {msg && <span className={`st-msg ${msg.ok ? 'ok' : 'err'}`}>{msg.text}</span>}
          <button className="st-btn" onClick={onClose}>
            Zavrieť
          </button>
          <button className="st-btn primary" onClick={copy}>
            Kopírovať
          </button>
        </>
      }
    >
      <textarea className="st-textarea mono tall" readOnly value={json} onFocus={(e) => e.target.select()} />
    </Modal>
  );
}
