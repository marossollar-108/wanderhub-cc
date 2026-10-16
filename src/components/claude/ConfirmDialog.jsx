import { useEffect } from 'react';
import Modal from './Modal.jsx';

export default function ConfirmDialog({ title, message, confirmLabel = 'OK', danger = false, onConfirm, onCancel }) {
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        onConfirm();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onConfirm]);

  return (
    <Modal title={title} onClose={onCancel}>
      <p className="claude-modal-text">{message}</p>
      <div className="claude-modal-actions">
        <button className="claude-btn" onClick={onCancel}>
          Zrušiť
        </button>
        <button className={`claude-btn ${danger ? 'danger' : 'primary'}`} onClick={onConfirm} autoFocus>
          {confirmLabel}
        </button>
      </div>
    </Modal>
  );
}
