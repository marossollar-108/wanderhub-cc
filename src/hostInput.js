/**
 * Ručne zadaná doména pre externý proxy. Backend porovnáva Host hlavičku presne
 * (case-insensitive), takže do state.json sa musí dostať kanonický tvar — inak
 * externý prístup potichu vráti 403.
 *
 * Štandardný port 443 sa z hadičky vynecháva (prehliadač ho v Host neposiela);
 * iný port sa ponecháva, lebo v Host hlavičke naozaj je.
 */

/** Bez schémy, používateľa, cesty, koncovej bodky a veľkých písmen; `:443` preč. */
export function normalizeHost(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//, '')
    .replace(/^[^/]*@/, '')
    .replace(/\/.*$/, '')
    .replace(/\.(?=:\d+$)/, '')
    .replace(/\.$/, '')
    .replace(/:443$/, '');
}

/** Doména = aspoň dve popisky; každý začína a končí písmenom/číslom, bez `..`.
 *  Voliteľne `:port` (1–65535) — vtedy sa v Host hlavičke posiela aj port. */
export function isValidHost(host) {
  if (!host || host.length > 259) return false;
  const m = /^([^:]+)(?::(\d{1,5}))?$/.exec(host);
  if (!m) return false;
  if (m[2] && (Number(m[2]) < 1 || Number(m[2]) > 65535)) return false;
  const labels = m[1].split('.');
  if (labels.length < 2) return false;
  return labels.every((l) => /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(l));
}
