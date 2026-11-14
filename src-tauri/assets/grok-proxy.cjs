#!/usr/bin/env node
// Lokálny proxy pre Grok v Claude Code.
//
// xAI Anthropic-kompatibilný endpoint (`https://api.x.ai`) neprijíma rolu "system"
// v `messages`, ktorú Claude Code posiela ako mid-conversation system turn. Výsledok je
// `400 {"code":"invalid-argument","error":"Invalid request content: Invalid message role."}`
// (overené 14. 11. 2026 na Claude Code 2.1.325 — system turn sa posiela aj pri obyčajnom
// prompte a aj pri skille). Proxy obsah takej správy presunie do top-level `system`
// a request pošle na xAI bez zmeny; kľúč ide ďalej v Authorization, proxy ho neukladá.
//
// Bez tohto proxy funguje Grok len dovtedy, kým Claude Code nepošle system turn.
const fs = require('fs');
const http = require('http');
const https = require('https');

// Port 0 = voľný port; skutočný port sa zapíše do GROK_PROXY_STATE, aby ho shell našiel.
const PORT = Number(process.env.GROK_PROXY_PORT || 8787);
const STATE = process.env.GROK_PROXY_STATE || '';
const UPSTREAM_HOST = process.env.GROK_PROXY_UPSTREAM_HOST || 'api.x.ai';
const UPSTREAM_PORT = Number(process.env.GROK_PROXY_UPSTREAM_PORT || 443);
const UPSTREAM_PROTOCOL = process.env.GROK_PROXY_UPSTREAM_PROTOCOL || 'https';
const MARKER = 'grok-proxy';

/** Presunie `role: "system"` správy do top-level `system`; vráti nové telo alebo null. */
function rewrite(bodyText) {
  let json;
  try {
    json = JSON.parse(bodyText);
  } catch (_) {
    return null;
  }
  if (!Array.isArray(json.messages)) return null;
  const extra = [];
  const messages = [];
  for (const m of json.messages) {
    if (m && m.role === 'system') {
      const text = Array.isArray(m.content)
        ? m.content.map((b) => (b && typeof b.text === 'string' ? b.text : '')).join('\n')
        : typeof m.content === 'string'
          ? m.content
          : '';
      if (text.trim()) extra.push(text);
      continue;
    }
    messages.push(m);
  }
  if (!extra.length) return null;
  json.messages = messages;
  const text = extra.join('\n\n');
  if (typeof json.system === 'string') json.system += '\n\n' + text;
  else if (Array.isArray(json.system)) json.system.push({ type: 'text', text });
  else json.system = text;
  return JSON.stringify(json);
}

const server = http.createServer((req, res) => {
  if (req.url === '/__health') {
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end(MARKER);
    return;
  }
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    let body = Buffer.concat(chunks);
    if (req.method === 'POST' && (req.url || '').startsWith('/v1/messages')) {
      const rewritten = rewrite(body.toString('utf8'));
      if (rewritten) body = Buffer.from(rewritten);
    }
    const headers = { ...req.headers };
    delete headers.host;
    delete headers['content-length'];
    delete headers['transfer-encoding'];
    headers.host = UPSTREAM_HOST;
    headers['content-length'] = body.length;
    const mod = UPSTREAM_PROTOCOL === 'http' ? http : https;
    const up = mod.request(
      { host: UPSTREAM_HOST, port: UPSTREAM_PORT, path: req.url, method: req.method, headers },
      (ur) => {
        const out = { ...ur.headers };
        delete out['transfer-encoding'];
        res.writeHead(ur.statusCode || 502, out);
        ur.pipe(res);
      },
    );
    up.on('error', (e) => {
      if (!res.headersSent) res.writeHead(502, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ type: 'error', error: { type: 'api_error', message: 'Grok proxy: ' + e.message } }));
    });
    up.end(body);
  });
});

server.listen(PORT, '127.0.0.1', () => {
  const port = server.address().port;
  if (STATE) {
    try {
      fs.writeFileSync(STATE, String(port));
    } catch (_) {}
  }
});
