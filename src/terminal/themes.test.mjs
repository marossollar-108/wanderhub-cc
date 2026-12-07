import test from 'node:test';
import assert from 'node:assert/strict';
import { BUILTIN_THEMES, resolveTabTheme, resolveChatTheme, chatDiffColors, chatThemeVars, mixHex, sessionColorHex } from './themes.js';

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

test('farby diffu v chate: z témy alebo predvolené podľa svetlosti', () => {
  const light = BUILTIN_THEMES.find((t) => t.id === 'wh-light');
  const v = chatThemeVars(light);
  assert.equal(v['--chat-add'], '#2ea04329');
  assert.equal(v['--chat-add-text'], '#1a7f37');
  assert.equal(v['--chat-del'], '#f8514924');
  const dark = BUILTIN_THEMES.find((t) => t.id === 'wh-dark');
  assert.equal(chatThemeVars(dark)['--chat-del-text'], '#ff9a94');

  const custom = {
    ...light,
    chatDiff: { addBg: '#11223344', addText: '#aabbcc', delBg: '#44556677', delText: '#ddeeff' },
  };
  const c = chatThemeVars(custom);
  assert.equal(c['--chat-add'], '#11223344');
  assert.equal(c['--chat-add-text'], '#aabbcc');
  assert.equal(c['--chat-del'], '#44556677');
  assert.equal(c['--chat-del-text'], '#ddeeff');
  // chýbajúce kľúče doplní predvolená, zvyšok ostane z témy
  assert.equal(chatDiffColors({ ...light, chatDiff: { addText: '#abcabc' } }).addText, '#abcabc');
  assert.equal(chatDiffColors({ ...light, chatDiff: { addText: '#abcabc' } }).delText, '#cf222e');
});

test('farba /color sa berie z ANSI palety témy', () => {
  const dark = BUILTIN_THEMES.find((t) => t.id === 'wh-dark');
  assert.equal(sessionColorHex(dark, 'red'), '#FF7A86');
  assert.equal(sessionColorHex(dark, 'blue'), '#93C5FD'); // brightBlue témy
  assert.equal(sessionColorHex(dark, 'neexistuje'), null);
  assert.equal(sessionColorHex(null, 'red'), null);
});

test('téma chatu: vlastná alebo ako okno', () => {
  const st = state('wh-light');
  const dark = BUILTIN_THEMES.find((t) => t.id === 'wh-dark');
  const light = BUILTIN_THEMES.find((t) => t.id === 'wh-light');
  const tokyo = BUILTIN_THEMES.find((t) => t.id === 'tokyo-night');
  // bez chatThemeId dedí tému okna
  assert.equal(resolveChatTheme(st, { themeId: 'wh-dark' }), dark);
  // vlastná téma chatu má prednosť
  assert.equal(resolveChatTheme(st, { themeId: 'wh-dark', chatThemeId: 'wh-light' }), light);
  // vlastná téma z terminalThemes
  assert.equal(resolveChatTheme(st, { themeId: 'wh-dark', chatThemeId: 'my-1' }), custom);
  // bez tém v tabe platí globálna predvolená
  assert.equal(resolveChatTheme(st, {}), light);
  // zmazaná téma sa správa ako „Ako okno“, nie ako globálna predvolená
  assert.equal(resolveChatTheme(st, { themeId: 'tokyo-night', chatThemeId: 'zmazana' }), tokyo);
});
