import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isBusyTitle, setTabTitle, forgetTab, busyTabCount, busyTabIds, tabActivity, subscribeActivity } from './activity.js';

test('titulok počas práce a pri čakaní', () => {
  assert.equal(isBusyTitle('◐ Veta o mačke a sleep 8'), true);
  assert.equal(isBusyTitle('◑ Claude Code'), true);
  assert.equal(isBusyTitle('✳ Veta o mačke a sleep 8'), false);
  assert.equal(isBusyTitle(''), false);
  assert.equal(isBusyTitle(undefined), false);
});

test('počet pracujúcich tabov', () => {
  setTabTitle('a', '◐ práca');
  setTabTitle('b', '✳ hotovo');
  assert.equal(busyTabCount(), 1);
  setTabTitle('a', '✳ hotovo');
  assert.equal(busyTabCount(), 0);
  setTabTitle('c', '◑ iná práca');
  forgetTab('c');
  assert.equal(busyTabCount(), 0);
});

test('id pracujúcich tabov (aby lišta vedela, ktorý to je)', () => {
  forgetTab('x');
  forgetTab('y');
  forgetTab('z');
  setTabTitle('x', '◐ práca');
  setTabTitle('y', '✳ čaká');
  assert.ok(busyTabIds().includes('x'));
  assert.ok(!busyTabIds().includes('y'));
  setTabTitle('z', '◒ iná práca');
  assert.ok(busyTabIds().includes('z'));
  forgetTab('x');
  forgetTab('z');
  assert.ok(!busyTabIds().includes('x'));
  assert.ok(!busyTabIds().includes('z'));
});

test('stav tabu: nič → pracuje → čaká na používateľa', () => {
  let changes = 0;
  const off = subscribeActivity(() => (changes += 1));
  setTabTitle('t', '✳ Claude Code');
  assert.equal(tabActivity('t'), 'idle');
  setTabTitle('t', '◐ Úloha');
  assert.equal(tabActivity('t'), 'busy');
  setTabTitle('t', '◑ Úloha'); // točenie spinnera stav nemení
  setTabTitle('t', '✳ Úloha'); // hotovo alebo otázka na povolenie
  assert.equal(tabActivity('t'), 'waiting');
  forgetTab('t');
  assert.equal(tabActivity('t'), 'idle');
  assert.equal(changes, 3);
  off();
});
