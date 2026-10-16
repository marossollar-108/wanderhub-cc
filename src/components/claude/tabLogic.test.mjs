import test from 'node:test';
import assert from 'node:assert/strict';
import { launcherTabLabel, launcherTab } from './tabLogic.js';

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
