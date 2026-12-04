import { useState } from 'react';
import Modal from './Modal.jsx';
import { useAppState } from '../../store.js';
import { exportColorProfile, parseColorProfile } from './themeUtils.js';

/**
 * Prenos farebnej konfigurácie medzi klonmi appky: export/import jedného JSONu.
 * Obsahuje vlastné témy, predvolenú tému, priradenie k priečinkom a appTheme.
 */
export default function ColorProfileModal({ mode, onImport, onClose }) {
  const state = useAppState((s) => s);
  const [text, setText] = useState('');
  const [error, setError] = useState(null);
  const [msg, setMsg] = useState(null); // { ok, text }
  const json = mode === 'export' ? exportColorProfile(state) : '';

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(json);
      setMsg({ ok: true, text: 'Skopírované ✓' });
    } catch {
      setMsg({ ok: false, text: 'Kopírovanie zlyhalo, označ text a skopíruj ho ručne.' });
    }
  };

  const submit = () => {
    const res = parseColorProfile(text, state.terminalThemes);
    if (res.error) {
      setError(res.error);
      return;
    }
    onImport(res);
  };

  return (
    <Modal
      title={mode === 'export' ? 'Export profilu farieb' : 'Import profilu farieb'}
      wide
      onClose={onClose}
      footer={
        mode === 'export' ? (
          <>
            {msg && <span className={`st-msg ${msg.ok ? 'ok' : 'err'}`}>{msg.text}</span>}
            <button className="st-btn" onClick={onClose}>
              Zavrieť
            </button>
            <button className="st-btn primary" onClick={copy}>
              Kopírovať
            </button>
          </>
        ) : (
          <>
            {error && <span className="st-msg err">{error}</span>}
            <button className="st-btn" onClick={onClose}>
              Zrušiť
            </button>
            <button className="st-btn primary" onClick={submit} disabled={!text.trim()}>
              Importovať
            </button>
          </>
        )
      }
    >
      {mode === 'export' ? (
        <>
          <p className="st-hint">
            Vlastné témy terminálu, predvolená téma, priradenie k priečinkom a svetlá/tmavá téma
            appky. Skopíruj JSON do iného klonu — tam ho vlož cez Import profilu.
          </p>
          <textarea
            className="st-textarea mono tall"
            readOnly
            value={json}
            onFocus={(e) => e.target.select()}
          />
        </>
      ) : (
        <>
          <p className="st-hint">
            Vlož JSON z Export profilu z iného klonu. Existujúce témy ostanú; importované dostanú
            nové id, aby sa nič neprepísalo. Priradenie k priečinkom z profilu prepíše to, čo má
            cieľový klon pre tie isté priečinky.
          </p>
          <textarea
            className="st-textarea mono tall"
            value={text}
            spellCheck={false}
            placeholder='{ "kind": "wanderhub-color-profile", … }'
            onChange={(e) => {
              setText(e.target.value);
              setError(null);
            }}
            autoFocus
          />
        </>
      )}
    </Modal>
  );
}
