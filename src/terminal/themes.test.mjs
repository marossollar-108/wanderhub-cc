import test from 'node:test';
import assert from 'node:assert/strict';
import { BUILTIN_THEMES, resolveTabTheme } from './themes.js';

const custom = { id: 'my-1', name: 'Moja', builtin: false, appearance: 'dark', colors: { background: '#000' } };
const state = (global) => ({ terminalThemes: [custom], settings: { terminalThemeId: global } });

test('bez themeId → globálna téma', () => {
  assert.equal(resolveTabTheme(state('wh-light'), {}), BUILTIN_THEMES.find((t) => t.id === 'wh-light'));
  assert.equal(resolveTabTheme(state('my-1'), { themeId: null }), custom);
});

test('vstavané themeId', () => {
  const id = BUILTIN_THEMES[1].id;
  assert.equal(resolveTabTheme(state('my-1'), { themeId: id }), BUILTIN_THEMES[1]);
});

test('vlastné themeId (rovnaký objekt, bez klonu)', () => {
  assert.equal(resolveTabTheme(state(BUILTIN_THEMES[0].id), { themeId: 'my-1' }), custom);
});

test('neznáme themeId → globálna, nie wh-dark', () => {
  const id = BUILTIN_THEMES.find((t) => t.id !== 'wh-dark').id;
  assert.equal(resolveTabTheme(state(id), { themeId: 'zmazana' }), BUILTIN_THEMES.find((t) => t.id === id));
});
