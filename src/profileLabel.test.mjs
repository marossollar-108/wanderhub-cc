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

test('model sa ukáže len v režime Grok', () => {
  assert.equal(engineOf({ accountMode: 'grok' }, undefined, 'grok-4.3'), 'grok-4.3');
  assert.equal(engineOf({ accountMode: 'grok' }, 'deepseek-flash', undefined), 'grok-4.7');
  assert.equal(engineOf({ accountMode: 'deepseek' }, 'deepseek-v4-pro', 'grok-4.3'), 'deepseek-v4-pro');
  assert.equal(engineOf({ accountMode: 'subscription' }, 'deepseek-flash', 'grok-4.3'), null);
});

test('titulok okna v režime Grok', () => {
  assert.equal(windowTitle({ name: 'Grok' }, 'grok-4.7'), 'CC Grok · grok-4.7');
});

test('model sa ukáže len v režime OpenUncensored', () => {
  assert.equal(engineOf({ accountMode: 'openuncensored' }, undefined, undefined, 'glm-5.3-flash-uncensored'), 'glm-5.3-flash-uncensored');
  assert.equal(engineOf({ accountMode: 'openuncensored' }, 'deepseek-v4-pro', 'grok-4.3', undefined), 'deepseek-v4.1-flash-1214-uncensored');
  assert.equal(engineOf({ accountMode: 'grok' }, undefined, 'grok-4.3', 'kimi-k3.1-pro-uncensored'), 'grok-4.3');
  assert.equal(windowTitle({ name: 'OpenUncensored' }, 'deepseek-v4.1-flash-1214-uncensored'), 'CC OpenUncensored · deepseek-v4.1-flash-1214-uncensored');
});
