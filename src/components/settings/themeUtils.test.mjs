import test from 'node:test';
import assert from 'node:assert/strict';
import { BUILTIN_THEMES } from '../../terminal/themes.js';
import { COLOR_PROFILE_KIND, exportColorProfile, parseColorProfile } from './themeUtils.js';

const base = BUILTIN_THEMES.find((t) => t.id === 'wh-dark');
const builtinDefault = BUILTIN_THEMES.find((t) => t.id !== 'wh-dark').id;

test('profil farieb prejde exportom a importom s novými id', () => {
  const custom = { ...base, id: 'custom-a', name: 'Moja téma', builtin: false };
  const state = {
    settings: { terminalThemeId: 'custom-a', appTheme: 'dark' },
    terminalThemes: [custom, { ...BUILTIN_THEMES[0] }],
    folderThemes: {
      '~/GitHub/foo': 'custom-a',
      '~/GitHub/bar': builtinDefault,
      '~/GitHub/baz': 'missing',
    },
  };
  const text = exportColorProfile(state);
  const raw = JSON.parse(text);
  assert.equal(raw.kind, COLOR_PROFILE_KIND);
  assert.equal(raw.themes.length, 1); // vstavaná téma sa neexportuje
  assert.equal(raw.defaultThemeId, 'custom-a');
  assert.equal(raw.appTheme, 'dark');

  const res = parseColorProfile(text);
  assert.equal(res.error, undefined);
  assert.equal(res.themes.length, 1);
  assert.equal(res.themes[0].name, 'Moja téma');
  assert.notEqual(res.themes[0].id, 'custom-a');
  assert.equal(res.defaultThemeId, res.themes[0].id);
  assert.equal(res.folderThemes['~/GitHub/foo'], res.themes[0].id);
  assert.equal(res.folderThemes['~/GitHub/bar'], builtinDefault);
  assert.equal('~/GitHub/baz' in res.folderThemes, false);
  assert.equal(res.appTheme, 'dark');
});

test('predvolená vstavaná téma zostane aj bez vlastných tém', () => {
  const text = exportColorProfile({
    settings: { terminalThemeId: builtinDefault },
    terminalThemes: [],
    folderThemes: {},
  });
  assert.equal(parseColorProfile(text).defaultThemeId, builtinDefault);
});

test('neplatný default nevynúti wh-dark a novšia verzia sa odmietne', () => {
  const dangling = JSON.stringify({
    kind: COLOR_PROFILE_KIND,
    version: 1,
    defaultThemeId: 'missing',
    themes: [],
  });
  assert.equal(parseColorProfile(dangling).defaultThemeId, null);
  const future = JSON.stringify({ kind: COLOR_PROFILE_KIND, version: 2, themes: [] });
  assert.match(parseColorProfile(future).error, /novšej verzie/);
});

test('neplatná téma v profile sa odmietne s menom', () => {
  const text = JSON.stringify({
    kind: COLOR_PROFILE_KIND,
    version: 1,
    themes: [{ name: 'Zlá', appearance: 'dark', colors: {} }],
  });
  const res = parseColorProfile(text);
  assert.match(res.error, /„Zlá“/);
  assert.match(res.error, /Chýba farba/);
});

test('cudzí alebo pokazený JSON sa neimportuje', () => {
  assert.match(parseColorProfile('{').error, /platný JSON/);
  assert.match(parseColorProfile('{}').error, /profil farieb/);
});
