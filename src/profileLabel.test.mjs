import test from 'node:test';
import assert from 'node:assert/strict';
import { appLabel, engineOf, windowTitle } from './profileLabel.js';

test('meno appky je rovnaké ako v Docku', () => {
  assert.equal(appLabel({ name: 'Hlavný' }), 'CC Hlavný');
  assert.equal(appLabel({ name: 'Firma' }), 'CC Firma');
});

test('model sa ukáže len v režime DeepSeek', () => {
  assert.equal(engineOf({ accountMode: 'deepseek' }, 'deepseek-v4-pro'), 'deepseek-v4-pro');
  assert.equal(engineOf({ accountMode: 'deepseek' }, undefined), 'deepseek-flash');
  assert.equal(engineOf({ accountMode: 'subscription' }, 'deepseek-flash'), null);
  assert.equal(engineOf({}, 'deepseek-flash'), null);
});

test('titulok okna', () => {
  assert.equal(windowTitle({ name: 'Firma' }, null), 'CC Firma');
  assert.equal(windowTitle({ name: 'DeepSeek' }, 'deepseek-flash'), 'CC DeepSeek · deepseek-flash');
});
