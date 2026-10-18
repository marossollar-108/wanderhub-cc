// Či Claude v tabe práve pracuje. Claude Code si nastavuje titulok terminálu: počas práce
// začína točiacim sa znakom (◐ ◑ ◒ ◓), keď čaká na vstup, znakom ✳. Overené na 2.1.302.
// Výstup do terminálu ako signál nestačí, statusline sa prekresľuje aj pri nečinnosti.

const SPINNER = /^[◐◑◒◓]/;
const titles = new Map(); // tabId → posledný titulok

export function setTabTitle(tabId, title) {
  titles.set(tabId, title || '');
}

export function forgetTab(tabId) {
  titles.delete(tabId);
}

/** Pracuje Claude podľa titulku? (Čistá funkcia, kvôli testom.) */
export function isBusyTitle(title) {
  return SPINNER.test(title || '');
}

/** Počet tabov, v ktorých Claude práve pracuje. */
export function busyTabCount() {
  let n = 0;
  for (const t of titles.values()) if (isBusyTitle(t)) n += 1;
  return n;
}
