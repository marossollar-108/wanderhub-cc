// Či Claude v tabe práve pracuje. Claude Code si nastavuje titulok terminálu: počas práce
// začína točiacim sa znakom (◐ ◑ ◒ ◓), keď čaká na vstup, znakom ✳. Overené na 2.1.302.
// Výstup do terminálu ako signál nestačí, statusline sa prekresľuje aj pri nečinnosti.
// Pri otázke na povolenie je v titulku tiež ✳ (overené 20. 10. 2026), takže
// „pracoval a teraz stojí“ = čaká na používateľa – na odpoveď aj na povolenie.

const SPINNER = /^[◐◑◒◓]/;
const titles = new Map(); // tabId → posledný titulok
const worked = new Set(); // taby, v ktorých Claude od spustenia aspoň raz pracoval
const listeners = new Set();

export function setTabTitle(tabId, title) {
  const before = tabActivity(tabId);
  titles.set(tabId, title || '');
  if (isBusyTitle(title)) worked.add(tabId);
  if (tabActivity(tabId) !== before) listeners.forEach((l) => l());
}

/** Nová session v tabe (spustenie, reštart): ešte nič nerobila. */
export function forgetTab(tabId) {
  const before = tabActivity(tabId);
  titles.delete(tabId);
  worked.delete(tabId);
  if (before !== 'idle') listeners.forEach((l) => l());
}

/**
 * Stav tabu pre bodku v lište: `busy` (Claude pracuje), `waiting` (pracoval, teraz čaká
 * na odpoveď alebo povolenie), `idle` (od spustenia nič nerobil).
 */
export function tabActivity(tabId) {
  if (isBusyTitle(titles.get(tabId))) return 'busy';
  return worked.has(tabId) ? 'waiting' : 'idle';
}

/** Odber zmien stavu (pre React cez useSyncExternalStore); vráti odhlásenie. */
export function subscribeActivity(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

let version = 0;
subscribeActivity(() => {
  version += 1;
});
/** Mení sa pri každej zmene stavu niektorého tabu (snapshot pre useSyncExternalStore). */
export const activityVersion = () => version;

/** Pracuje Claude podľa titulku? (Čistá funkcia, kvôli testom.) */
export function isBusyTitle(title) {
  return SPINNER.test(title || '');
}

/** Id tabov, v ktorých Claude práve pracuje (aby lišta mohla napísať, ktorý to je). */
export function busyTabIds() {
  const ids = [];
  for (const [id, title] of titles) if (isBusyTitle(title)) ids.push(id);
  return ids;
}

/** Počet tabov, v ktorých Claude práve pracuje. */
export function busyTabCount() {
  return busyTabIds().length;
}
