import { useCallback, useEffect, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { BUILTIN_THEMES, toXtermOptions } from '../terminal/themes.js';
import * as api from './api.js';

const KEYS = [
  ['Esc', '\x1b'],
  ['Tab', '\t'],
  ['↑', '\x1b[A'],
  ['↓', '\x1b[B'],
  ['←', '\x1b[D'],
  ['→', '\x1b[C'],
  ['Ctrl-C', '\x03'],
  ['⏎', '\r'],
  ['⇧⏎', '\x1b\r'],
];

const bracketed = (text) => `\x1b[200~${text}\x1b[201~`;

function themeFor(data, tab) {
  const all = [...BUILTIN_THEMES, ...((data && data.customThemes) || [])];
  return (
    all.find((t) => t.id === tab.themeId) ||
    all.find((t) => t.id === (data && data.defaultThemeId)) ||
    BUILTIN_THEMES.find((t) => t.id === 'wh-dark') ||
    BUILTIN_THEMES[0]
  );
}

/**
 * Terminál jedného tabu. Veľkosť PTY drží desktop; „Prispôsobiť mobilu“ ju prevezme
 * (takeSize) a Claude sa prekreslí na šírku telefónu. Bez prevzatia sa terminál zobrazí
 * v pôvodnej šírke a posúva sa vodorovne.
 */
export default function TerminalScreen({ data, tab, onBack }) {
  const termRef = useRef(null);
  const fitRef = useRef(null);
  const wsRef = useRef(null);
  const sizeRef = useRef(null);
  const takenRef = useRef(false);
  const containerRef = useRef(null);

  const [status, setStatus] = useState('connecting'); // connecting | live | closed | exited
  const [exitCode, setExitCode] = useState(null);
  const [taken, setTaken] = useState(false);
  const [templates, setTemplates] = useState([]);
  const [tplOpen, setTplOpen] = useState(false);
  const [text, setText] = useState('');
  const [error, setError] = useState(null);
  const fileRef = useRef(null); // skrytý výber fotky
  const [uploading, setUploading] = useState(false);
  const [photoError, setPhotoError] = useState(null);

  const send = useCallback((obj) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(JSON.stringify(obj));
      } catch {
        // socket sa práve zatvoril
      }
    }
  }, []);

  const sendInput = useCallback((data) => send({ type: 'input', data }), [send]);

  const applySize = useCallback((size) => {
    const term = termRef.current;
    if (!term || !size || takenRef.current) return;
    // pôvodná šírka desktopu; menšie písmo nič — šírka sa posúva vodorovne
    try {
      term.resize(Math.max(2, size.cols), Math.max(2, size.rows));
    } catch {
      // terminál ešte nie je otvorený
    }
  }, []);

  // vytvorenie terminálu + WebSocket s opätovným pripájaním (1 s → 2 s → 5 s → 10 s)
  useEffect(() => {
    const theme = themeFor(data, tab);
    const term = new Terminal({
      ...toXtermOptions(theme, 0),
      allowProposedApi: true,
      scrollback: 5000,
      convertEol: false,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.loadAddon(new Unicode11Addon());
    term.unicode.activeVersion = '11';
    if (containerRef.current) {
      containerRef.current.style.background = theme.colors.background;
      term.open(containerRef.current);
    }
    termRef.current = term;
    fitRef.current = fit;

    term.onData((d) => sendInput(d));

    let closedByUs = false;
    let retryStep = 0;
    const RETRY = [1000, 2000, 5000, 10000];
    let timer = null;

    const connect = () => {
      const ws = new WebSocket(api.wsUrl(`/api/tabs/${encodeURIComponent(tab.id)}/term`));
      ws.binaryType = 'arraybuffer';
      wsRef.current = ws;
      ws.onopen = () => {
        retryStep = 0;
        setStatus('live');
        setError(null);
      };
      ws.onmessage = (ev) => {
        if (typeof ev.data === 'string') {
          let msg = null;
          try {
            msg = JSON.parse(ev.data);
          } catch {
            return;
          }
          if (msg.type === 'size') {
            sizeRef.current = msg;
            applySize(msg);
          } else if (msg.type === 'exit') {
            setExitCode(msg.code);
            setStatus('exited');
          } else if (msg.type === 'device-revoked') {
            // Mac zariadenie odobral → späť na spárovanie
            location.reload();
          }
          return;
        }
        term.write(new Uint8Array(ev.data));
      };
      ws.onclose = () => {
        if (closedByUs) return;
        setStatus((s) => (s === 'exited' ? s : 'closed'));
        const delay = RETRY[Math.min(retryStep, RETRY.length - 1)];
        retryStep += 1;
        timer = setTimeout(connect, delay);
      };
      ws.onerror = () => {
        // detaily nie sú dostupné (prehliadač ich skrýva); onclose sa postará o retry
      };
    };
    connect();

    const onResize = () => {
      if (!takenRef.current) return;
      try {
        fit.fit();
        send({ type: 'resize', cols: term.cols, rows: term.rows });
      } catch {
        // klávesnica sa práve skrýva
      }
    };
    window.addEventListener('resize', onResize);
    window.visualViewport?.addEventListener('resize', onResize);

    return () => {
      closedByUs = true;
      clearTimeout(timer);
      window.removeEventListener('resize', onResize);
      window.visualViewport?.removeEventListener('resize', onResize);
      try {
        wsRef.current?.close();
      } catch {
        // už zavreté
      }
      term.dispose();
      termRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab.id]);

  // šablóny promptov (chipy nad klávesnicou)
  useEffect(() => {
    api
      .getTemplates()
      .then((r) => setTemplates(Array.isArray(r.templates) ? r.templates : []))
      .catch(() => {});
  }, []);

  const toggleSize = () => {
    const term = termRef.current;
    if (!term) return;
    if (!takenRef.current) {
      takenRef.current = true;
      setTaken(true);
      send({ type: 'takeSize' });
      requestAnimationFrame(() => {
        try {
          fitRef.current?.fit();
          send({ type: 'resize', cols: term.cols, rows: term.rows });
        } catch {
          // bez rozmerov
        }
      });
    } else {
      takenRef.current = false;
      setTaken(false);
      send({ type: 'releaseSize' });
      applySize(sizeRef.current);
    }
  };

  const runTemplate = (tpl) => {
    sendInput(bracketed(tpl.content || ''));
    if (tpl.mode === 'send') {
      setTimeout(() => sendInput('\r'), 80);
    }
  };

  const sendText = () => {
    if (!text.trim()) return;
    sendInput(bracketed(text));
    setTimeout(() => sendInput('\r'), 60);
    setText('');
  };

  // fotka z telefónu: appka ju uloží do <profil>/paste/ a do poľa vloží cestu k súboru
  const pickPhoto = () => fileRef.current?.click();
  const onPhoto = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // ten istý súbor sa dá vybrať znova
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) {
      setPhotoError('Súbor je príliš veľký (max 20 MB).');
      return;
    }
    setPhotoError(null);
    setUploading(true);
    try {
      const dataUrl = await new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result || ''));
        r.onerror = () => reject(new Error('Súbor sa nepodarilo prečítať.'));
        r.readAsDataURL(file);
      });
      const res = await api.uploadFile(file.type || 'image/jpeg', dataUrl, file.name);
      if (res?.path) setText((draft) => (draft.trim() ? `${draft} ${res.path}` : res.path));
    } catch (err) {
      setPhotoError(err && err.message ? String(err.message) : 'Fotku sa nepodarilo nahrať.');
    } finally {
      setUploading(false);
    }
  };

  const restart = async () => {
    setError(null);
    setStatus('connecting');
    try {
      await api.startTab(tab.id);
    } catch (e) {
      setError(String(e));
    }
    // socket sa sám pripojí, keď server nájde nový PTY
  };

  return (
    <div className="rm-term-screen">
      <input ref={fileRef} className="rm-file" type="file" accept="image/*" onChange={onPhoto} />
      <header className="rm-term-head">
        <button type="button" className="rm-icon-btn" onClick={() => onBack()} aria-label="Späť">
          ‹
        </button>
        <span className="rm-term-title">{tab.label}</span>
        <span
          className={`rm-act ${
            status === 'exited' || status === 'closed' || !tab.running ? 'stopped' : tab.activity || 'idle'
          }`}
          aria-hidden="true"
        />
        <button
          type="button"
          className={`rm-pill${taken ? ' on' : ''}`}
          onClick={toggleSize}
          aria-pressed={taken}
        >
          {taken ? 'Celá šírka' : 'Prispôsobiť mobilu'}
        </button>
      </header>

      <div className="rm-term-scroll">
        <div ref={containerRef} className={`rm-term${taken ? ' taken' : ''}`} />
      </div>

      {status !== 'live' && (
        <div className="rm-term-note">
          {status === 'connecting' && 'Pripájam…'}
          {status === 'closed' && 'Spojenie prerušené — skúšam znova…'}
          {status === 'exited' && (
            <>
              <span>Session skončila{exitCode != null ? ` (kód ${exitCode})` : ''}.</span>
              <button type="button" className="rm-btn primary small" onClick={restart}>
                Spustiť znova
              </button>
            </>
          )}
          {error && <span className="rm-error">{error}</span>}
        </div>
      )}

      {photoError && (
        <div className="rm-term-note">
          <span className="rm-error">{photoError}</span>
        </div>
      )}

      {tplOpen && (
        <div className="rm-tpl-bar">
          {templates.length === 0 && <span className="rm-muted small">Žiadne šablóny.</span>}
          {templates.map((tpl) => (
            <button
              key={tpl.id}
              type="button"
              className="rm-chip"
              style={tpl.color ? { '--chip': tpl.color } : undefined}
              onClick={() => runTemplate(tpl)}
            >
              {tpl.name}
            </button>
          ))}
        </div>
      )}

      <div className="rm-keys">
        {KEYS.map(([label, data]) => (
          <button
            key={label}
            type="button"
            className="rm-key"
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => sendInput(data)}
          >
            {label}
          </button>
        ))}
        <button
          type="button"
          className="rm-key"
          onPointerDown={(e) => e.preventDefault()}
          onClick={pickPhoto}
          disabled={uploading}
          title="Poslať fotku do session"
        >
          {uploading ? '…' : '📷'}
        </button>
        <button
          type="button"
          className={`rm-key tpl${tplOpen ? ' on' : ''}`}
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => setTplOpen((v) => !v)}
        >
          Šablóny
        </button>
      </div>

      <div className="rm-send">
        <textarea
          rows={1}
          className="rm-textarea"
          value={text}
          placeholder="Napíš a odošli do session…"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              sendText();
            }
          }}
        />
        <button type="button" className="rm-btn primary" onClick={sendText} disabled={!text.trim()}>
          Odoslať
        </button>
      </div>
    </div>
  );
}
