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

/** Farby diffu v chate — nie sú súčasťou ANSI palety terminálu. Pozadie vie alfa. */
export const CHAT_DIFF_KEYS = [
  ['addBg', 'Pozadie pridaného'],
  ['addText', 'Text pridaného'],
  ['delBg', 'Pozadie odobraného'],
  ['delText', 'Text odobraného'],
];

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

const ALPHA_KEYS = new Set(['selectionBackground', 'addBg', 'delBg']);

/** Pozadie výberu a diffu v chate vie aj priehľadnosť (#RRGGBBAA). */
export function allowsAlpha(key) {
  return ALPHA_KEYS.has(key);
}

export function isValidHex(key, value) {
  if (typeof value !== 'string') return false;
  return (allowsAlpha(key) ? HEX8 : HEX6).test(value);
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

/** Overí jednu tému; `id` je výsledné id. Vráti { theme } alebo { error } (slovenská veta). */
export function normalizeTheme(raw, id) {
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
  // voliteľné farby diffu v chate; chýbajúce kľúče doplní `chatDiffColors`
  let chatDiff;
  if (raw.chatDiff !== undefined) {
    if (!raw.chatDiff || typeof raw.chatDiff !== 'object' || Array.isArray(raw.chatDiff)) {
      return { error: '„chatDiff“ musí byť objekt.' };
    }
    chatDiff = {};
    for (const [key] of CHAT_DIFF_KEYS) {
      const v = raw.chatDiff[key];
      if (v === undefined) continue;
      if (!isValidHex(key, v)) {
        return {
          error: `Farba „chatDiff.${key}“ nie je platný hex (${key.endsWith('Bg') ? '#RRGGBB alebo #RRGGBBAA' : '#RRGGBB'}).`,
        };
      }
      chatDiff[key] = v;
    }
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
      id,
      name,
      builtin: false,
      appearance: raw.appearance,
      font,
      padding: num(raw.padding, 8, 0, 48),
      cursorStyle: ['bar', 'block', 'underline'].includes(raw.cursorStyle) ? raw.cursorStyle : 'bar',
      cursorBlink: typeof raw.cursorBlink === 'boolean' ? raw.cursorBlink : true,
      colors,
      ...(chatDiff && Object.keys(chatDiff).length ? { chatDiff } : {}),
    },
  };
}

/** Overí JSON témy z importu. Vráti { theme } s novým id, alebo { error }. */
export function parseImportedTheme(text) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    return { error: 'Toto nie je platný JSON.' };
  }
  return normalizeTheme(raw, newId('custom'));
}

export const COLOR_PROFILE_KIND = 'wanderhub-color-profile';
const BUILTIN_IDS = new Set(BUILTIN_THEMES.map((t) => t.id));
const APP_THEMES = ['system', 'light', 'dark'];

/** JSON celej farebnej konfigurácie klonu: vlastné témy, predvolená téma, priečinky, appTheme. */
export function exportColorProfile(state) {
  const s = state || {};
  const settings = s.settings || {};
  const themes = (Array.isArray(s.terminalThemes) ? s.terminalThemes : [])
    .filter((t) => t && !t.builtin)
    .map((t) => JSON.parse(JSON.stringify(t)));
  const ids = new Set(themes.map((t) => t.id));
  const folderThemes = {};
  for (const [folder, id] of Object.entries(s.folderThemes || {})) {
    if (typeof folder === 'string' && typeof id === 'string' && (ids.has(id) || BUILTIN_IDS.has(id))) {
      folderThemes[folder] = id;
    }
  }
  return JSON.stringify(
    {
      kind: COLOR_PROFILE_KIND,
      version: 1,
      appTheme: APP_THEMES.includes(settings.appTheme) ? settings.appTheme : 'system',
      defaultThemeId: typeof settings.terminalThemeId === 'string' ? settings.terminalThemeId : 'wh-dark',
      themes,
      folderThemes,
    },
    null,
    2,
  );
}

/**
 * Overí profil farieb z JSONu. Vlastné témy dostanú nové id (ako pri importe jednej
 * témy) a referencie v `defaultThemeId`/`folderThemes` sa premapujú.
 * Vráti { themes, defaultThemeId, folderThemes, appTheme } alebo { error }.
 */
export function parseColorProfile(text, taken = []) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    return { error: 'Toto nie je platný JSON.' };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { error: 'JSON musí byť objekt profilu farieb.' };
  }
  if (raw.kind !== COLOR_PROFILE_KIND) return { error: 'Toto nie je profil farieb z WanderHUB CC.' };
  if (typeof raw.version === 'number' && raw.version > 1) {
    return { error: 'Profil je z novšej verzie appky — najprv aktualizuj appku.' };
  }
  if (!Array.isArray(raw.themes)) return { error: 'Profil nemá zoznam tém.' };
  if (raw.themes.length > 200) return { error: 'Profil má príliš veľa tém.' };

  const usedIds = new Set((Array.isArray(taken) ? taken : []).map((t) => t && t.id).filter(Boolean));
  const idMap = new Map();
  const themes = [];
  for (const item of raw.themes) {
    const oldId = item && typeof item.id === 'string' ? item.id : '';
    let id = newId('custom');
    while (usedIds.has(id)) id = newId('custom');
    usedIds.add(id);
    const res = normalizeTheme(item, id);
    if (res.error) {
      const name = item && typeof item.name === 'string' && item.name.trim() ? `„${item.name.trim()}“` : 'bez mena';
      return { error: `Téma ${name}: ${res.error}` };
    }
    themes.push(res.theme);
    if (oldId) idMap.set(oldId, id);
  }

  const rawDefault = typeof raw.defaultThemeId === 'string' ? raw.defaultThemeId : '';
  // neplatný default nevracia wh-dark — cieľ by ticho zmenil tému, ktorú si nastavil
  const defaultThemeId = idMap.get(rawDefault) || (BUILTIN_IDS.has(rawDefault) ? rawDefault : null);

  const folderThemes = {};
  if (raw.folderThemes && typeof raw.folderThemes === 'object' && !Array.isArray(raw.folderThemes)) {
    const entries = Object.entries(raw.folderThemes);
    if (entries.length > 1000) return { error: 'Profil má príliš veľa priečinkov.' };
    for (const [folder, id] of entries) {
      if (typeof folder !== 'string' || typeof id !== 'string') continue;
      const mapped = idMap.get(id) || (BUILTIN_IDS.has(id) ? id : null);
      if (mapped) folderThemes[folder] = mapped;
    }
  }

  return {
    themes,
    defaultThemeId,
    folderThemes,
    appTheme: APP_THEMES.includes(raw.appTheme) ? raw.appTheme : undefined,
  };
}
