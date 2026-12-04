// Jednoduchý markdown pre odpovede Claude v chate: nadpisy, odseky, zoznamy, citácie, tabuľky,
// bloky kódu, `kód`, **tučné**, *kurzíva*, ~~prečiarknuté~~, odkazy. Žiadne HTML z textu
// (všetko ide cez React elementy), žiadne externé knižnice.
import { Fragment } from 'react';
import { BARE_URL, bareHref, hrefFor } from './links.js';

// poradie je dôležité: kód a markdown odkazy sú pred voľnou URL/doménou
const INLINE = new RegExp(
  [
    '(`[^`\\n]+`)',
    '(\\*\\*[^*\\n]+\\*\\*)',
    '(~~[^~\\n]+~~)',
    '(\\*[^*\\s][^*\\n]*\\*)',
    '(\\[[^\\]\\n]+\\]\\([^)\\s]+\\))',
    '(https?:\\/\\/[^\\s<>()]+[^\\s<>().,;:!?\'"])',
    `(${BARE_URL})`,
  ].join('|'),
  'gi',
);

// doména v e-maile (`a@b.sk`) alebo v ceste k súboru (`/x/y.com`) sa nemá otvárať
const inTokenChar = (c) => c === '@' || c === '/' || c === '~' || c === '.' || c === '\\';

function inline(text, onLink, keyBase = 'i', before = '') {
  const out = [];
  let last = 0;
  let n = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const t = m[0];
    const key = `${keyBase}${n++}`;
    if (m[1]) {
      // URL v spätných apostrofoch (bežné v odpovediach) má byť klikateľná
      const code = t.slice(1, -1);
      const href = hrefFor(code);
      const beforeCode = m.index > 0 ? text[m.index - 1] : before;
      // explicitná schéma je odkaz vždy; holú doménu v ceste/e-maile nechaj ako kód
      const hide = href && !/^https?:\/\//i.test(code) && inTokenChar(beforeCode);
      out.push(
        href && !hide ? (
          <a
            key={key}
            href={href}
            onClick={(e) => {
              e.preventDefault();
              onLink?.(href, e);
            }}
          >
            <code>{code}</code>
          </a>
        ) : (
          <code key={key}>{code}</code>
        ),
      );
    }
    else if (m[2])
      out.push(
        <strong key={key}>
          {inline(t.slice(2, -2), onLink, `${key}-`, m.index > 0 ? text[m.index - 1] : before)}
        </strong>,
      );
    else if (m[3]) out.push(<del key={key}>{t.slice(2, -2)}</del>);
    else if (m[4])
      out.push(
        <em key={key}>
          {inline(t.slice(1, -1), onLink, `${key}-`, m.index > 0 ? text[m.index - 1] : before)}
        </em>,
      );
    else {
      const md = m[5];
      const bare = m[7];
      let href = t;
      let label = t;
      if (md) {
        label = t.slice(1, t.indexOf(']('));
        const raw = t.slice(t.indexOf('](') + 2, -1);
        // do chatu púšťame len http(s) alebo doménu; javascript:/data:/relatívna cesta nie
        href = hrefFor(raw);
      } else if (bare) {
        href = bareHref(t);
      }
      const prev = m.index > 0 ? text[m.index - 1] : before;
      if ((md && !href) || (bare && (!href || inTokenChar(prev)))) {
        out.push(label);
      } else {
        out.push(
          <a
            key={key}
            href={href}
            onClick={(e) => {
              e.preventDefault();
              onLink?.(href, e);
            }}
          >
            {label}
          </a>,
        );
      }
    }
    last = m.index + t.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

const isTableSep = (l) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l);
const cells = (l) =>
  l
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());

/** Rozdelí text na bloky. */
export function parseBlocks(src) {
  const lines = String(src || '').replace(/\r\n/g, '\n').split('\n');
  const blocks = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const fence = line.match(/^\s*(```+|~~~+)\s*([\w+#.-]*)/);
    if (fence) {
      const body = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(fence[1])) body.push(lines[i++]);
      i++; // uzatváracie ```
      blocks.push({ type: 'code', lang: fence[2], text: body.join('\n') });
      continue;
    }
    if (!line.trim()) {
      i++;
      continue;
    }
    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) {
      blocks.push({ type: 'heading', level: h[1].length, text: h[2] });
      i++;
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      blocks.push({ type: 'hr' });
      i++;
      continue;
    }
    if (line.includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1])) {
      const head = cells(line);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) rows.push(cells(lines[i++]));
      blocks.push({ type: 'table', head, rows });
      continue;
    }
    if (/^\s*>/.test(line)) {
      const body = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) body.push(lines[i++].replace(/^\s*>\s?/, ''));
      blocks.push({ type: 'quote', children: parseBlocks(body.join('\n')) });
      continue;
    }
    const li = line.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
    if (li) {
      const ordered = /\d/.test(li[2]);
      const items = [];
      while (i < lines.length) {
        const m = lines[i].match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
        if (m) {
          const task = m[3].match(/^\[([ xX])\]\s+(.*)$/);
          items.push({
            indent: m[1].length,
            text: task ? task[2] : m[3],
            checked: task ? task[1] !== ' ' : null,
          });
          i++;
        } else if (lines[i].trim() && /^\s{2,}/.test(lines[i]) && items.length) {
          items[items.length - 1].text += ` ${lines[i].trim()}`; // pokračovanie položky
          i++;
        } else break;
      }
      blocks.push({ type: 'list', ordered, start: ordered ? parseInt(li[2], 10) : 1, items });
      continue;
    }
    const para = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^\s*(```|~~~|#{1,6}\s|>|([-*+]|\d+[.)])\s)/.test(lines[i])
    ) {
      para.push(lines[i++]);
    }
    if (!para.length) para.push(lines[i++]); // istota, že cyklus postúpi
    blocks.push({ type: 'para', text: para.join('\n') });
  }
  return blocks;
}

function withBreaks(text, onLink, keyBase) {
  return text.split('\n').map((l, n) => (
    <Fragment key={`${keyBase}b${n}`}>
      {n > 0 && <br />}
      {inline(l, onLink, `${keyBase}l${n}-`)}
    </Fragment>
  ));
}

function renderBlocks(blocks, onLink, CodeBlock, prefix = '') {
  return blocks.map((b, n) => {
    const key = `${prefix}${n}`;
    switch (b.type) {
      case 'code':
        return <CodeBlock key={key} lang={b.lang} text={b.text} />;
      case 'heading': {
        const Tag = `h${Math.min(b.level + 2, 6)}`; // h1 v správe = h3, nech nekričí
        return <Tag key={key}>{inline(b.text, onLink, `${key}-`)}</Tag>;
      }
      case 'hr':
        return <hr key={key} />;
      case 'table':
        return (
          <div key={key} className="chat-md-table">
            <table>
              <thead>
                <tr>
                  {b.head.map((c, j) => (
                    <th key={j}>{inline(c, onLink, `${key}h${j}-`)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {b.rows.map((r, j) => (
                  <tr key={j}>
                    {r.map((c, k) => (
                      <td key={k}>{inline(c, onLink, `${key}r${j}c${k}-`)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      case 'quote':
        return <blockquote key={key}>{renderBlocks(b.children, onLink, CodeBlock, `${key}-`)}</blockquote>;
      case 'list': {
        const Tag = b.ordered ? 'ol' : 'ul';
        const base = Math.min(...b.items.map((it) => it.indent));
        return (
          <Tag key={key} start={b.ordered ? b.start : undefined}>
            {b.items.map((it, j) => (
              <li
                key={j}
                className={`${it.indent > base ? 'nested' : ''}${it.checked != null ? ' task' : ''}`.trim() || undefined}
              >
                {it.checked != null && <span className={`chat-check${it.checked ? ' on' : ''}`} />}
                {inline(it.text, onLink, `${key}i${j}-`)}
              </li>
            ))}
          </Tag>
        );
      }
      default:
        return <p key={key}>{withBreaks(b.text, onLink, `${key}-`)}</p>;
    }
  });
}

export default function Markdown({ text, onLink, CodeBlock }) {
  return <div className="chat-md">{renderBlocks(parseBlocks(text), onLink, CodeBlock)}</div>;
}
