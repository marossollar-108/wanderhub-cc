// Pomocné funkcie pre sheet „Vývoj“: farby repozitárov, typ commitu, deň a čas.

export const REPO_PALETTE = [
  '#EB002F',
  '#3D7EFF',
  '#2DBE7A',
  '#C77DFF',
  '#FFB020',
  '#00B8D9',
  '#FF7043',
  '#8BC34A',
  '#7E57C2',
  '#26A69A',
];

const HEX = /^#[0-9a-f]{6}$/i;

/** Farba repozitára z nastavenia; inak stabilná farba z palety podľa mena. */
export function repoColor(fullName, colors = {}) {
  const custom = colors && colors[fullName];
  if (typeof custom === 'string' && HEX.test(custom)) return custom;
  let h = 0;
  for (const ch of String(fullName || '')) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  return REPO_PALETTE[h % REPO_PALETTE.length];
}

const TYPES = [
  [/^feat(\(|:|\s|$)/i, 'Nové', 'feat'],
  [/^fix(\(|:|\s|$)/i, 'Oprava', 'fix'],
  [/^chore(\(|:|\s|$)/i, 'Údržba', 'chore'],
  [/^docs?(\(|:|\s|$)/i, 'Dokumentácia', 'docs'],
  [/^refactor(\(|:|\s|$)/i, 'Refaktor', 'refactor'],
  [/^tests?(\(|:|\s|$)/i, 'Testy', 'test'],
  [/^perf(\(|:|\s|$)/i, 'Výkon', 'perf'],
  [/^ci(\(|:|\s|$)/i, 'CI', 'ci'],
  [/^build(\(|:|\s|$)/i, 'Build', 'build'],
  [/^style(\(|:|\s|$)/i, 'Štýl', 'style'],
  [/^revert(\(|:|\s|$)/i, 'Revert', 'revert'],
];

/** Typ z konvenčného prefixu (`feat:`, `fix:`, …); inak „Zmena“. */
export function commitType(title) {
  const t = String(title || '').trim();
  for (const [re, label, kind] of TYPES) {
    if (re.test(t)) return { label, kind };
  }
  return { label: 'Zmena', kind: 'other' };
}

export function shortRepo(fullName) {
  const parts = String(fullName || '').split('/');
  return parts[parts.length - 1] || '';
}

/** Lokálny deň (RRRR-MM-DD) pre zoskupenie. */
export function dayKey(date) {
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function dayLabel(date) {
  const d = new Date(date);
  return `${d.getDate()}. ${d.getMonth() + 1}. ${d.getFullYear()}`;
}

/** Commity po dňoch: Dnes / Včera / dátum, v poradí, v akom prišli (už zoradené). */
export function groupByDay(commits, now = new Date()) {
  const today = dayKey(now.toISOString());
  const y = new Date(now);
  y.setDate(y.getDate() - 1);
  const yesterday = dayKey(y.toISOString());
  const groups = [];
  const byKey = new Map();
  for (const c of commits || []) {
    const key = dayKey(c.date);
    if (!key) continue;
    if (!byKey.has(key)) {
      const group = {
        key,
        label: key === today ? 'Dnes' : key === yesterday ? 'Včera' : dayLabel(c.date),
        items: [],
      };
      byKey.set(key, group);
      groups.push(group);
    }
    byKey.get(key).items.push(c);
  }
  return groups;
}

export function relativeTime(date, now = Date.now()) {
  const t = new Date(date).getTime();
  if (!Number.isFinite(t)) return '';
  const diff = Math.max(0, now - t) / 1000;
  if (diff < 60) return 'práve teraz';
  if (diff < 3600) return `pred ${Math.floor(diff / 60)} min`;
  if (diff < 86400) return `pred ${Math.floor(diff / 3600)} h`;
  if (diff < 604800) return `pred ${Math.floor(diff / 86400)} d`;
  const d = new Date(date);
  return `${d.getDate()}. ${d.getMonth() + 1}.`;
}

/** Rozdelí text na časti s/bez zhody pre `<mark>` vo výsledkoch hľadania. */
export function highlightParts(text, query) {
  const src = String(text || '');
  const q = String(query || '').trim();
  if (!q) return [{ text: src, hit: false }];
  const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
  const out = [];
  let last = 0;
  for (const m of src.matchAll(re)) {
    if (m.index > last) out.push({ text: src.slice(last, m.index), hit: false });
    out.push({ text: m[0], hit: true });
    last = m.index + m[0].length;
  }
  if (last < src.length) out.push({ text: src.slice(last), hit: false });
  return out;
}
