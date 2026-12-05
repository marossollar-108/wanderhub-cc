// Lomkové príkazy v chat vstupe: filter z `slash_commands` (init udalosť) a
// rozlíšenie interaktívnych príkazov, ktoré treba otvoriť v termináli.

/** Príkazy, ktoré v `-p` režime otvárajú interaktívnu obrazovku alebo picker. */
export const INTERACTIVE_SLASH = new Set([
  'config',
  'login',
  'resume',
  'permissions',
  'mcp',
  'agents',
  'hooks',
  'model',
  'output-style',
  'focus',
  'import',
  // UI príkazy novších verzií; keď sa objavia v init zozname, otvoria terminál
  'rewind',
  'add-dir',
  'ide',
  'statusline',
  'terminal-setup',
]);

export function isInteractiveSlash(name) {
  return INTERACTIVE_SLASH.has(String(name || '').toLowerCase());
}

/**
 * Príkazy začínajúce na `query` idú prvé, potom tie, ktoré ju obsahujú.
 * Vráti najviac `limit` mien.
 */
export function filterSlashCommands(all, query, limit = 12) {
  const q = String(query || '').toLowerCase();
  const names = (Array.isArray(all) ? all : []).filter((n) => typeof n === 'string' && n);
  const starts = names.filter((n) => n.toLowerCase().startsWith(q));
  const inside = names.filter((n) => !n.toLowerCase().startsWith(q) && n.toLowerCase().includes(q));
  return [...starts, ...inside].slice(0, Math.max(0, limit));
}
