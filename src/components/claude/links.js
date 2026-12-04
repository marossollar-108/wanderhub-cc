/**
 * Rozpoznanie URL v texte chatu: buď má schému (`https://…`), alebo je to
 * doména s rozpoznanou TLD. Zoznam TLD je zámerne krátky — má chytiť adresy,
 * ktoré ľudia píšu, nie každé slovo s bodkou (`0.1.29`, `remote-domains.md`,
 * `WanderHUB CC.app`).
 */
const TLDS = [
  'com',
  'sk',
  'tech',
  'app',
  'io',
  'org',
  'net',
  'dev',
  'ai',
  'co',
  'eu',
  'cz',
  'me',
  'tv',
  'cloud',
  'xyz',
  'info',
  'online',
  'site',
  'store',
  'shop',
  'blog',
  'pro',
  'live',
  'news',
  'media',
  'studio',
  'design',
  'finance',
  'bank',
];

const LABEL = '[a-z0-9](?:[a-z0-9-]*[a-z0-9])?';
/** Doména vrátane voliteľného portu; používa sa v regexe Markdownu. */
// `example.com.au` / `example.co.uk` sa nesmú chytiť ako `example.com` / `example.co`
export const BARE_HOST = `(?:${LABEL}\\.)+(?:${TLDS.join('|')})(?![a-z0-9-])(?!\\.[a-z0-9-])(?::\\d{1,5})?`;
/** Doména + voliteľná cesta. Koncová bodka/čiarka ostáva mimo odkazu. */
export const BARE_URL = `${BARE_HOST}(?:\\/[^\\s<>()]*[^\\s<>().,;:!?'"])?`;

const HOST_ONLY = new RegExp(`^${BARE_HOST}(?:\\/[^\\s]*)?$`, 'i');
const SCHEME = /^https?:\/\/[^\s]+$/i;

/**
 * Doména bez schémy. Veľké písmená v hostiteľovi neberieme — `CC.app` je
 * takmer vždy súbor, nie adresa.
 */
export function bareHref(value) {
  const t = String(value || '').trim();
  if (!t || !HOST_ONLY.test(t)) return null;
  const host = t.split('/')[0].split(':')[0];
  if (host !== host.toLowerCase()) return null;
  return `https://${t}`;
}

/** `https://…` alebo doména s rozpoznanou TLD; inak `null`. */
export function hrefFor(value) {
  // koncová interpunkcia patrí vete, nie adrese
  const t = String(value || '').trim().replace(/[.,;:!?]+$/, '');
  if (!t) return null;
  if (SCHEME.test(t)) return t;
  return bareHref(t);
}
