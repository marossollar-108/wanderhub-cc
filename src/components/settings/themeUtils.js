// Pomocné funkcie pre témy terminálu: farby, kopírovanie, validácia importu.
import { BUILTIN_THEMES } from '../../terminal/themes.js';

export const COLOR_GROUPS = [
  {
    title: 'Základ',
    keys: [
      ['background', 'Pozadie'],
      ['foreground', 'Text'],
      ['cursor', 'Kurzor'],
      ['cursorAccent', 'Text pod kurzorom'],
      ['selectionBackground', 'Výber (povolená aj priehľadnosť)'],
    ],
  },
  {
    title: 'Farby ANSI',
    keys: [
      ['black', 'Čierna'],
      ['red', 'Červená'],
      ['green', 'Zelená'],
      ['yellow', 'Žltá'],
      ['blue', 'Modrá'],
      ['magenta', 'Purpurová'],
      ['cyan', 'Azúrová'],
      ['white', 'Biela'],
    ],
  },
  {
    title: 'Svetlé farby ANSI',
    keys: [
      ['brightBlack', 'Svetlá čierna'],
      ['brightRed', 'Svetlá červená'],
      ['brightGreen', 'Svetlá zelená'],
      ['brightYellow', 'Svetlá žltá'],
      ['brightBlue', 'Svetlá modrá'],
      ['brightMagenta', 'Svetlá purpurová'],
      ['brightCyan', 'Svetlá azúrová'],
      ['brightWhite', 'Svetlá biela'],
    ],
  },
];

export const COLOR_KEYS = COLOR_GROUPS.flatMap((g) => g.keys.map(([k]) => k));

export const FONT_CHOICES = [
  { id: 'jetbrains', label: 'JetBrains Mono (vstavaný)', family: '"JetBrains Mono", "SF Mono", Menlo, monospace' },
  { id: 'sfmono', label: 'SF Mono', family: '"SF Mono", Menlo, monospace' },
  { id: 'menlo', label: 'Menlo', family: 'Menlo, monospace' },
  { id: 'monaco', label: 'Monaco', family: 'Monaco, Menlo, monospace' },
  { id: 'firacode', label: 'Fira Code', family: '"Fira Code", Menlo, monospace' },
  { id: 'sourcecode', label: 'Source Code Pro', family: '"Source Code Pro", Menlo, monospace' },
  { id: 'courier', label: 'Courier New', family: '"Courier New", monospace' },
];

const HEX6 = /^#[0-9a-fA-F]{6}$/;
const HEX8 = /^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/;

export function isValidHex(key, value) {
  if (typeof value !== 'string') return false;
  return (key === 'selectionBackground' ? HEX8 : HEX6).test(value);
}

/** „abc123“ → „#abc123“; ostatné nechá tak. */
export function withHash(text) {
  const t = text.trim();
  return t.startsWith('#') ? t : `#${t}`;
}

export function newId(prefix) {
  const rnd =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}-${rnd}`;
}

export function duplicateTheme(theme) {
  const copy = JSON.parse(JSON.stringify(theme));
  return { ...copy, id: newId('custom'), name: `${theme.name} (kópia)`, builtin: false };
}

/** Text na export: bez id a builtin, nech sa dá importovať kamkoľvek. */
export function exportThemeJson(theme) {
  const { id, builtin, ...rest } = theme; // eslint-disable-line no-unused-vars
  return JSON.stringify(rest, null, 2);
}

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const num = (v, fallback, lo, hi) => (typeof v === 'number' && Number.isFinite(v) ? clamp(v, lo, hi) : fallback);

/** Overí JSON z importu. Vráti { theme } s novým id, alebo { error } (slovenská veta). */
export function parseImportedTheme(text) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    return { error: 'Toto nie je platný JSON.' };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { error: 'JSON musí byť objekt témy.' };
  }
  const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 40) : '';
  if (!name) return { error: 'Téma musí mať meno („name“).' };
  if (raw.appearance !== 'light' && raw.appearance !== 'dark') {
    return { error: '„appearance“ musí byť „light“ alebo „dark“.' };
  }
  if (!raw.colors || typeof raw.colors !== 'object') return { error: 'Chýba objekt „colors“.' };
  const colors = {};
  for (const key of COLOR_KEYS) {
    const v = raw.colors[key];
    if (v === undefined) return { error: `Chýba farba „${key}“.` };
    if (!isValidHex(key, v)) {
      return { error: `Farba „${key}“ nie je platný hex (${key === 'selectionBackground' ? '#RRGGBB alebo #RRGGBBAA' : '#RRGGBB'}).` };
    }
    colors[key] = v;
  }
  const base = BUILTIN_THEMES.find((t) => t.id === 'wh-dark').font;
  const f = raw.font && typeof raw.font === 'object' ? raw.font : {};
  const font = {
    family: typeof f.family === 'string' && f.family.trim() ? f.family.trim() : base.family,
    size: num(f.size, base.size, 8, 32),
    lineHeight: num(f.lineHeight, base.lineHeight, 1, 2.5),
    letterSpacing: num(f.letterSpacing, base.letterSpacing, -2, 10),
    weight: num(f.weight, base.weight, 100, 900),
    weightBold: num(f.weightBold, base.weightBold, 100, 900),
  };
  return {
    theme: {
      id: newId('custom'),
      name,
      builtin: false,
      appearance: raw.appearance,
      font,
      padding: num(raw.padding, 8, 0, 48),
      cursorStyle: ['bar', 'block', 'underline'].includes(raw.cursorStyle) ? raw.cursorStyle : 'bar',
      cursorBlink: typeof raw.cursorBlink === 'boolean' ? raw.cursorBlink : true,
      colors,
    },
  };
}
