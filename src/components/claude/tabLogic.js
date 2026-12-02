// Čistá logika okolo tabov a skupín (bez Reactu), aby ju dalo ľahko čítať.

export const TAB_COLORS = [
  { name: 'Predvolená', value: null },
  { name: 'Červená', value: '#EB002F' },
  { name: 'Oranžová', value: '#F97316' },
  { name: 'Žltá', value: '#EAB308' },
  { name: 'Zelená', value: '#10B981' },
  { name: 'Modrá', value: '#3B82F6' },
  { name: 'Fialová', value: '#A855F7' },
  { name: 'Ružová', value: '#EC4899' },
];

/** Farba tabu: vlastná, inak farba jeho skupiny, inak žiadna. */
export function tabColor(tab, group) {
  return tab.color || group?.color || null;
}

/**
 * Písmo na farebnom pozadí: čierne na svetlej farbe, biele na tmavej. Svetlosť podľa
 * vnímania oka (YIQ), nie WCAG – ten by dal čierne písmo aj na modrú a zelenú.
 */
export function readableText(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return null;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
  return (r * 299 + g * 587 + b * 114) / 1000 > 150 ? '#000000' : '#ffffff';
}

export const ZOOM_MIN = -6;
export const ZOOM_MAX = 12;

export function newId(prefix) {
  return `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * Pripnuté taby idú na začiatok (pred skupiny, nie sú v žiadnej skupine);
 * členovia jednej skupiny musia byť v poli vedľa seba (v poradí prvého člena).
 */
export function normalizeGroups(list) {
  const pinned = list.filter((t) => t.pinned).map((t) => (t.groupId ? { ...t, groupId: null } : t));
  return [...pinned, ...groupTogether(list.filter((t) => !t.pinned))];
}

function groupTogether(list) {
  const result = [];
  const placed = new Set();
  list.forEach((tab) => {
    if (placed.has(tab.id)) return;
    if (!tab.groupId) {
      result.push(tab);
      placed.add(tab.id);
      return;
    }
    list.forEach((member) => {
      if (member.groupId === tab.groupId && !placed.has(member.id)) {
        result.push(member);
        placed.add(member.id);
      }
    });
  });
  return result;
}

/** Zloží nový stav z nového poľa tabov; skupiny bez členov zaniknú, `split` sa upratá. */
export function withTabs(state, tabs = state.tabs, groups = state.groups) {
  const next = normalizeGroups(tabs);
  const used = new Set(next.map((t) => t.groupId).filter(Boolean));
  return { ...state, tabs: next, groups: groups.filter((g) => used.has(g.id)).map((g) => cleanSplit(g, next)) };
}

/**
 * `group.split` = taby skupiny zobrazené vedľa seba. Ostanú len taby, ktoré v skupine
 * ešte sú; pod dva sa „vedľa seba“ zruší (jeden tab je obyčajné zobrazenie).
 */
function cleanSplit(group, tabs) {
  if (!group.split) return group;
  const split = group.split.filter((id) => tabs.some((t) => t.id === id && t.groupId === group.id));
  if (split.length >= 2) return split.length === group.split.length ? group : { ...group, split };
  const { split: _dropped, ...rest } = group;
  return rest;
}

/** Zapne/vypne „vedľa seba“ pre celú skupinu (všetky jej taby). */
export function withGroupSplit(state, groupId, on) {
  const ids = state.tabs.filter((t) => t.groupId === groupId).map((t) => t.id);
  const groups = state.groups.map((g) => (g.id === groupId ? { ...g, split: on ? ids : [] } : g));
  return withTabs(state, state.tabs, groups);
}

/**
 * Pridá tab k zobrazeniu vedľa seba vo svojej skupine, alebo ho z neho vyberie.
 * Keď v zobrazení ešte nič nie je, pridá sa aj `partnerId` (aktívny tab), alebo ak nie je
 * v tej istej skupine, prvý iný tab skupiny – „vedľa seba“ s jedným tabom nemá zmysel.
 */
export function withTabSplit(state, tabId, on, partnerId = null) {
  const tab = state.tabs.find((t) => t.id === tabId);
  if (!tab?.groupId) return state;
  const mates = state.tabs.filter((t) => t.groupId === tab.groupId && t.id !== tabId);
  const partner = mates.find((t) => t.id === partnerId) || mates[0];
  const groups = state.groups.map((g) => {
    if (g.id !== tab.groupId) return g;
    const cur = (g.split || []).filter((id) => id !== tabId);
    if (!on) return { ...g, split: cur };
    const add = cur.length === 0 && partner ? [partner.id, tabId] : [tabId];
    return { ...g, split: [...cur, ...add] };
  });
  return withTabs(state, state.tabs, groups);
}

/**
 * Odkaz z terminálu: nový browser tab sa má ukázať vedľa zdrojového tabu.
 * Ak zdroj nie je v skupine, založí sa skupina (meno a farba zdroja) a oba taby do nej
 * patria; `split` obsahuje zdroj aj browser, takže `visiblePanes` vráti oba.
 */
export function withLinkSplit(state, sourceTabId, newTabId) {
  const source = state.tabs.find((t) => t.id === sourceTabId);
  if (!source) return state;
  let tabs = state.tabs;
  let groups = state.groups;
  let groupId = source.groupId;
  if (!groupId) {
    groupId = newId('grp');
    tabs = tabs.map((t) => (t.id === sourceTabId ? { ...t, groupId, pinned: false } : t));
    groups = [...groups, { id: groupId, name: source.label || 'Skupina', color: source.color || null, collapsed: false }];
  }
  tabs = tabs.map((t) => (t.id === newTabId ? { ...t, groupId, pinned: false } : t));
  groups = groups.map((g) => {
    if (g.id !== groupId) return g;
    const split = [...new Set([...(g.split || []), sourceTabId, newTabId])];
    return { ...g, split };
  });
  return withTabs({ ...state, groups }, tabs, groups);
}

/** Je tab súčasťou zobrazenia vedľa seba (v skupine s aspoň dvoma takými tabmi)? */
export function inSplit(groups, tab) {
  const g = tab?.groupId && groups.find((x) => x.id === tab.groupId);
  return Boolean(g?.split?.length >= 2 && g.split.includes(tab.id));
}

/**
 * Ktoré taby sú práve na obrazovke (zľava doprava): aktívny tab, a ak je
 * v zobrazení vedľa seba, všetky taby toho zobrazenia v poradí z lišty.
 */
export function visiblePanes(tabs, groups, activeId) {
  const active = tabs.find((t) => t.id === activeId);
  if (!active) return [];
  if (!inSplit(groups, active)) return [active.id];
  const split = groups.find((g) => g.id === active.groupId).split;
  return tabs.filter((t) => t.groupId === active.groupId && split.includes(t.id)).map((t) => t.id);
}

/** Presun tabu pred/za cieľový tab; príslušnosť k skupine preberie od cieľa. */
export function moveTabNear(tabs, draggedId, targetId, side) {
  const dragged = tabs.find((t) => t.id === draggedId);
  const target = tabs.find((t) => t.id === targetId);
  if (!dragged || !target || draggedId === targetId) return tabs;
  const next = tabs.filter((t) => t.id !== draggedId);
  let idx = next.findIndex((t) => t.id === targetId);
  if (side === 'right') idx += 1;
  // tab ťahaný medzi pripnuté sa pripne, medzi ostatné odopne
  next.splice(idx, 0, { ...dragged, groupId: target.groupId || null, pinned: Boolean(target.pinned) });
  return next;
}

/** Tab ide na koniec skupiny (alebo na koniec zoznamu, ak groupId je null). */
export function moveTabToGroupEnd(tabs, tabId, groupId) {
  const dragged = tabs.find((t) => t.id === tabId);
  if (!dragged) return tabs;
  const next = tabs.filter((t) => t.id !== tabId);
  const moved = { ...dragged, groupId: groupId || null, pinned: false };
  if (!groupId) return [...next, moved];
  let last = -1;
  next.forEach((t, i) => {
    if (t.groupId === groupId) last = i;
  });
  next.splice(last + 1, 0, moved);
  return next;
}

/** Pripne tab (na koniec pripnutých, vypadne zo skupiny) alebo ho odopne (hneď za pripnuté). */
export function withPinned(state, tabId, on) {
  const tab = state.tabs.find((t) => t.id === tabId);
  if (!tab || Boolean(tab.pinned) === on) return state;
  const rest = state.tabs.filter((t) => t.id !== tabId);
  const at = rest.filter((t) => t.pinned).length;
  rest.splice(at, 0, { ...tab, pinned: on, groupId: on ? null : tab.groupId });
  return withTabs(state, rest);
}

export function escapePath(p) {
  return p.replace(/ /g, '\\ ');
}

/** Obsah v bracketed paste (terminál ho nevykoná, len vloží). */
export function bracketed(text) {
  return `\x1b[200~${text}\x1b[201~`;
}

/** Label nového tabu zo spúšťača: meno (+ argumenty, ak sú). */
export function launcherTabLabel(name, args) {
  const a = (args || '').trim().replace(/\s+/g, ' ');
  return a ? `${name} ${a}` : name;
}

/** Nový tab zo spúšťača (`launcher` = položka z `launchers_list`). */
export function launcherTab(id, launcher, args, labelOverride) {
  const launcherArgs = (args || '').trim();
  return {
    id,
    label: (labelOverride || '').trim() || launcherTabLabel(launcher.name, launcherArgs),
    color: launcher.color || null,
    folder: '',
    groupId: null,
    sessionId: null,
    launcher: launcher.id,
    launcherArgs,
  };
}

/** Zapamätá tému okna pre priečinok (`folderThemes`); `null` = predvolená, kľúč zmizne. */
export function withFolderTheme(map, folder, themeId) {
  const next = { ...(map || {}) };
  if (themeId) next[folder || ''] = themeId;
  else delete next[folder || ''];
  return next;
}

/** Téma zapamätaná pre priečinok, len ak ešte existuje; inak `null` (predvolená). */
export function folderThemeFor(map, folder, themes) {
  const id = map?.[folder || ''];
  return id && themes.some((t) => t.id === id) ? id : null;
}

/** Dá sa tab zobraziť ako chat? Len bežná Claude session (nie prihlásenie, shell, spúšťač, prehliadač). */
export function canChat(tab) {
  return Boolean(tab) && !['login', 'shell', 'browser'].includes(tab.kind) && !tab.launcher;
}
