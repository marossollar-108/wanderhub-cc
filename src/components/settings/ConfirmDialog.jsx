import Modal from './Modal.jsx';

export default function ConfirmDialog({ title, message, confirmLabel = 'Potvrdiť', danger = false, onConfirm, onCancel }) {
  return (
    <Modal
      title={title}
      onClose={onCancel}
      footer={
        <>
          <button className="st-btn" onClick={onCancel}>
            Zrušiť
          </button>
          <button className={`st-btn ${danger ? 'danger' : 'primary'}`} onClick={onConfirm} autoFocus>
            {confirmLabel}
          </button>
        </>
      }
    >
      <p className="st-modal-text">{message}</p>
    </Modal>
  );
}
