import test from 'node:test';
import assert from 'node:assert/strict';
import { launcherTabLabel, launcherTab, withFolderTheme, folderThemeFor } from './tabLogic.js';

test('label spúšťača: meno, prípadne s argumentmi', () => {
  assert.equal(launcherTabLabel('KOMPAS', ''), 'KOMPAS');
  assert.equal(launcherTabLabel('KOMPAS', undefined), 'KOMPAS');
  assert.equal(launcherTabLabel('universal', '  ocean   lamatax '), 'universal ocean lamatax');
});

test('tab zo spúšťača', () => {
  const t = launcherTab('t1', { id: 'kompas', name: 'KOMPAS', color: '#EB002F' }, ' nova ');
  assert.equal(t.label, 'KOMPAS nova');
  assert.equal(t.color, '#EB002F');
  assert.equal(t.launcher, 'kompas');
  assert.equal(t.launcherArgs, 'nova');
  assert.equal(t.folder, '');
  assert.equal(t.sessionId, null);
  assert.equal(launcherTab('t2', { id: 'x', name: 'X' }, '').color, null);
});

test('téma okna zapamätaná pre priečinok', () => {
  const m = withFolderTheme({ KOMPAS: 'dracula' }, 'KOMPAS', 'homebrew');
  assert.deepEqual(m, { KOMPAS: 'homebrew' });
  assert.deepEqual(withFolderTheme(m, '', 'wh-light'), { KOMPAS: 'homebrew', '': 'wh-light' });
  assert.deepEqual(withFolderTheme(m, 'KOMPAS', null), {});
  assert.deepEqual(withFolderTheme(undefined, 'x', 'dracula'), { x: 'dracula' });
});

test('zapamätaná téma priečinka platí len, kým téma existuje', () => {
  const themes = [{ id: 'homebrew' }, { id: 'wh-dark' }];
  assert.equal(folderThemeFor({ KOMPAS: 'homebrew' }, 'KOMPAS', themes), 'homebrew');
  assert.equal(folderThemeFor({ KOMPAS: 'zmazana' }, 'KOMPAS', themes), null);
  assert.equal(folderThemeFor({}, 'KOMPAS', themes), null);
  assert.equal(folderThemeFor(undefined, '', themes), null);
});
