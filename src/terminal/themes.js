// Farebné témy terminálu. Tvar témy: viď docs/spec.md (sekcia `state.json`).
import { readableText } from '../components/claude/tabLogic.js';

const FONT_FAMILY = '"JetBrains Mono", "SF Mono", Menlo, monospace';

const baseFont = {
  family: FONT_FAMILY,
  size: 14,
  lineHeight: 1.35,
  letterSpacing: 0,
  weight: 400,
  weightBold: 700,
};

function make(id, name, appearance, colors) {
  return {
    id,
    name,
    builtin: true,
    appearance,
    font: { ...baseFont },
    padding: 8,
    cursorStyle: 'bar',
    cursorBlink: true,
    colors,
  };
}

export const BUILTIN_THEMES = [
  make('wh-light', 'WanderHUB Light', 'light', {
    background: '#FFFFFF',
    foreground: '#1A1A1A',
    cursor: '#EB002F',
    cursorAccent: '#FFFFFF',
    selectionBackground: '#CFE3FF',
    black: '#1A1A1A',
    red: '#C4001F',
    green: '#1A7F37',
    yellow: '#9A6700',
    blue: '#0969DA',
    magenta: '#8250DF',
    cyan: '#1B7C83',
    white: '#6E7781',
    brightBlack: '#57606A',
    brightRed: '#EB002F',
    brightGreen: '#2DA44E',
    brightYellow: '#BF8700',
    brightBlue: '#218BFF',
    brightMagenta: '#A475F9',
    brightCyan: '#3192AA',
    brightWhite: '#8C959F',
  }),
  make('wh-dark', 'WanderHUB Dark', 'dark', {
    background: '#0f0f0f',
    foreground: '#E4E4E7',
    cursor: '#EB002F',
    cursorAccent: '#0f0f0f',
    selectionBackground: '#33333a',
    black: '#1a1a1a',
    red: '#F4616F',
    green: '#4ADE80',
    yellow: '#FACC15',
    blue: '#60A5FA',
    magenta: '#C084FC',
    cyan: '#22D3EE',
    white: '#D4D4D8',
    brightBlack: '#52525B',
    brightRed: '#FF7A86',
    brightGreen: '#86EFAC',
    brightYellow: '#FDE047',
    brightBlue: '#93C5FD',
    brightMagenta: '#D8B4FE',
    brightCyan: '#67E8F9',
    brightWhite: '#FAFAFA',
  }),
  make('tokyo-night', 'Tokyo Night', 'dark', {
    background: '#1a1b26',
    foreground: '#c0caf5',
    cursor: '#c0caf5',
    cursorAccent: '#1a1b26',
    selectionBackground: '#283457',
    black: '#15161e',
    red: '#f7768e',
    green: '#9ece6a',
    yellow: '#e0af68',
    blue: '#7aa2f7',
    magenta: '#bb9af7',
    cyan: '#7dcfff',
    white: '#a9b1d6',
    brightBlack: '#414868',
    brightRed: '#f7768e',
    brightGreen: '#9ece6a',
    brightYellow: '#e0af68',
    brightBlue: '#7aa2f7',
    brightMagenta: '#bb9af7',
    brightCyan: '#7dcfff',
    brightWhite: '#c0caf5',
  }),
  make('catppuccin-mocha', 'Catppuccin Mocha', 'dark', {
    background: '#1e1e2e',
    foreground: '#cdd6f4',
    cursor: '#f5e0dc',
    cursorAccent: '#1e1e2e',
    selectionBackground: '#585b70',
    black: '#45475a',
    red: '#f38ba8',
    green: '#a6e3a1',
    yellow: '#f9e2af',
    blue: '#89b4fa',
    magenta: '#f5c2e7',
    cyan: '#94e2d5',
    white: '#bac2de',
    brightBlack: '#585b70',
    brightRed: '#f38ba8',
    brightGreen: '#a6e3a1',
    brightYellow: '#f9e2af',
    brightBlue: '#89b4fa',
    brightMagenta: '#f5c2e7',
    brightCyan: '#94e2d5',
    brightWhite: '#a6adc8',
  }),
  make('github-dark', 'GitHub Dark', 'dark', {
    background: '#0d1117',
    foreground: '#c9d1d9',
    cursor: '#58a6ff',
    cursorAccent: '#0d1117',
    selectionBackground: '#264f78',
    black: '#484f58',
    red: '#ff7b72',
    green: '#3fb950',
    yellow: '#d29922',
    blue: '#58a6ff',
    magenta: '#bc8cff',
    cyan: '#39c5cf',
    white: '#b1bac4',
    brightBlack: '#6e7681',
    brightRed: '#ffa198',
    brightGreen: '#56d364',
    brightYellow: '#e3b341',
    brightBlue: '#79c0ff',
    brightMagenta: '#d2a8ff',
    brightCyan: '#56d4dd',
    brightWhite: '#f0f6fc',
  }),
  make('dracula', 'Dracula', 'dark', {
    background: '#282a36',
    foreground: '#f8f8f2',
    cursor: '#f8f8f2',
    cursorAccent: '#282a36',
    selectionBackground: '#44475a',
    black: '#21222c',
    red: '#ff5555',
    green: '#50fa7b',
    yellow: '#f1fa8c',
    blue: '#bd93f9',
    magenta: '#ff79c6',
    cyan: '#8be9fd',
    white: '#f8f8f2',
    brightBlack: '#6272a4',
    brightRed: '#ff6e6e',
    brightGreen: '#69ff94',
    brightYellow: '#ffffa5',
    brightBlue: '#d6acff',
    brightMagenta: '#ff92df',
    brightCyan: '#a4ffff',
    brightWhite: '#ffffff',
  }),
  make('solarized-light', 'Solarized Light', 'light', {
    background: '#fdf6e3',
    foreground: '#657b83',
    cursor: '#586e75',
    cursorAccent: '#fdf6e3',
    selectionBackground: '#eee8d5',
    black: '#073642',
    red: '#dc322f',
    green: '#859900',
    yellow: '#b58900',
    blue: '#268bd2',
    magenta: '#d33682',
    cyan: '#2aa198',
    white: '#eee8d5',
    brightBlack: '#002b36',
    brightRed: '#cb4b16',
    brightGreen: '#586e75',
    brightYellow: '#657b83',
    brightBlue: '#839496',
    brightMagenta: '#6c71c4',
    brightCyan: '#93a1a1',
    brightWhite: '#fdf6e3',
  }),
  // Profil „Homebrew“ z macOS Terminal.app (Initial Settings/Homebrew.terminal); ANSI = paleta Terminal.app
  make('homebrew', 'Homebrew', 'dark', {
    background: '#000000',
    foreground: '#28FE14',
    cursor: '#38FE27',
    cursorAccent: '#000000',
    selectionBackground: '#060097',
    black: '#000000',
    red: '#990000',
    green: '#00A600',
    yellow: '#999900',
    blue: '#0000B2',
    magenta: '#B200B2',
    cyan: '#00A6B2',
    white: '#BFBFBF',
    brightBlack: '#666666',
    brightRed: '#E50000',
    brightGreen: '#00D900',
    brightYellow: '#E5E500',
    brightBlue: '#0000FF',
    brightMagenta: '#E500E5',
    brightCyan: '#00E5E5',
    brightWhite: '#E5E5E5',
  }),
];

/** Nájde tému (vstavanú alebo vlastnú zo state); neznáme id → wh-dark. */
export function getTheme(state, id) {
  const custom = (state && state.terminalThemes) || [];
  return (
    BUILTIN_THEMES.find((t) => t.id === id) ||
    custom.find((t) => t.id === id) ||
    BUILTIN_THEMES.find((t) => t.id === 'wh-dark')
  );
}

/**
 * Téma okna tabu: `tab.themeId` (vstavané/vlastné id), inak globálna predvolená.
 * Neznáme (napr. zmazané) id sa správa ako chýbajúce. Vracia existujúce objekty
 * (bez klonovania), aby sa `[theme]` efekt v TerminalView nespúšťal zbytočne.
 */
export function resolveTabTheme(state, tab) {
  const custom = (state && state.terminalThemes) || [];
  const id = tab && tab.themeId;
  const own = id && (BUILTIN_THEMES.find((t) => t.id === id) || custom.find((t) => t.id === id));
  return own || getTheme(state, state.settings && state.settings.terminalThemeId);
}

function parseHex(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
  if (!m) return null;
  return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
}

function toHex(rgb) {
  return `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
}

/** Zmieša farby `a` → `b` (`t`: 0 = a, 1 = b). Neplatný vstup vráti `a`. */
export function mixHex(a, b, t) {
  const ca = parseHex(a);
  const cb = parseHex(b);
  if (!ca || !cb) return a;
  const k = Math.max(0, Math.min(1, t));
  return toHex(ca.map((v, i) => v + (cb[i] - v) * k));
}

/** Predvolené farby diffu v chate (pozadie má alfa kanál). */
const CHAT_DIFF_DEFAULTS = {
  light: { addBg: '#2ea04329', addText: '#1a7f37', delBg: '#f8514924', delText: '#cf222e' },
  dark: { addBg: '#2ea04338', addText: '#7ee2a0', delBg: '#f8514933', delText: '#ff9a94' },
};

/** Farby diffu v chate: `theme.chatDiff`, inak predvolené podľa svetlosti témy. */
export function chatDiffColors(theme) {
  const fallback = CHAT_DIFF_DEFAULTS[theme && theme.appearance === 'light' ? 'light' : 'dark'];
  const c = (theme && theme.chatDiff) || {};
  return {
    addBg: c.addBg || fallback.addBg,
    addText: c.addText || fallback.addText,
    delBg: c.delBg || fallback.delBg,
    delText: c.delText || fallback.delText,
  };
}

/**
 * Téma terminálu → CSS premenné pre chatový pohľad. Chat nemá mriežku znakov, preto
 * z témy preberá pozadie a text, plochy a okraje dopočíta zmiešaním; akcent je modrá témy.
 */
export function chatThemeVars(theme) {
  const colors = (theme && theme.colors) || {};
  const bg = colors.background || '#ffffff';
  const fg = colors.foreground || '#1a1a1a';
  const accent = colors.blue || colors.cursor || '#0969da';
  const diff = chatDiffColors(theme);
  return {
    '--bg': bg,
    '--text': fg,
    '--text-muted': mixHex(bg, fg, 0.62),
    '--surface': mixHex(bg, fg, 0.07),
    '--surface-2': mixHex(bg, fg, 0.12),
    '--border': mixHex(bg, fg, 0.18),
    '--accent': accent,
    '--accent-text': readableText(accent) || '#ffffff',
    '--danger': colors.red || '#c4001f',
    '--chat-add': diff.addBg,
    '--chat-add-text': diff.addText,
    '--chat-del': diff.delBg,
    '--chat-del-text': diff.delText,
  };
}

/** Farby `/color` → ANSI kľúč témy (oranžová a ružová nemajú vlastný ANSI slot). */
const SESSION_ANSI = {
  red: 'brightRed',
  blue: 'brightBlue',
  green: 'brightGreen',
  yellow: 'brightYellow',
  purple: 'brightMagenta',
  orange: 'yellow',
  pink: 'magenta',
  cyan: 'brightCyan',
};

/** Farba názvu session z `/color` podľa palety témy (null, keď sa nedá). */
export function sessionColorHex(theme, name) {
  const key = SESSION_ANSI[String(name || '').toLowerCase()];
  return (key && theme && theme.colors && theme.colors[key]) || null;
}

/** Téma chatového pohľadu: `tab.chatThemeId`, inak téma okna tabu. Zmazaná téma
 * (id už neexistuje) sa správa ako „Ako okno“, nie ako globálna predvolená. */
export function resolveChatTheme(state, tab) {
  const id = tab && tab.chatThemeId;
  const custom = (state && state.terminalThemes) || [];
  const own = id && (BUILTIN_THEMES.find((t) => t.id === id) || custom.find((t) => t.id === id));
  return own || resolveTabTheme(state, tab);
}

/** Možnosti pre `new Terminal(...)`; `fontZoom` sa pripočíta k veľkosti písma (min 9). */
export function toXtermOptions(theme, fontZoom = 0) {
  const f = theme.font;
  return {
    theme: { ...theme.colors },
    fontFamily: f.family,
    fontSize: Math.max(9, f.size + (fontZoom || 0)),
    lineHeight: f.lineHeight,
    letterSpacing: f.letterSpacing,
    fontWeight: f.weight,
    fontWeightBold: f.weightBold,
    cursorStyle: theme.cursorStyle,
    cursorBlink: theme.cursorBlink,
    scrollback: 20000,
    allowProposedApi: true,
  };
}

// Ukážkový výstup pre náhľad témy (všetkých 16 farieb, tučné písmo, výpis à la claude).
const E = '\x1b[';
const colorRow = (base) =>
  Array.from({ length: 8 }, (_, i) => `${E}${base + i}m ${i} ${E}0m`).join('');
const fgRow = (base) =>
  Array.from({ length: 8 }, (_, i) => `${E}${base + i}m██${E}0m `).join('');

export const SAMPLE_ANSI = [
  `${E}1m${E}38;2;217;119;87m✻${E}0m ${E}1mWelcome to Claude Code${E}0m`,
  '',
  `${E}2m> Oprav chybu v prihlásení${E}0m`,
  '',
  `${E}1m●${E}0m Prečítam si ${E}36msrc/auth/login.js${E}0m a nájdem príčinu.`,
  `  ${E}2m⎿${E}0m  ${E}32m+ if (!user) return null;${E}0m`,
  `  ${E}2m⎿${E}0m  ${E}31m- return user.name;${E}0m`,
  `${E}33m⚠${E}0m ${E}1mTučné${E}0m, ${E}3mkurzíva${E}0m, ${E}4mpodčiarknuté${E}0m, ${E}34mhttps://example.com${E}0m`,
  '',
  `normal  ${fgRow(30)}`,
  `bright  ${fgRow(90)}`,
  `pozadie ${colorRow(40)}`,
  `        ${colorRow(100)}`,
  '',
].join('\r\n');
