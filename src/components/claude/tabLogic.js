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

export const ZOOM_MIN = -6;
export const ZOOM_MAX = 12;

export function newId(prefix) {
  return `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/** Členovia jednej skupiny musia byť v poli vedľa seba (v poradí prvého člena). */
export function normalizeGroups(list) {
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

/** Zloží nový stav z nového poľa tabov; skupiny bez členov zaniknú. */
export function withTabs(state, tabs, groups = state.groups) {
  const next = normalizeGroups(tabs);
  const used = new Set(next.map((t) => t.groupId).filter(Boolean));
  return { ...state, tabs: next, groups: groups.filter((g) => used.has(g.id)) };
}

/** Presun tabu pred/za cieľový tab; príslušnosť k skupine preberie od cieľa. */
export function moveTabNear(tabs, draggedId, targetId, side) {
  const dragged = tabs.find((t) => t.id === draggedId);
  const target = tabs.find((t) => t.id === targetId);
  if (!dragged || !target || draggedId === targetId) return tabs;
  const next = tabs.filter((t) => t.id !== draggedId);
  let idx = next.findIndex((t) => t.id === targetId);
  if (side === 'right') idx += 1;
  next.splice(idx, 0, { ...dragged, groupId: target.groupId || null });
  return next;
}

/** Tab ide na koniec skupiny (alebo na koniec zoznamu, ak groupId je null). */
export function moveTabToGroupEnd(tabs, tabId, groupId) {
  const dragged = tabs.find((t) => t.id === tabId);
  if (!dragged) return tabs;
  const next = tabs.filter((t) => t.id !== tabId);
  const moved = { ...dragged, groupId: groupId || null };
  if (!groupId) return [...next, moved];
  let last = -1;
  next.forEach((t, i) => {
    if (t.groupId === groupId) last = i;
  });
  next.splice(last + 1, 0, moved);
  return next;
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
