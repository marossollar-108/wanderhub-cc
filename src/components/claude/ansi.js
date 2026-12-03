// ANSI (SGR) → segmenty na vykreslenie v chate. Pátičku chatu generuje statusline skript
// (rovnaký ako v termináli) a farby posiela ako escape sekvencie; React potrebuje polia.
// Podporuje to, čo skript používa: tučné/tlmené, 256-farebkovú paletu, truecolor a reset.

const BASIC = [
  '#000000', '#cd3131', '#0dbc79', '#e5e510', '#2472c8', '#bc3fbc', '#11a8cd', '#e5e5e5',
  '#666666', '#f14c4c', '#23d18b', '#f5f543', '#3b8eea', '#d670d6', '#29b8db', '#ffffff',
];

const rgbHex = (r, g, b) =>
  `#${[r, g, b].map((v) => Math.max(0, Math.min(255, v | 0)).toString(16).padStart(2, '0')).join('')}`;

/** Index xterm 256-farebkovej palety → hex. */
export function xterm256(n) {
  if (n < 16) return BASIC[n] ?? null;
  if (n < 232) {
    const i = n - 16;
    const level = (v) => (v === 0 ? 0 : 55 + v * 40);
    return rgbHex(level(Math.floor(i / 36)), level(Math.floor((i % 36) / 6)), level(i % 6));
  }
  const g = 8 + (n - 232) * 10;
  return rgbHex(g, g, g);
}

/**
 * Jeden riadok textu s ANSI kódmi → `[{ text, bold, dim, color }]`.
 * Neznáme sekvencie sa ignorujú (text ostane), takže pátička sa nikdy nerozbije.
 */
export function ansiSegments(line) {
  const text = String(line ?? '');
  const re = /\x1b\[([0-9;]*)m/g;
  const out = [];
  let bold = false;
  let dim = false;
  let color = null;
  let last = 0;
  const push = (chunk) => {
    if (chunk) out.push({ text: chunk, bold, dim, color });
  };
  let m;
  while ((m = re.exec(text))) {
    push(text.slice(last, m.index));
    last = m.index + m[0].length;
    const codes = m[1] === '' ? [0] : m[1].split(';').map(Number);
    for (let i = 0; i < codes.length; i++) {
      const c = codes[i];
      if (c === 0) {
        bold = dim = false;
        color = null;
      } else if (c === 1) bold = true;
      else if (c === 2) dim = true;
      else if (c === 22) bold = dim = false;
      else if (c === 39) color = null;
      else if (c >= 30 && c <= 37) color = BASIC[c - 30];
      else if (c >= 90 && c <= 97) color = BASIC[c - 90 + 8];
      else if (c === 38 && codes[i + 1] === 5) {
        color = xterm256(codes[i + 2]);
        i += 2;
      } else if (c === 38 && codes[i + 1] === 2) {
        color = rgbHex(codes[i + 2], codes[i + 3], codes[i + 4]);
        i += 4;
      }
      // ostatné (podčiarknutie, kurzíva…) zámerne ignorujeme
    }
  }
  push(text.slice(last));
  return out;
}
