import test from 'node:test';
import assert from 'node:assert/strict';
import { isValidHost, normalizeHost } from './hostInput.js';

test('doména sa zjednotí na tvar, ktorý sedí s Host hlavičkou', () => {
  assert.equal(normalizeHost('  Maros.Wanderhub.tech '), 'maros.wanderhub.tech');
  assert.equal(normalizeHost('https://maros.wanderhub.tech/'), 'maros.wanderhub.tech');
  assert.equal(normalizeHost('https://maros.wanderhub.tech:443/remote'), 'maros.wanderhub.tech');
  assert.equal(normalizeHost('maros.wanderhub.tech.'), 'maros.wanderhub.tech');
  assert.equal(normalizeHost('user@Maros.Wanderhub.tech'), 'maros.wanderhub.tech');
  assert.equal(normalizeHost('maros.wanderhub.tech:443'), 'maros.wanderhub.tech');
  // iný port sa v Host hlavičke naozaj posiela, preto sa nesmie orezať
  assert.equal(normalizeHost('https://maros.wanderhub.tech:8443/remote'), 'maros.wanderhub.tech:8443');
  assert.equal(normalizeHost(''), '');
});

test('validácia odmietne to, čo sa nedá použiť ako Host', () => {
  assert.equal(isValidHost('maros.wanderhub.tech'), true);
  assert.equal(isValidHost('wanderhub.sollarmed.sk'), true);
  assert.equal(isValidHost('xn--hkyrky-ptac.net'), true);
  assert.equal(isValidHost('maros.wanderhub.tech:8443'), true);
  assert.equal(isValidHost('maros.wanderhub.tech:70000'), false);
  assert.equal(isValidHost('maros.wanderhub.tech:'), false);
  assert.equal(isValidHost('localhost'), false);
  assert.equal(isValidHost('a..b'), false);
  assert.equal(isValidHost('-a.b'), false);
  assert.equal(isValidHost('a.b-'), false);
  assert.equal(isValidHost('a_b.c'), false);
  assert.equal(isValidHost(''), false);
});
