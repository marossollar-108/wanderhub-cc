// Platforma a klávesové skratky. Synchrónne, aby to fungovalo už pri prvom keydowne.
// Tabuľka skratiek: docs/spec.md → Platformy → Linux (v2) → „Skratky podľa platformy“.

const nav = typeof navigator !== 'undefined' ? navigator : {};
const sig = `${nav.platform || ''} ${nav.userAgent || ''}`;

export const isMac = /Mac|iPhone|iPad/i.test(sig);
export const isLinux = !isMac && /Linux|X11/i.test(sig);

const lower = (e) => String(e.key || '').toLowerCase();
const digitOf = (e) => {
  const m = /^Digit([1-9])$/.exec(e.code || '');
  if (m) return Number(m[1]);
  return /^[1-9]$/.test(e.key || '') ? Number(e.key) : 0;
};

// Kláves Super (na klávesnici od Apple Cmd; cez NoMachine príde ako Super_L). WebKitGTK ho
// v `metaKey` nehlási spoľahlivo, preto si jeho stav pamätáme sami z keydown/keyup.
let superHeld = false;
const isSuperKey = (e) => /^(Meta|OS|Super|Hyper)$/.test(e.key || '') || /^(Meta|OS)(Left|Right)$/.test(e.code || '');

/** Zaznamená stisk/pustenie klávesu Super; volá sa pre každý keydown/keyup (aj v testoch). */
export function trackSuperKey(e) {
  if (e.type === 'blur') superHeld = false;
  else if (isSuperKey(e)) superHeld = e.type === 'keydown';
}

if (isLinux && typeof window !== 'undefined') {
  window.addEventListener('keydown', trackSuperKey, true);
  window.addEventListener('keyup', trackSuperKey, true);
  window.addEventListener('blur', trackSuperKey);
}

/** Je stlačený Cmd (Linux: Super) bez Ctrl a Alt? */
export const cmdHeld = (e) => (e.metaKey || superHeld) && !e.ctrlKey && !e.altKey;

/** Číslo tabu 1…9, ktoré udalosť prepína (0 = nič). */
function macTabIndex(e) {
  return /^[1-9]$/.test(lower(e)) ? Number(lower(e)) : 0;
}

const mac = {
  _mod: (e) => e.metaKey && !e.ctrlKey && !e.altKey,
  newTab: (e) => mac._mod(e) && lower(e) === 't',
  closeTab: (e) => mac._mod(e) && lower(e) === 'w',
  tabIndex: (e) => (mac._mod(e) ? macTabIndex(e) : 0),
  zoomIn: (e) => mac._mod(e) && (lower(e) === '=' || lower(e) === '+'),
  zoomOut: (e) => mac._mod(e) && lower(e) === '-',
  zoomReset: (e) => mac._mod(e) && lower(e) === '0',
  copy: (e) => mac._mod(e) && lower(e) === 'c',
  paste: (e) => mac._mod(e) && lower(e) === 'v',
  quit: (e) => mac._mod(e) && lower(e) === 'q',
};

const linux = {
  _cs: (e) => e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey,
  _c: (e) => e.ctrlKey && !e.altKey && !e.metaKey,
  newTab: (e) => linux._cs(e) && lower(e) === 't',
  closeTab: (e) => linux._cs(e) && lower(e) === 'w',
  tabIndex: (e) => (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey ? digitOf(e) : 0),
  // Ctrl+= (na väčšine rozložení je „+“ so Shiftom, preto Shift pri '+' povolíme)
  zoomIn: (e) => linux._c(e) && ((!e.shiftKey && e.key === '=') || e.key === '+'),
  zoomOut: (e) => linux._c(e) && !e.shiftKey && (e.key === '-' || e.key === '_'),
  zoomReset: (e) => linux._c(e) && !e.shiftKey && e.key === '0',
  // Cmd+C / Cmd+V ako na Macu (Cmd = Super) aj Ctrl+Shift+C / Ctrl+Shift+V
  copy: (e) => (linux._cs(e) || cmdHeld(e)) && lower(e) === 'c',
  paste: (e) => (linux._cs(e) || cmdHeld(e)) && lower(e) === 'v',
  quit: (e) => linux._cs(e) && lower(e) === 'q',
};

const ACTIONS = {
  newTab: 'newTab',
  closeTab: 'closeTab',
  zoomIn: 'zoomIn',
  zoomOut: 'zoomOut',
  zoomReset: 'zoomReset',
  copy: 'copy',
  paste: 'paste',
  quit: 'quit',
};

/**
 * Zodpovedá udalosť skratke `action` na danej platforme?
 * `switchTab` s `n` (1…9) kontroluje konkrétny tab, bez `n` ktorýkoľvek.
 * `plat` je 'mac' | 'linux' (predvolene zistená platforma).
 */
export function matchShortcut(e, action, n, plat = isMac ? 'mac' : isLinux ? 'linux' : 'mac') {
  const t = plat === 'linux' ? linux : mac;
  if (action === 'switchTab') {
    const i = t.tabIndex(e);
    return n == null ? i > 0 : i === n;
  }
  return ACTIONS[action] ? t[action](e) : false;
}

/** Číslo tabu (1…9), ktoré udalosť prepína, inak 0. */
export function tabShortcutIndex(e, plat = isMac ? 'mac' : isLinux ? 'linux' : 'mac') {
  return (plat === 'linux' ? linux : mac).tabIndex(e);
}

/** Text skratky do tooltipov a nápoved. */
export function shortcutLabel(action, plat = isMac ? 'mac' : isLinux ? 'linux' : 'mac') {
  const L = plat === 'linux';
  switch (action) {
    case 'newTab': return L ? 'Ctrl+Shift+T' : 'Cmd+T';
    case 'closeTab': return L ? 'Ctrl+Shift+W' : 'Cmd+W';
    case 'copy': return L ? 'Cmd+C / Ctrl+Shift+C' : 'Cmd+C';
    case 'paste': return L ? 'Cmd+V / Ctrl+Shift+V' : 'Cmd+V';
    case 'quit': return L ? 'Ctrl+Shift+Q' : 'Cmd+Q';
    default: return '';
  }
}
