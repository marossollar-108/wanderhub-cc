import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import ColorPicker from './ColorPicker.jsx';

/**
 * Kontextové menu na pevnej pozícii. Položky:
 * { label, onClick, danger } | { type: 'sep' } | { type: 'title', label } | { type: 'colors', value, onPick }
 * Voliteľne na položke: swatch (CSS farba vzorky), checked (zaškrtnutá voľba)
 */
export default function ContextMenu({ x, y, items, onClose }) {
  const ref = useRef(null);
  const [pos, setPos] = useState({ left: x, top: y });

  // Nesmie vyjsť z okna
  useLayoutEffect(() => {
    const r = ref.current.getBoundingClientRect();
    setPos({
      left: Math.max(4, Math.min(x, window.innerWidth - r.width - 4)),
      top: Math.max(4, Math.min(y, window.innerHeight - r.height - 4)),
    });
  }, [x, y]);

  useEffect(() => {
    const down = (e) => {
      if (!ref.current?.contains(e.target)) onClose();
    };
    const key = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('mousedown', down, true);
    window.addEventListener('keydown', key);
    window.addEventListener('blur', onClose);
    return () => {
      window.removeEventListener('mousedown', down, true);
      window.removeEventListener('keydown', key);
      window.removeEventListener('blur', onClose);
    };
  }, [onClose]);

  return (
    <div ref={ref} className="claude-menu" style={pos} onContextMenu={(e) => e.preventDefault()}>
      {items.map((it, i) => {
        if (it.type === 'sep') return <div key={i} className="claude-menu-sep" />;
        if (it.type === 'title') return <div key={i} className="claude-menu-title">{it.label}</div>;
        if (it.type === 'colors') {
          return (
            <div key={i} className="claude-menu-colors">
              <ColorPicker
                value={it.value}
                onPick={(c) => {
                  it.onPick(c);
                  onClose();
                }}
              />
            </div>
          );
        }
        return (
          <button
            key={i}
            className={`claude-menu-item${it.danger ? ' danger' : ''}${it.swatch || it.checked !== undefined ? ' with-mark' : ''}`}
            onClick={() => {
              onClose();
              it.onClick();
            }}
          >
            {it.checked !== undefined && <span className="claude-menu-check">{it.checked ? '✓' : ''}</span>}
            {it.swatch && <span className="claude-menu-swatch" style={{ '--swatch': it.swatch }} />}
            {it.label}
          </button>
        );
      })}
    </div>
  );
}
