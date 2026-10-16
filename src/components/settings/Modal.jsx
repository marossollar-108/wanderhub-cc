import { useEffect } from 'react';
import { createPortal } from 'react-dom';

/** Vlastný modálny dialóg (žiadne window.confirm/alert). Esc a klik mimo zatvoria. */
export default function Modal({ title, onClose, footer, wide = false, children }) {
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return createPortal(
    <div className="st-modal-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`st-modal${wide ? ' wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <h3 className="st-modal-title">{title}</h3>
        <div className="st-modal-body">{children}</div>
        {footer && <div className="st-modal-footer">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}
