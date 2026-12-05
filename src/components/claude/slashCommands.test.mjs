import test from 'node:test';
import assert from 'node:assert/strict';
import { filterSlashCommands, isInteractiveSlash } from './slashCommands.js';

test('filter lomkových príkazov: začiatok má prednosť, potom obsah', () => {
  const all = ['color', 'compact', 'config', 'code-review', 'tim', 'model'];
  assert.deepEqual(filterSlashCommands(all, 'co'), ['color', 'compact', 'config', 'code-review']);
  assert.deepEqual(filterSlashCommands(all, 'ti'), ['tim']);
  assert.deepEqual(filterSlashCommands(all, ''), all);
  assert.deepEqual(filterSlashCommands(all, 'zz'), []);
  assert.equal(filterSlashCommands(all, '', 2).length, 2);
});

test('interaktívne príkazy sa poznajú', () => {
  assert.equal(isInteractiveSlash('config'), true);
  assert.equal(isInteractiveSlash('MODEL'), true);
  assert.equal(isInteractiveSlash('color'), false);
  assert.equal(isInteractiveSlash('tim'), false);
});
