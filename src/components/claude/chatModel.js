// Chatový režim: zo stream-json udalostí `claude -p` skladá zoznam položiek na vykreslenie.
// Čisté funkcie (bez Reactu), stav je immutable. Tvar udalostí: `system/init`, `stream_event`
// (čiastkové bloky pri --include-partial-messages), `assistant` a `user` (hotové správy;
// jedna API správa chodí rozdelená na viac udalostí s tým istým `message.id`), `result`.
// Navyše od Rustu: `stderr` a `raw` (riadok, ktorý nebol JSON).

/** Položky: user | assistant | notice | result. */
export function initialChat() {
  return { items: [], busy: false, meta: {}, seq: 0 };
}

const nextKey = (s) => `c${s.seq + 1}`;

/** Vyhodí systémové vsuvky, ktoré Claude Code vkladá do textu používateľa. */
export function cleanUserText(text) {
  return String(text || '')
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '')
    .trim();
}

/** Text používateľa je výstup lomkového príkazu (`<command-name>`, `<local-command-stdout>`). */
function commandText(text) {
  const name = text.match(/<command-name>([\s\S]*?)<\/command-name>/);
  if (name) {
    const args = text.match(/<command-args>([\s\S]*?)<\/command-args>/);
    return `${name[1].trim()}${args && args[1].trim() ? ` ${args[1].trim()}` : ''}`;
  }
  const out = text.match(/<local-command-std(?:out|err)>([\s\S]*?)<\/local-command-std(?:out|err)>/);
  if (out) return out[1].trim();
  return null;
}

/** Obsah výsledku nástroja (string alebo pole blokov) → text. */
export function toolResultText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((c) => (c?.type === 'text' ? c.text : c?.type === 'image' ? '[obrázok]' : ''))
    .filter(Boolean)
    .join('\n');
}

/** Normalizuje blok obsahu asistenta. Neznáme bloky vráti null. */
function normBlock(b) {
  if (!b) return null;
  if (b.type === 'text') return { type: 'text', text: b.text || '' };
  if (b.type === 'thinking') return { type: 'thinking', text: b.thinking || '' };
  if (b.type === 'tool_use') return { type: 'tool', id: b.id, name: b.name, input: b.input || {}, result: null };
  return null;
}

function updateItem(s, key, fn) {
  return { ...s, items: s.items.map((it) => (it.key === key ? fn(it) : it)) };
}

/** Nájde alebo založí položku asistenta pre `message.id`. */
function ensureAssistant(s, msgId) {
  const found = s.items.find((it) => it.kind === 'assistant' && it.msgId === msgId);
  if (found) return [s, found.key];
  const key = nextKey(s);
  const item = { kind: 'assistant', key, msgId, blocks: [], partial: {} };
  return [{ ...s, seq: s.seq + 1, items: [...s.items, item] }, key];
}

/** Hotové bloky správy asistenta (bez duplikátov nástrojov podľa id). */
function addFinalBlocks(s, msg) {
  const blocks = (Array.isArray(msg.content) ? msg.content : []).map(normBlock).filter(Boolean);
  const [s1, key] = ensureAssistant(s, msg.id || `nomsg-${s.seq + 1}`);
  return updateItem(s1, key, (it) => {
    const next = [...it.blocks];
    for (const b of blocks) {
      if (b.type === 'tool' && next.some((x) => x.type === 'tool' && x.id === b.id)) continue;
      next.push(b);
    }
    return { ...it, blocks: next, model: msg.model || it.model };
  });
}

/** Farby, ktoré Claude Code ponúka v `/color` (default = zrušenie farby). */
export const SESSION_COLORS = Object.freeze(['red', 'blue', 'green', 'yellow', 'purple', 'orange', 'pink', 'cyan']);

/**
 * Farba session z výstupu `/color`. Claude Code ju drží len v pamäti (a v cloud session),
 * preto ju čítame z textu príkazu — v prepise je „Session color set to: red“ /
 * „Session color reset to default“.
 */
function applyColorText(s, text) {
  const raw = String(text || '');
  const m = raw.match(/Session color set to:\s*([a-zA-Z]+)/);
  if (m && SESSION_COLORS.includes(m[1].toLowerCase())) {
    return { ...s, meta: { ...s.meta, sessionColor: m[1].toLowerCase() } };
  }
  if (/Session color reset to default/i.test(raw)) {
    return { ...s, meta: { ...s.meta, sessionColor: null } };
  }
  return s;
}

/** Výsledky nástrojov a text z udalosti `user`. */
function addUser(s, msg, fromHistory) {
  const content = msg?.content;
  let state = s;
  const texts = [];
  const parts = typeof content === 'string' ? [{ type: 'text', text: content }] : Array.isArray(content) ? content : [];
  for (const c of parts) {
    if (c?.type === 'tool_result') {
      const result = { text: toolResultText(c.content), isError: Boolean(c.is_error) };
      // výsledok patrí k poslednému nástroju s tým id
      const owner = [...state.items]
        .reverse()
        .find((it) => it.kind === 'assistant' && it.blocks.some((b) => b.type === 'tool' && b.id === c.tool_use_id));
      if (owner) {
        state = updateItem(state, owner.key, (it) => ({
          ...it,
          blocks: it.blocks.map((b) => (b.type === 'tool' && b.id === c.tool_use_id ? { ...b, result } : b)),
        }));
      }
    } else if (c?.type === 'text') {
      texts.push(c.text);
    } else if (c?.type === 'image') {
      texts.push('[obrázok]');
    }
  }
  // farba session z `/color` (aj z histórie, keď sa tab obnoví)
  if (texts.length) state = applyColorText(state, texts.join('\n'));
  // naživo píše používateľ cez addUserMessage; tu sa text pridá len z histórie
  if (fromHistory && texts.length) {
    const raw = texts.join('\n');
    const cmd = commandText(raw);
    const text = cmd ?? cleanUserText(raw);
    if (text) {
      const key = nextKey(state);
      const item = cmd != null ? { kind: 'notice', key, tone: 'info', text } : { kind: 'user', key, text };
      state = { ...state, seq: state.seq + 1, items: [...state.items, item] };
    }
  }
  return state;
}

function addNotice(s, text, tone = 'info') {
  const last = s.items[s.items.length - 1];
  // stderr chodí po riadkoch → zlúčiť do jednej hlášky
  if (last && last.kind === 'notice' && last.tone === tone && tone === 'error' && last.stream) {
    return updateItem(s, last.key, (it) => ({ ...it, text: `${it.text}\n${text}` }));
  }
  const key = nextKey(s);
  return { ...s, seq: s.seq + 1, items: [...s.items, { kind: 'notice', key, tone, text, stream: tone === 'error' }] };
}

/** Čiastkové udalosti API (`stream_event`). */
function addStream(s, ev) {
  const e = ev.event || {};
  if (e.type === 'message_start') {
    const [s1, key] = ensureAssistant(s, e.message?.id || `nomsg-${s.seq + 1}`);
    return { ...updateItem(s1, key, (it) => ({ ...it, partial: {} })), liveKey: key };
  }
  const key = s.liveKey;
  if (!key) return s;
  if (e.type === 'content_block_start') {
    const b = normBlock(e.content_block);
    if (!b) return s;
    return updateItem(s, key, (it) => ({ ...it, partial: { ...it.partial, [e.index]: { ...b, json: '' } } }));
  }
  if (e.type === 'content_block_delta') {
    return updateItem(s, key, (it) => {
      const cur = it.partial[e.index];
      if (!cur) return it;
      const d = e.delta || {};
      let next = cur;
      if (d.type === 'text_delta') next = { ...cur, text: cur.text + (d.text || '') };
      else if (d.type === 'thinking_delta') next = { ...cur, text: cur.text + (d.thinking || '') };
      else if (d.type === 'input_json_delta') next = { ...cur, json: cur.json + (d.partial_json || '') };
      return { ...it, partial: { ...it.partial, [e.index]: next } };
    });
  }
  if (e.type === 'message_stop') {
    return { ...updateItem(s, key, (it) => ({ ...it, partial: {} })), liveKey: null };
  }
  return s;
}

/** Jedna udalosť zo stream-json výstupu (alebo z histórie, `fromHistory`). */
export function reduceEvent(s, ev, fromHistory = false) {
  if (!ev || typeof ev !== 'object') return s;
  switch (ev.type) {
    case 'system':
      // názov session (Claude Code ho mení pri /rename aj pri prvom pomenovaní)
      if (ev.subtype === 'session_title_changed' && typeof ev.title === 'string' && ev.title.trim()) {
        return { ...s, meta: { ...s.meta, title: ev.title.trim() } };
      }
      if (ev.subtype === 'init') {
        return {
          ...s,
          meta: {
            ...s.meta,
            model: ev.model,
            cwd: ev.cwd,
            permissionMode: ev.permissionMode,
            slashCommands: ev.slash_commands || s.meta.slashCommands || [],
          },
        };
      }
      if (ev.subtype === 'compact_boundary') return addNotice(s, 'Konverzácia bola zhutnená (compact).');
      return s;
    case 'stream_event':
      return addStream(s, ev);
    case 'assistant': {
      // `/color red` príde ako syntetická odpoveď s `local_command_run` — z nej je
      // farba session naživo (v prepise ostane len text, preto aj applyColorText nižšie)
      const cmd = ev.local_command_run;
      let next = s;
      if (cmd && cmd.command === 'color') {
        const text = (Array.isArray(ev.message?.content) ? ev.message.content : [])
          .map((c) => (c?.type === 'text' ? c.text : ''))
          .join('\n');
        const name = String(cmd.args || '').trim().toLowerCase();
        if (!name || /reset to default/i.test(text)) {
          next = { ...s, meta: { ...s.meta, sessionColor: null } };
        } else if (!/isn't an available color/i.test(text) && SESSION_COLORS.includes(name)) {
          next = { ...s, meta: { ...s.meta, sessionColor: name } };
        }
      }
      return addFinalBlocks(next, ev.message || {});
    }
    case 'user':
      return addUser(s, ev.message, fromHistory);
    case 'result': {
      const key = nextKey(s);
      const item = {
        kind: 'result',
        key,
        isError: Boolean(ev.is_error) || (ev.subtype && ev.subtype !== 'success'),
        subtype: ev.subtype,
        text: ev.is_error ? String(ev.result || '') : '',
        costUsd: typeof ev.total_cost_usd === 'number' ? ev.total_cost_usd : null,
        durationMs: ev.duration_ms ?? null,
        turns: ev.num_turns ?? null,
      };
      return { ...s, busy: false, liveKey: null, seq: s.seq + 1, items: [...s.items, item] };
    }
    case 'stderr':
      return addNotice(s, ev.text, 'error');
    case 'raw':
      return s; // výpis z login profilu a pod. — do chatu nepatrí
    default:
      return s;
  }
}

/** História z prepisu (udalosti `user`/`assistant`). */
export function loadHistory(s, events) {
  let state = s;
  for (const ev of events || []) state = reduceEvent(state, ev, true);
  if (state.items.length) state = addNotice(state, 'Pokračovanie konverzácie');
  return state;
}

/** Správa, ktorú používateľ práve odoslal (zobrazí sa hneď, claude ju neopakuje). */
export function addUserMessage(s, text) {
  const key = nextKey(s);
  return { ...s, busy: true, seq: s.seq + 1, items: [...s.items, { kind: 'user', key, text }] };
}

export { addNotice };

/** JSON riadok pre stdin: správa používateľa. */
export function userLine(text) {
  return { type: 'user', message: { role: 'user', content: [{ type: 'text', text }] } };
}

/** JSON riadok pre stdin: prerušenie práce (ako Esc v termináli). */
export function interruptLine(id) {
  return { type: 'control_request', request_id: id, request: { subtype: 'interrupt' } };
}

/**
 * Bloky na vykreslenie: hotové + čiastkové, ktoré ešte nemajú hotovú verziu.
 * Hotové udalosti chodia po blokoch v poradí, takže čiastkový blok s indexom < počet hotových
 * je už zobrazený.
 */
export function visibleBlocks(item) {
  const done = item.blocks.length;
  const partial = Object.keys(item.partial || {})
    .map(Number)
    .filter((i) => i >= done)
    .sort((a, b) => a - b)
    .map((i) => {
      const p = item.partial[i];
      if (p.type !== 'tool') return { ...p, live: true };
      let input = {};
      try {
        input = p.json ? JSON.parse(p.json) : {};
      } catch {
        input = {}; // JSON ešte nie je celý
      }
      return { ...p, input, live: true };
    });
  return [...item.blocks, ...partial];
}

/**
 * Riadkový diff (LCS) pre kartu Edit. Vráti [{ op: ' ' | '-' | '+', text }].
 * Nad 600 riadkov na stranu len „všetko preč, všetko nové“ (LCS by bolo pomalé).
 */
export function lineDiff(oldText, newText) {
  const a = String(oldText ?? '').split('\n');
  const b = String(newText ?? '').split('\n');
  if (a.length > 600 || b.length > 600) {
    return [...a.map((text) => ({ op: '-', text })), ...b.map((text) => ({ op: '+', text }))];
  }
  const n = a.length;
  const m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const out = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push({ op: ' ', text: a[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ op: '-', text: a[i++] });
    } else {
      out.push({ op: '+', text: b[j++] });
    }
  }
  while (i < n) out.push({ op: '-', text: a[i++] });
  while (j < m) out.push({ op: '+', text: b[j++] });
  return out;
}

const AGENT_TOOLS = new Set(['Task', 'Agent']);

/**
 * Stav práce v aktuálnom ťahu (po poslednej správe používateľa): bežiaci Bash,
 * bežiaci agenti (Task/Agent) a hotoví agenti. Percento je za skupinu agentov —
 * Claude Code percento jednotlivého agenta neposiela.
 */
export function workStatus(chat) {
  const items = Array.isArray(chat?.items) ? chat.items : [];
  let start = 0;
  for (let i = items.length - 1; i >= 0; i--) {
    if (items[i].kind === 'user') {
      start = i + 1;
      break;
    }
  }
  const tools = [];
  for (let i = start; i < items.length; i++) {
    const it = items[i];
    if (it.kind !== 'assistant') continue;
    for (const b of visibleBlocks(it)) {
      if (b.type === 'tool') tools.push(b);
    }
  }
  const running = tools.filter((b) => !b.result);
  const agents = tools.filter((b) => AGENT_TOOLS.has(b.name));
  const agentsRunning = agents.filter((b) => !b.result);
  const agentsDone = agents.length - agentsRunning.length;
  const bash = running.filter((b) => b.name === 'Bash');
  const others = running.filter((b) => b.name !== 'Bash' && !AGENT_TOOLS.has(b.name));
  return {
    tools,
    running,
    agents,
    agentsRunning,
    agentsDone,
    percent: agents.length ? Math.round((agentsDone / agents.length) * 100) : 0,
    bash,
    others,
    busy: running.length > 0,
  };
}

/** Krátky popis volania nástroja do hlavičky karty. */
export function toolSummary(name, input = {}) {
  const short = (p) => {
    const s = String(p || '');
    const parts = s.split('/');
    return parts.length > 3 ? `…/${parts.slice(-3).join('/')}` : s;
  };
  switch (name) {
    case 'Bash':
      return input.description || input.command || '';
    case 'Read':
    case 'Write':
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return short(input.file_path || input.notebook_path);
    case 'Grep':
      return `${input.pattern || ''}${input.path ? ` v ${short(input.path)}` : ''}`;
    case 'Glob':
      return input.pattern || '';
    case 'WebFetch':
      return input.url || '';
    case 'WebSearch':
      return input.query || '';
    case 'Task':
    case 'Agent':
      return input.description || '';
    case 'TodoWrite':
      return `${(input.todos || []).length} úloh`;
    default:
      return '';
  }
}
