import test from 'node:test';
import assert from 'node:assert/strict';
import { BUILTIN_THEMES, resolveTabTheme, chatThemeVars, mixHex, sessionColorHex } from './themes.js';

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

test('mixHex mieša farby lineárne', () => {
  assert.equal(mixHex('#000000', '#ffffff', 0), '#000000');
  assert.equal(mixHex('#000000', '#ffffff', 1), '#ffffff');
  assert.equal(mixHex('#000000', '#ffffff', 0.5), '#808080');
  assert.equal(mixHex('zlá', '#ffffff', 0.5), 'zlá');
});

test('chatThemeVars preberie pozadie, text a akcent témy', () => {
  const dark = BUILTIN_THEMES.find((t) => t.id === 'wh-dark');
  const v = chatThemeVars(dark);
  assert.equal(v['--bg'], '#0f0f0f');
  assert.equal(v['--text'], '#E4E4E7');
  assert.equal(v['--surface'], '#1e1e1e');
  assert.equal(v['--accent'], '#60A5FA');
  assert.equal(v['--accent-text'], '#000000');
  const light = BUILTIN_THEMES.find((t) => t.id === 'wh-light');
  assert.equal(chatThemeVars(light)['--bg'], '#FFFFFF');
});

test('farba /color sa berie z ANSI palety témy', () => {
  const dark = BUILTIN_THEMES.find((t) => t.id === 'wh-dark');
  assert.equal(sessionColorHex(dark, 'red'), '#FF7A86');
  assert.equal(sessionColorHex(dark, 'blue'), '#93C5FD'); // brightBlue témy
  assert.equal(sessionColorHex(dark, 'neexistuje'), null);
  assert.equal(sessionColorHex(null, 'red'), null);
});
