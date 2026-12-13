import test from 'node:test';
import assert from 'node:assert/strict';
import { launcherTabLabel, launcherTab, withFolderTheme, folderThemeFor } from './tabLogic.js';

test('label spúšťača: meno, prípadne s argumentmi', () => {
  assert.equal(launcherTabLabel('my-project', ''), 'my-project');
  assert.equal(launcherTabLabel('my-project', undefined), 'my-project');
  assert.equal(launcherTabLabel('work', '  docs   api '), 'work docs api');
});

test('tab zo spúšťača', () => {
  const t = launcherTab('t1', { id: 'work', name: 'my-project', color: '#7AA2F7' }, ' docs ');
  assert.equal(t.label, 'my-project docs');
  assert.equal(t.color, '#7AA2F7');
  assert.equal(t.launcher, 'work');
  assert.equal(t.launcherArgs, 'docs');
  assert.equal(t.folder, '');
  assert.equal(t.sessionId, null);
  assert.equal(launcherTab('t2', { id: 'x', name: 'X' }, '').color, null);
});

test('téma okna zapamätaná pre priečinok', () => {
  const m = withFolderTheme({ 'my-project': 'dracula' }, 'my-project', 'homebrew');
  assert.deepEqual(m, { 'my-project': 'homebrew' });
  assert.deepEqual(withFolderTheme(m, '', 'wh-light'), { 'my-project': 'homebrew', '': 'wh-light' });
  assert.deepEqual(withFolderTheme(m, 'my-project', null), {});
  assert.deepEqual(withFolderTheme(undefined, 'x', 'dracula'), { x: 'dracula' });
});

test('zapamätaná téma priečinka platí len, kým téma existuje', () => {
  const themes = [{ id: 'homebrew' }, { id: 'wh-dark' }];
  assert.equal(folderThemeFor({ 'my-project': 'homebrew' }, 'my-project', themes), 'homebrew');
  assert.equal(folderThemeFor({ 'my-project': 'zmazana' }, 'my-project', themes), null);
  assert.equal(folderThemeFor({}, 'my-project', themes), null);
  assert.equal(folderThemeFor(undefined, '', themes), null);
});

test('vedľa seba: celá skupina, výber tabu, upratanie', async () => {
  const { withGroupSplit, withTabSplit, visiblePanes, inSplit, withTabs } = await import('./tabLogic.js');
  const base = {
    tabs: [
      { id: 'a', groupId: 'g' },
      { id: 'b', groupId: 'g' },
      { id: 'c', groupId: 'g' },
      { id: 'x', groupId: null },
    ],
    groups: [{ id: 'g', name: 'G' }],
  };
  let s = withGroupSplit(base, 'g', true);
  assert.deepEqual(s.groups[0].split, ['a', 'b', 'c']);
  assert.deepEqual(visiblePanes(s.tabs, s.groups, 'b'), ['a', 'b', 'c']);
  assert.deepEqual(visiblePanes(s.tabs, s.groups, 'x'), ['x']);

  // vypnutý tab sa zobrazí sám na celé okno, ostatné ostanú vedľa seba
  s = withTabSplit(s, 'b', false);
  assert.deepEqual(visiblePanes(s.tabs, s.groups, 'b'), ['b']);
  assert.deepEqual(visiblePanes(s.tabs, s.groups, 'c'), ['a', 'c']);
  assert.equal(inSplit(s.groups, s.tabs[1]), false);

  // pod dva taby sa zobrazenie zruší
  s = withTabSplit(s, 'c', false);
  assert.equal(s.groups[0].split, undefined);
  assert.deepEqual(visiblePanes(s.tabs, s.groups, 'a'), ['a']);

  // opätovné zapnutie tabu, poradie podľa lišty
  s = withTabSplit(s, 'c', true, 'a');
  assert.deepEqual(visiblePanes(s.tabs, s.groups, 'c'), ['a', 'c']);
  s = withTabSplit(s, 'b', true, 'a');
  assert.deepEqual(visiblePanes(s.tabs, s.groups, 'a'), ['a', 'b', 'c']);

  // tab vybratý zo skupiny vypadne aj zo zobrazenia
  s = withTabs(s, s.tabs.map((t) => (t.id === 'a' ? { ...t, groupId: null } : t)));
  assert.deepEqual(visiblePanes(s.tabs, s.groups, 'b'), ['b', 'c']);
  assert.deepEqual(visiblePanes(s.tabs, s.groups, 'a'), ['a']);

  // aktívny tab mimo skupiny: partnerom je prvý iný tab skupiny
  s = withTabSplit(withGroupSplit(s, 'g', false), 'c', true, 'x');
  assert.deepEqual(visiblePanes(s.tabs, s.groups, 'c'), ['b', 'c']);

  // vypnutie celej skupiny
  s = withGroupSplit(withGroupSplit(s, 'g', true), 'g', false);
  assert.equal(s.groups[0].split, undefined);
});

test('pripnutie: vľavo pred skupinami, mimo skupiny, ťahanie', async () => {
  const { withPinned, withGroupSplit, moveTabNear, moveTabToGroupEnd, withTabs } = await import('./tabLogic.js');
  const base = {
    tabs: [
      { id: 'a', groupId: 'g' },
      { id: 'b', groupId: 'g' },
      { id: 'x', groupId: null },
      { id: 'y', groupId: null },
    ],
    groups: [{ id: 'g', name: 'G' }],
  };
  let s = withPinned(withGroupSplit(base, 'g', true), 'y', true);
  assert.deepEqual(s.tabs.map((t) => t.id), ['y', 'a', 'b', 'x']);
  s = withPinned(s, 'b', true);
  assert.deepEqual(s.tabs.map((t) => t.id), ['y', 'b', 'a', 'x']);
  assert.equal(s.tabs[1].groupId, null); // pripnutý vypadne zo skupiny
  assert.equal(s.groups[0].split, undefined); // skupine ostal jeden tab vedľa seba
  s = withPinned(s, 'y', false);
  assert.deepEqual(s.tabs.map((t) => t.id), ['b', 'y', 'a', 'x']);
  assert.equal(s.tabs[1].pinned, false);
  // ťahanie medzi pripnuté pripne, do skupiny odopne
  s = withTabs(s, moveTabNear(s.tabs, 'x', 'b', 'right'));
  assert.deepEqual(s.tabs.map((t) => [t.id, Boolean(t.pinned)]), [['b', true], ['x', true], ['y', false], ['a', false]]);
  s = withTabs(s, moveTabToGroupEnd(s.tabs, 'b', 'g'));
  assert.deepEqual(s.tabs.map((t) => t.id), ['x', 'y', 'a', 'b']);
  assert.equal(s.tabs[3].pinned, false);
});

test('farba tabu zo skupiny a čitateľné písmo', async () => {
  const { tabColor, readableText, TAB_COLORS } = await import('./tabLogic.js');
  assert.equal(tabColor({ color: null }, { color: '#3B82F6' }), '#3B82F6');
  assert.equal(tabColor({ color: '#EB002F' }, { color: '#3B82F6' }), '#EB002F');
  assert.equal(tabColor({ color: null }, null), null);
  assert.equal(readableText('#EAB308'), '#000000'); // žltá → čierne písmo
  assert.equal(readableText('#ffffff'), '#000000');
  assert.equal(readableText('#1e293b'), '#ffffff');
  assert.equal(readableText('#3B82F6'), '#ffffff'); // modrá
  assert.equal(readableText('#10B981'), '#ffffff'); // zelená
  assert.equal(readableText('nie'), null);
  // každá farba z výberu dostane čierne alebo biele písmo
  TAB_COLORS.filter((c) => c.value).forEach((c) => assert.ok(readableText(c.value)));
});

test('odkaz z terminálu: prehliadač vedľa zdroja, aj bez skupiny', async () => {
  const { withLinkSplit, visiblePanes } = await import('./tabLogic.js');
  const state = {
    tabs: [
      { id: 'a', label: 'A', groupId: null },
      { id: 'b', label: 'B', groupId: 'g' },
      { id: 'c', label: 'C', groupId: 'g' },
      { id: 'n', kind: 'browser', label: 'Prehliadač', groupId: null },
    ],
    groups: [{ id: 'g', name: 'G', color: null, collapsed: false, split: ['b', 'c'] }],
  };
  // zdroj v skupine: browser sa pridá do nej, split obsahuje zdroj aj browser
  const s = withLinkSplit(state, 'b', 'n');
  assert.equal(s.tabs.find((t) => t.id === 'n').groupId, 'g');
  assert.ok(s.groups[0].split.includes('b'));
  assert.ok(s.groups[0].split.includes('n'));

  // zdroj bez skupiny: vznikne skupina so zdrojom aj browserom, split [zdroj, browser]
  const loose = { tabs: state.tabs.map((t) => (t.groupId ? { ...t, groupId: null } : t)), groups: [] };
  const s2 = withLinkSplit(loose, 'a', 'n');
  assert.equal(s2.groups.length, 1);
  assert.deepEqual(s2.groups[0].split, ['a', 'n']);
  assert.equal(s2.tabs.find((t) => t.id === 'n').groupId, s2.groups[0].id);
  assert.deepEqual(visiblePanes(s2.tabs, s2.groups, 'a'), ['a', 'n']);
});

test('chatový pohľad len pre bežnú Claude session', async () => {
  const { canChat } = await import('./tabLogic.js');
  assert.equal(canChat({ kind: 'claude' }), true);
  assert.equal(canChat({}), true);
  assert.equal(canChat({ kind: 'login' }), false);
  assert.equal(canChat({ kind: 'shell' }), false);
  assert.equal(canChat({ kind: 'browser' }), false);
  assert.equal(canChat({ launcher: 'work' }), false);
  assert.equal(canChat(null), false);
});
