import { useRef, useState, useSyncExternalStore } from 'react';
import ContextMenu from './ContextMenu.jsx';
import InlineInput from './InlineInput.jsx';
import { shortcutLabel } from '../../platform.js';
import { canChat, inSplit, readableText, tabColor } from './tabLogic.js';
import { activityVersion, subscribeActivity, tabActivity } from './activity.js';

// bodka v tabe: zelená = Claude pracuje, červená = čaká na teba, sivá = nič nebeží ani nečaká
const DOT_TITLES = {
  busy: 'Claude pracuje',
  waiting: 'Čaká na tvoju odpoveď alebo povolenie',
  idle: 'Nič nebeží ani nečaká',
  off: 'Session nebeží',
};

const DRAG_THRESHOLD = 5;

/**
 * Lišta tabov a skupín (renderuje sa portálom do #topbar-center).
 * Ťahanie je na pointer eventoch, nie HTML5 drag&drop – okno má zapnutý
 * dragDropEnabled (kvôli pusteniu súborov) a ten HTML5 DnD v webview kazí.
 */
export default function TabBar({ tabs, groups, activeId, runtime, actions, themes = [], remoteClients = {} }) {
  const [editingTab, setEditingTab] = useState(null);
  const [editingGroup, setEditingGroup] = useState(null);
  const [menu, setMenu] = useState(null);
  const [drag, setDrag] = useState(null); // { id, over: {kind, id, side} | null }
  const dragRef = useRef(null);
  useSyncExternalStore(subscribeActivity, activityVersion); // prekresli pri zmene stavu bodiek
  const suppressClickRef = useRef(false);

  const groupById = (id) => groups.find((g) => g.id === id);

  // --- ťahanie ---
  const findOver = (ev, draggedId) => {
    const el = document.elementFromPoint(ev.clientX, ev.clientY);
    if (!el) return null;
    const tabEl = el.closest('[data-tab-id][data-droppable]');
    if (tabEl && tabEl.dataset.tabId !== draggedId) {
      const r = tabEl.getBoundingClientRect();
      return { kind: 'tab', id: tabEl.dataset.tabId, side: ev.clientX < r.left + r.width / 2 ? 'left' : 'right' };
    }
    const groupEl = el.closest('[data-group-id]');
    if (groupEl) return { kind: 'group', id: groupEl.dataset.groupId };
    if (el.closest('.claude-tabbar') && !tabEl) return { kind: 'end' };
    return null;
  };

  const onTabPointerDown = (e, tab) => {
    if (e.button !== 0 || tab.kind === 'login') return;
    if (e.target.closest('.claude-tab-close') || editingTab === tab.id) return;
    const state = { id: tab.id, x: e.clientX, y: e.clientY, started: false, over: null };
    dragRef.current = state;

    const move = (ev) => {
      if (!state.started) {
        if (Math.hypot(ev.clientX - state.x, ev.clientY - state.y) < DRAG_THRESHOLD) return;
        state.started = true;
      }
      state.over = findOver(ev, state.id);
      setDrag({ id: state.id, over: state.over });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      dragRef.current = null;
      if (!state.started) return;
      // klik, ktorý by po pustení vznikol, nesmie tab aktivovať
      suppressClickRef.current = true;
      setTimeout(() => {
        suppressClickRef.current = false;
      }, 0);
      setDrag(null);
      const o = state.over;
      if (!o) return;
      if (o.kind === 'tab') actions.moveTab(state.id, o.id, o.side);
      else if (o.kind === 'group') actions.dropOnGroup(state.id, o.id);
      else actions.dropToEnd(state.id);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  // --- menu ---
  const openTabMenu = (e, tab) => {
    e.preventDefault();
    const items = [
      { type: 'title', label: 'Farba' },
      { type: 'colors', value: tab.color, onPick: (c) => actions.setTabColor(tab.id, c) },
    ];
    if (tab.kind !== 'login') {
      // prehliadač nemá terminálovú tému
      if (tab.kind !== 'browser') {
        items.push(
          { type: 'sep' },
          { type: 'title', label: 'Téma okna' },
          { label: 'Predvolená', checked: !tab.themeId || !themes.some((th) => th.id === tab.themeId), onClick: () => actions.setTabTheme(tab.id, null) },
        );
        const hasOwn = themes.some((th) => th.id === tab.themeId); // neznáme id = predvolená
        themes.forEach((th) =>
          items.push({
            label: th.name,
            swatch: th.colors.background,
            checked: hasOwn && th.id === tab.themeId,
            onClick: () => actions.setTabTheme(tab.id, th.id),
          }),
        );
        // chat môže mať vlastnú tému — inak dedí tému okna
        if (canChat(tab)) {
          items.push(
            { type: 'sep' },
            { type: 'title', label: 'Téma chatu' },
            {
              label: 'Ako okno',
              checked: !tab.chatThemeId || !themes.some((th) => th.id === tab.chatThemeId),
              onClick: () => actions.setTabChatTheme(tab.id, null),
            },
          );
          themes.forEach((th) =>
            items.push({
              label: th.name,
              swatch: th.colors.background,
              checked: tab.chatThemeId === th.id,
              onClick: () => actions.setTabChatTheme(tab.id, th.id),
            }),
          );
        }
      }
      items.push(
        { type: 'sep' },
        tab.pinned
          ? { label: 'Odopnúť', onClick: () => actions.pinTab(tab.id, false) }
          : { label: 'Pripnúť vľavo', onClick: () => actions.pinTab(tab.id, true) },
      );
      if (tab.groupId && tabs.filter((t) => t.groupId === tab.groupId).length > 1) {
        const on = inSplit(groups, tab);
        items.push({ label: 'Zobraziť vedľa seba', checked: on, onClick: () => actions.splitTab(tab.id, !on) });
      }
      items.push({ type: 'sep' }, { type: 'title', label: 'Skupina' });
      groups
        .filter((g) => g.id !== tab.groupId)
        .forEach((g) => items.push({ label: `Presunúť do: ${g.name}`, onClick: () => actions.assignGroup(tab.id, g.id) }));
      items.push({
        label: 'Nová skupina…',
        onClick: () => setEditingGroup(actions.newGroupFromTab(tab.id)),
      });
      if (tab.groupId) items.push({ label: 'Vybrať zo skupiny', onClick: () => actions.assignGroup(tab.id, null) });
    }
    if (canChat(tab)) {
      items.push(
        { type: 'sep' },
        { type: 'title', label: 'Zobrazenie' },
        { label: 'Terminál', checked: tab.view !== 'chat', onClick: () => actions.setTabView(tab.id, 'terminal') },
        { label: 'Chat (prototyp)', checked: tab.view === 'chat', onClick: () => actions.setTabView(tab.id, 'chat') },
      );
    }
    if (tab.launcher) items.push({ type: 'sep' }, { label: 'Upraviť argumenty…', onClick: () => actions.editLauncherArgs(tab.id) });
    items.push(
      { type: 'sep' },
      { label: 'Premenovať', onClick: () => setEditingTab(tab.id) },
      { label: 'Zavrieť', danger: true, onClick: () => actions.close(tab.id) },
    );
    setMenu({ x: e.clientX, y: e.clientY, items });
  };

  const openGroupMenu = (e, group) => {
    e.preventDefault();
    const split = group.split?.length >= 2;
    const size = tabs.filter((t) => t.groupId === group.id).length;
    setMenu({
      x: e.clientX,
      y: e.clientY,
      items: [
        ...(split || size > 1
          ? [
              split
                ? { label: 'Zrušiť zobrazenie vedľa seba', onClick: () => actions.splitGroup(group.id, false) }
                : { label: 'Zobraziť celú skupinu vedľa seba', onClick: () => actions.splitGroup(group.id, true) },
              { type: 'sep' },
            ]
          : []),
        { label: 'Premenovať', onClick: () => setEditingGroup(group.id) },
        { type: 'title', label: 'Farba' },
        { type: 'colors', value: group.color, onPick: (c) => actions.setGroupColor(group.id, c) },
        { type: 'sep' },
        { label: group.collapsed ? 'Rozbaliť' : 'Zbaliť', onClick: () => actions.toggleGroup(group.id) },
        { label: 'Rozpustiť skupinu', danger: true, onClick: () => actions.dissolveGroup(group.id) },
      ],
    });
  };

  // --- poradie prvkov: hlavička skupiny, potom jej taby (ak nie je zbalená) ---
  const items = [];
  const seenGroups = new Set();
  tabs.forEach((t) => {
    const g = t.groupId ? groupById(t.groupId) : null;
    if (g && !seenGroups.has(g.id)) {
      seenGroups.add(g.id);
      items.push({ type: 'group', group: g, count: tabs.filter((x) => x.groupId === g.id).length });
    }
    if (g?.collapsed) return;
    items.push({ type: 'tab', tab: t, group: g });
  });

  const overClass = (kind, id) => {
    const o = drag?.over;
    if (!o || o.kind !== kind || o.id !== id) return '';
    return kind === 'tab' ? ` drop-${o.side}` : ' drop-in';
  };

  return (
    <div className={`claude-tabbar${drag?.over?.kind === 'end' ? ' drop-end' : ''}${drag ? ' dragging' : ''}`}>
      {items.map((it) => {
        if (it.type === 'group') {
          const g = it.group;
          return (
            <div
              key={`g-${g.id}`}
              data-group-id={g.id}
              className={`claude-group${g.collapsed ? ' collapsed' : ''}${g.split?.length >= 2 ? ' split' : ''}${overClass('group', g.id)}`}
              style={g.color ? { '--group': g.color } : undefined}
              onContextMenu={(e) => openGroupMenu(e, g)}
              onClick={() => editingGroup !== g.id && actions.toggleGroup(g.id)}
              onDoubleClick={() => setEditingGroup(g.id)}
              title="Klik zbalí/rozbalí, dvojklik premenuje"
            >
              <span className="claude-group-caret">{g.collapsed ? '▸' : '▾'}</span>
              {g.split?.length >= 2 && (
                <span className="claude-split-mark" title="Taby skupiny sa zobrazujú vedľa seba">
                  ▥
                </span>
              )}
              {editingGroup === g.id ? (
                <InlineInput
                  value={g.name}
                  onCommit={(v) => {
                    actions.renameGroup(g.id, v);
                    setEditingGroup(null);
                  }}
                  onCancel={() => setEditingGroup(null)}
                />
              ) : (
                <span className="claude-group-name">{g.name}</span>
              )}
              {g.collapsed && <span className="claude-group-count">{it.count}</span>}
            </div>
          );
        }
        const t = it.tab;
        const split = inSplit(groups, t);
        const lastPinned = t.pinned && !tabs[tabs.indexOf(t) + 1]?.pinned;
        // shell nemá titulky ako Claude – bodka hovorí len to, či PTY beží
        const running = runtime[t.id]?.status === 'running';
        const dotState = t.kind === 'shell' ? (running ? 'idle' : 'off') : running ? tabActivity(t.id) : 'off';
        // celý tab vo farbe (vlastnej, inak skupiny), písmo čierne alebo biele podľa farby
        const color = tabColor(t, it.group);
        const style = {};
        if (color) {
          style['--tab'] = color;
          style['--tab-text'] = readableText(color);
        }
        if (it.group?.color) style['--group'] = it.group.color;
        return (
          <div
            key={t.id}
            data-tab-id={t.id}
            data-droppable={t.kind === 'login' ? undefined : ''}
            className={
              `claude-tab${t.id === activeId ? ' active' : ''}${it.group ? ' in-group' : ''}` +
              `${color ? ' colored' : ''}${t.pinned ? ' pinned' : ''}${lastPinned ? ' last-pinned' : ''}` +
              `${split ? ' split' : ''}${drag?.id === t.id ? ' dragging' : ''}${overClass('tab', t.id)}`
            }
            style={style}
            onPointerDown={(e) => onTabPointerDown(e, t)}
            onClick={() => !suppressClickRef.current && actions.select(t.id)}
            onDoubleClick={() => setEditingTab(t.id)}
            onContextMenu={(e) => openTabMenu(e, t)}
          >
            <span className={`claude-dot ${dotState}`} title={DOT_TITLES[dotState]} />
            {editingTab === t.id ? (
              <InlineInput
                value={t.label}
                onCommit={(v) => {
                  actions.renameTab(t.id, v);
                  setEditingTab(null);
                }}
                onCancel={() => setEditingTab(null)}
              />
            ) : (
              <span className="claude-tab-label">
                {t.pinned && (
                  <span className="claude-tab-pin" title="Pripnutý tab">
                    📌{' '}
                  </span>
                )}
                {split && (
                  <span className="claude-split-mark" title="Zobrazuje sa vedľa seba s ďalšími tabmi skupiny">
                    ▥{' '}
                  </span>
                )}
                {t.launcher && (
                  <span className="claude-tab-launcher" title={`Spúšťač: ${t.launcher}${t.launcherArgs ? ` ${t.launcherArgs}` : ''}`}>
                    ▸{' '}
                  </span>
                )}
                {t.kind === 'shell' && (
                  <span className="claude-tab-shell" title="Čistý terminál">
                    {'>_ '}
                  </span>
                )}
                {t.kind === 'browser' && (
                  <span className="claude-tab-browser" title="Vstavaný prehliadač">
                    {'◎ '}
                  </span>
                )}
                {(remoteClients[t.id] || 0) > 0 && (
                  <span
                    className="claude-tab-remote"
                    title={`Telefón je pripojený k tomuto tabu (${remoteClients[t.id]})`}
                  >
                    📱{' '}
                  </span>
                )}
                {t.label}
              </span>
            )}
            <button
              className="claude-tab-close"
              title={`Zavrieť (${shortcutLabel('closeTab')})`}
              aria-label="Zavrieť tab"
              onClick={(e) => {
                e.stopPropagation();
                actions.close(t.id);
              }}
            >
              ×
            </button>
          </div>
        );
      })}
      <button className="claude-tab-new" title={`Nový tab (${shortcutLabel('newTab')})`} aria-label="Nový tab" onClick={actions.newTab}>
        +
      </button>
      <button
        className="claude-tab-new"
        title="Nový prehliadač"
        aria-label="Nový prehliadač"
        onMouseDown={(e) => e.preventDefault()}
        onClick={actions.newBrowser}
      >
        ◎
      </button>
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
    </div>
  );
}

/**
 * Veľkosť písma vo všetkých vláknach (settings.fontZoom, ukladá sa, platí aj pre nové).
 * To isté robia skratky zoomu; rozsah stráži `changeZoom` v ClaudePanel.
 */
export function FontZoom({ zoom, onSmaller, onBigger }) {
  const label = zoom === 0 ? 'Veľkosť písma: predvolená' : `Veľkosť písma: ${zoom > 0 ? '+' : ''}${zoom}`;
  return (
    <div className="claude-zoom" title={label}>
      <button className="claude-zoom-btn" aria-label="Menšie písmo" onClick={onSmaller}>
        A−
      </button>
      <button className="claude-zoom-btn big" aria-label="Väčšie písmo" onClick={onBigger}>
        A+
      </button>
    </div>
  );
}
