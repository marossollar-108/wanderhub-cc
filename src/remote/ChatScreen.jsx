import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import * as api from './api.js';
import Markdown from '../components/claude/Markdown.jsx';
import {
  initialChat,
  reduceEvent,
  loadHistory,
  addUserMessage,
  addNotice,
  visibleBlocks,
  toolSummary,
} from '../components/claude/chatModel.js';

/**
 * Chatová obrazovka telefónu — to isté, čo chat na desktope: história z prepisu
 * (`/api/tabs/:id/chat/history`) a živé stream-json udalosti cez `WS /api/chats/:id`.
 * Pripojiť sa dá len k bežiacemu chatu; spustenie z telefónu zatiaľ nie je.
 */
export default function ChatScreen({ tab, onBack }) {
  const [chat, setChat] = useState(initialChat);
  const [chatId, setChatId] = useState(tab.chatId || null);
  const [retry, setRetry] = useState(0);
  const [status, setStatus] = useState(tab.chatId ? 'connecting' : 'stopped'); // connecting | live | closed | stopped
  const [error, setError] = useState(null);
  const [text, setText] = useState('');
  const [attachOpen, setAttachOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [attachErr, setAttachErr] = useState(null);
  const camRef = useRef(null); // foťák
  const fileRef = useRef(null); // výber súboru
  const wsRef = useRef(null);
  const listRef = useRef(null);
  const stickRef = useRef(true);
  const pendingRef = useRef([]);
  const rafRef = useRef(0);
  const historyRef = useRef(false); // história už aplikovaná
  const bufferedRef = useRef([]); // udalosti, ktoré prišli skôr než história
  const retryCountRef = useRef(0); // koľko raz za sebou sa socket zavrel

  // udalosti chodia po desiatkach za sekundu → spracuj ich raz za snímku
  const queue = useCallback((ev) => {
    pendingRef.current.push(ev);
    if (rafRef.current) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0;
      const batch = pendingRef.current;
      pendingRef.current = [];
      setChat((s) => batch.reduce((st, e) => reduceEvent(st, e), s));
    });
  }, []);

  // pri odmountovaní zruš naplánovanú snímku
  useEffect(() => () => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
  }, []);

  // Chat sa po reštarte appky mení (nový chatId); otvorená obrazovka ho musí dohnať.
  useEffect(() => {
    setChatId(tab.chatId || null);
  }, [tab.chatId]);

  // nový chat = nová séria pokusov
  useEffect(() => {
    retryCountRef.current = 0;
  }, [chatId]);

  const refreshChat = useCallback(async () => {
    try {
      const d = await api.getTabs();
      const t = (Array.isArray(d?.tabs) ? d.tabs : []).find((x) => x.id === tab.id);
      const id = t?.chatId || null;
      setChatId(id);
      return id;
    } catch {
      // offline — skúsi sa po ďalšom zatvorení socketu
      return null;
    }
  }, [tab.id]);

  // Chat sa na Macu spúšťa až po otvorení tabu — chvíľu to trvá. Kým nemáme
  // chatId, skúšaj to (po `startTab` aj po reštarte appky).
  useEffect(() => {
    if (chatId) return undefined;
    let alive = true;
    let tries = 0;
    let timer = null;
    const tick = async () => {
      if (!alive) return;
      const id = await refreshChat();
      if (!alive || id) return;
      tries += 1;
      // prvé pokusy rýchlo (chat sa práve spúšťa), potom pomaly — obrazovka
      // sa tak zotaví, aj keď chat na Macu spustia až neskôr
      timer = setTimeout(tick, tries < 10 ? 1500 : 5000);
    };
    tick();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [chatId, retry, refreshChat]);

  // história — aj keď chat práve nebeží (z prepisu session). Udalosti, ktoré prišli
  // počas načítavania, sa buffrujú a aplikujú až za históriou, inak by sa história zahodila.
  useEffect(() => {
    let alive = true;
    api
      .getChatHistory(tab.id)
      .then((r) => {
        if (!alive) return;
        const events = Array.isArray(r?.events) ? r.events : [];
        const buffered = bufferedRef.current;
        bufferedRef.current = [];
        setChat((s) => buffered.reduce((st, e) => reduceEvent(st, e), events.length ? loadHistory(s, events) : s));
        historyRef.current = true;
      })
      .catch(() => {
        if (!alive) return;
        const buffered = bufferedRef.current;
        bufferedRef.current = [];
        if (buffered.length) setChat((s) => buffered.reduce((st, e) => reduceEvent(st, e), s));
        historyRef.current = true;
      });
    return () => {
      alive = false;
    };
  }, [tab.id]);

  // živé udalosti z bežiaceho chatu; po reštarte appky sa chatId zmení → dožeň ho
  useEffect(() => {
    if (!chatId) {
      setStatus('stopped');
      return undefined;
    }
    let alive = true;
    let retryTimer = null;
    setStatus((s) => (s === 'live' ? s : 'connecting'));
    const ws = new WebSocket(api.wsUrl(api.chatWsPath(chatId)));
    wsRef.current = ws;
    ws.onopen = () => {
      if (alive) {
        retryCountRef.current = 0;
        setStatus('live');
        setError(null);
      }
    };
    ws.onmessage = (e) => {
      if (!alive) return;
      try {
        const ev = JSON.parse(e.data);
        if (ev && ev.type === 'error') setError(String(ev.text || 'Chyba'));
        else if (!historyRef.current) bufferedRef.current.push(ev);
        else queue(ev);
      } catch {
        // rámec, ktorý nie je JSON — ignoruj
      }
    };
    ws.onclose = () => {
      if (!alive) return;
      // offline: neopakuj donekonečna — po piatich pokusoch to vzdaj
      if (retryCountRef.current >= 5) {
        setStatus('stopped');
        return;
      }
      const delay = Math.min(1800 * 2 ** retryCountRef.current, 15000);
      retryCountRef.current += 1;
      setStatus('closed');
      retryTimer = setTimeout(async () => {
        if (!alive) return;
        await refreshChat();
        if (alive) setRetry((n) => n + 1);
      }, delay);
    };
    ws.onerror = () => {
      if (alive) setError('Spojenie sa prerušilo.');
    };
    return () => {
      alive = false;
      if (retryTimer) clearTimeout(retryTimer);
      wsRef.current = null;
      try {
        ws.close();
      } catch {
        // už zavreté
      }
    };
  }, [chatId, retry, queue, refreshChat]);

  // rolovanie: nové správy ťahajú dole, len keď je používateľ dole
  const onScroll = () => {
    const el = listRef.current;
    if (el) stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };
  useLayoutEffect(() => {
    const el = listRef.current;
    if (el && stickRef.current) el.scrollTop = el.scrollHeight;
  }, [chat.items]);

  const canSend = status === 'live';
  const send = () => {
    const raw = text.trim();
    if (!raw || !canSend || !wsRef.current) return;
    try {
      wsRef.current.send(JSON.stringify({ type: 'user', text: raw }));
    } catch {
      setError('Spojenie sa prerušilo.');
      return;
    }
    setChat((s) => addUserMessage(s, raw));
    stickRef.current = true;
    setText('');
  };
  // príloha z mobilu: appka ju uloží do <profil>/paste/ a cestu vloží do správy
  const onPick = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) {
      setAttachErr('Súbor je príliš veľký (max 20 MB).');
      return;
    }
    setAttachErr(null);
    setUploading(true);
    try {
      const dataUrl = await new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result || ''));
        r.onerror = () => reject(new Error('Súbor sa nepodarilo prečítať.'));
        r.readAsDataURL(file);
      });
      const res = await api.uploadFile(file.type || 'application/octet-stream', dataUrl, file.name);
      if (res?.path) setText((draft) => (draft.trim() ? `${draft} ${res.path}` : res.path));
    } catch (err) {
      setAttachErr(err && err.message ? String(err.message) : 'Súbor sa nepodarilo nahrať.');
    } finally {
      setUploading(false);
      setAttachOpen(false);
    }
  };

  const interrupt = () => {
    try {
      wsRef.current?.send(JSON.stringify({ type: 'interrupt' }));
    } catch {
      // socket sa práve zavrel
    }
    setChat((s) => addNotice(s, 'Prerušené'));
  };

  return (
    <div className="rm-chat">
      <header className="rm-term-head">
        <button type="button" className="rm-icon-btn" onClick={() => onBack()} aria-label="Späť">
          ‹
        </button>
        <span className="rm-term-title">{tab.label}</span>
        <span className={`rm-act ${status === 'live' ? (chat.busy ? 'working' : 'idle') : 'stopped'}`} aria-hidden="true" />
        <span className="rm-chat-kind">chat</span>
      </header>

      {status !== 'live' && (
        <div className="rm-term-note">
          {status === 'connecting' && 'Pripájam…'}
          {status === 'stopped' && 'Chat nebeží — otvor ho na Macu v tomto tabe.'}
          {status === 'closed' && 'Chat skončil alebo sa odpojil.'}
          {error && <span className="rm-error">{error}</span>}
        </div>
      )}

      <div className="rm-chat-list" ref={listRef} onScroll={onScroll}>
        {chat.items.length === 0 && status === 'live' && (
          <div className="rm-chat-empty">Napíš Claudovi správu…</div>
        )}
        {chat.items.map((it) => (
          <ChatItem key={it.key} item={it} />
        ))}
        {chat.busy && !chat.liveKey && (
          <div className="rm-chat-typing">
            <span />
            <span />
            <span />
          </div>
        )}
      </div>

      {attachOpen && (
        <div className="rm-chat-attach">
          <button type="button" className="rm-chat-attach-btn" onClick={() => camRef.current?.click()}>
            📷 Odfotiť
          </button>
          <button type="button" className="rm-chat-attach-btn" onClick={() => fileRef.current?.click()}>
            📎 Vybrať súbor
          </button>
        </div>
      )}
      {attachErr && <div className="rm-chat-attach-err">{attachErr}</div>}

      <div className="rm-chat-input">
        <input ref={camRef} className="rm-file" type="file" accept="image/*" capture="environment" onChange={onPick} />
        <input ref={fileRef} className="rm-file" type="file" onChange={onPick} />
        <button
          type="button"
          className="rm-chat-plus"
          onClick={() => setAttachOpen((v) => !v)}
          disabled={!canSend || uploading}
          title="Pridať fotku alebo súbor"
        >
          {uploading ? '…' : '+'}
        </button>
        <textarea
          rows={1}
          className="rm-chat-textarea"
          value={text}
          placeholder={canSend ? 'Napíš správu…' : 'Chat nebeží'}
          disabled={!canSend}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              send();
            }
          }}
        />
        {chat.busy ? (
          <button type="button" className="rm-btn primary stop" onClick={interrupt} title="Prerušiť">
            ■
          </button>
        ) : (
          <button type="button" className="rm-btn primary" onClick={send} disabled={!canSend || !text.trim()}>
            ↑
          </button>
        )}
      </div>
    </div>
  );
}

// --- položky ---

/** Odkaz z odpovede otvorí prehliadač, nie appku. */
const openLink = (href) => {
  try {
    window.open(href, '_blank', 'noopener');
  } catch {
    // prehliadač to zablokoval
  }
};

function ChatItem({ item }) {
  if (item.kind === 'user') {    return (
      <div className="rm-chat-msg user">
        <div className="rm-chat-bubble">{item.text}</div>
      </div>
    );
  }
  if (item.kind === 'notice') {
    return <div className={`rm-chat-notice ${item.tone || ''}`}>{item.text}</div>;
  }
  if (item.kind === 'result') {
    const secs = item.durationMs != null ? ` · ${Math.round(item.durationMs / 100) / 10} s` : '';
    return (
      <div className={`rm-chat-result${item.isError ? ' error' : ''}`}>
        {item.isError ? `✕ ${item.text || 'Chyba'}` : '✓ Hotovo'}
        {secs}
      </div>
    );
  }
  const blocks = visibleBlocks(item);
  if (!blocks.length) return null;
  return (
    <div className="rm-chat-msg assistant">
      {blocks.map((b, i) => {
        if (b.type === 'text') {
          return b.text.trim() ? (
            <Markdown key={i} text={b.text} onLink={openLink} CodeBlock={CodeBlock} />
          ) : null;
        }
        if (b.type === 'thinking') {
          return b.text.trim() ? (
            <details key={i} className="rm-chat-thinking">
              <summary>Premýšľanie{b.live ? '…' : ''}</summary>
              <div>{b.text}</div>
            </details>
          ) : null;
        }
        return <ToolRow key={b.id || i} block={b} />;
      })}
    </div>
  );
}

function ToolRow({ block }) {
  const { name, input = {}, result, live } = block;
  const out = result?.text || '';
  const clipped = out.length > 4000 ? `${out.slice(0, 4000)}\n…` : out;
  return (
    <details className={`rm-chat-tool${result?.isError ? ' error' : ''}`}>
      <summary>
        <span className="rm-chat-tool-name">{name}</span>
        <span className="rm-chat-tool-sum">{toolSummary(name, input)}</span>
        {!result && live && <span className="rm-muted small">…</span>}
        {result?.isError && <span className="rm-chat-tool-err">✕</span>}
      </summary>
      {name === 'Bash' && input.command && <pre className="rm-chat-pre">$ {input.command}</pre>}
      {name === 'Read' && input.file_path && <pre className="rm-chat-pre">{input.file_path}</pre>}
      {clipped && <pre className="rm-chat-pre">{clipped}</pre>}
    </details>
  );
}

function CodeBlock({ text }) {
  return (
    <pre className="rm-chat-code">
      <code>{text}</code>
    </pre>
  );
}
