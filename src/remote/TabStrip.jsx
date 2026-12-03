import { Fragment, useEffect, useRef } from 'react';

/**
 * Záložky ako na desktope — zobrazujú sa len v širokom režime PWA (počítač,
 * tablet na šírku). Na telefóne ostáva zoznam sessionov tak ako doteraz.
 * Poradie je rovnaké ako v zozname: pripnuté, potom skupiny, potom ostatné.
 */
export default function TabStrip({ tabs = [], groups = [], activeId, onSelect }) {
  const listRef = useRef(null);

  const pinned = tabs.filter((t) => t.pinned);
  const rest = tabs.filter((t) => !t.pinned);
  const groupIds = new Set(groups.map((g) => g.id));
  const grouped = groups
    .map((group) => ({ group, tabs: rest.filter((t) => t.groupId === group.id) }))
    .filter((it) => it.tabs.length > 0);
  const loose = rest.filter((t) => !t.groupId || !groupIds.has(t.groupId));

  // aktívny tab sa má posunúť do viditeľnej časti lišty
  useEffect(() => {
    if (!activeId) return;
    const el = [...(listRef.current?.querySelectorAll('[data-tab-id]') || [])].find(
      (n) => n.dataset.tabId === activeId,
    );
    el?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [activeId, tabs.length]);

  if (tabs.length === 0) return null;

  const chip = (t) => (
    <button
      key={t.id}
      type="button"
      role="tab"
      aria-selected={t.id === activeId}
      data-tab-id={t.id}
      className={`rm-tabchip${t.id === activeId ? ' active' : ''}`}
      style={t.color ? { '--tab': t.color } : undefined}
      onClick={() => onSelect(t)}
      title={`${t.label} · ${t.running ? (t.view === 'chat' ? 'chat' : 'terminál') : 'session nebeží'}`}
    >
      <span className="rm-tabchip-bar" aria-hidden="true" />
      {t.pinned && (
        <span className="rm-tabchip-pin" aria-hidden="true">
          📌
        </span>
      )}
      <span className="rm-tabchip-label">{t.label}</span>
      <span className={`rm-act ${t.running ? t.activity : 'stopped'}`} aria-hidden="true" />
    </button>
  );

  return (
    <div className="rm-tabs" role="tablist" aria-label="Taby" ref={listRef}>
      {pinned.map(chip)}
      {grouped.map(({ group, tabs: gt }) => (
        <Fragment key={`g-${group.id}`}>
          <span className="rm-tabgroup" style={group.color ? { color: group.color } : undefined}>
            {group.name}
          </span>
          {gt.map(chip)}
        </Fragment>
      ))}
      {loose.map(chip)}
    </div>
  );
}
