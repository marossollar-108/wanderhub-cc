import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isBusyTitle, setTabTitle, forgetTab, busyTabCount } from './activity.js';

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
