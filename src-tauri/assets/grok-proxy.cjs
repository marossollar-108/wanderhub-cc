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
const LOG = process.env.GROK_PROXY_LOG || '';

/** Píše do logu vedľa port súboru; bez GROK_PROXY_LOG mlčí. */
function log(msg) {
  if (!LOG) return;
  try {
    fs.appendFileSync(LOG, new Date().toISOString() + ' ' + msg + '\n');
  } catch (_) {}
}
const UPSTREAM_HOST = process.env.GROK_PROXY_UPSTREAM_HOST || 'api.x.ai';
const UPSTREAM_PORT = Number(process.env.GROK_PROXY_UPSTREAM_PORT || 443);
const UPSTREAM_PROTOCOL = process.env.GROK_PROXY_UPSTREAM_PROTOCOL || 'https';
const MARKER = 'grok-proxy';

/**
 * Opraví dve veci, ktoré xAI na rozdiel od Anthropicu neprijíma:
 *  - `role: "system"` správy presunie do top-level `system`;
 *  - tool schémy bez `required` dostanú `required: []` (inak xAI vráti
 *    `Schema validation failed: /required: null is not of type "array"`).
 * Vráti nové telo alebo null, keď netreba nič meniť.
 */
function rewrite(bodyText) {
  let json;
  try {
    json = JSON.parse(bodyText);
  } catch (_) {
    return null;
  }
  let changed = false;

  if (Array.isArray(json.messages)) {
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
        changed = true;
        continue;
      }
      messages.push(m);
    }
    if (extra.length) {
      json.messages = messages;
      const text = extra.join('\n\n');
      if (typeof json.system === 'string') json.system += '\n\n' + text;
      else if (Array.isArray(json.system)) json.system.push({ type: 'text', text });
      else json.system = text;
    }
  }

  if (Array.isArray(json.tools)) {
    for (const tool of json.tools) {
      const schema = tool && tool.input_schema;
      if (schema && typeof schema === 'object' && !Array.isArray(schema) && !Array.isArray(schema.required)) {
        schema.required = [];
        changed = true;
      }
    }
  }

  return changed ? JSON.stringify(json) : null;
}

// Proxy nesmie spadnúť pri prerušenom requeste (Claude Code retryuje a ruší spojenia).
process.on('uncaughtException', (e) => log('uncaught: ' + ((e && e.stack) || e)));
process.on('unhandledRejection', (e) => log('rejection: ' + ((e && e.stack) || e)));

const server = http.createServer((req, res) => {
  res.on('error', (e) => log('res error: ' + e.message));
  req.on('error', (e) => log('req error: ' + e.message));

  if (req.url === '/__health') {
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end(MARKER);
    return;
  }
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    let up = null;
    try {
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
      up = mod.request(
        { host: UPSTREAM_HOST, port: UPSTREAM_PORT, path: req.url, method: req.method, headers },
        (ur) => {
          ur.on('error', (e) => log('upstream response error: ' + e.message));
          const out = { ...ur.headers };
          delete out['transfer-encoding'];
          if (!res.headersSent) res.writeHead(ur.statusCode || 502, out);
          ur.pipe(res);
        },
      );
      up.on('error', (e) => {
        log('upstream error: ' + e.message);
        if (!res.headersSent) {
          res.writeHead(502, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ type: 'error', error: { type: 'api_error', message: 'Grok proxy: ' + e.message } }));
        } else {
          res.end();
        }
      });
      // keď klient (Claude Code) spojenie zruší, zruš aj upstream
      res.on('close', () => {
        if (up) {
          try {
            up.destroy();
          } catch (_) {}
        }
      });
      up.end(body);
    } catch (e) {
      log('handler error: ' + ((e && e.stack) || e));
      if (!res.headersSent) res.writeHead(500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ type: 'error', error: { type: 'api_error', message: 'Grok proxy: ' + e.message } }));
    }
  });
});

server.on('clientError', (e, socket) => {
  log('clientError: ' + e.message);
  try {
    socket.destroy();
  } catch (_) {}
});
server.on('error', (e) => log('server error: ' + e.message));

server.listen(PORT, '127.0.0.1', () => {
  const port = server.address().port;
  log('listening on ' + port);
  if (STATE) {
    try {
      fs.writeFileSync(STATE, String(port));
    } catch (_) {}
  }
});
