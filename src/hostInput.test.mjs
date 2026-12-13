import test from 'node:test';
import assert from 'node:assert/strict';
import { isValidHost, normalizeHost } from './hostInput.js';

test('doména sa zjednotí na tvar, ktorý sedí s Host hlavičkou', () => {
  assert.equal(normalizeHost('  Remote.Example.com '), 'remote.example.com');
  assert.equal(normalizeHost('https://remote.example.com/'), 'remote.example.com');
  assert.equal(normalizeHost('https://remote.example.com:443/remote'), 'remote.example.com');
  assert.equal(normalizeHost('remote.example.com.'), 'remote.example.com');
  assert.equal(normalizeHost('user@Remote.Example.com'), 'remote.example.com');
  assert.equal(normalizeHost('remote.example.com:443'), 'remote.example.com');
  // iný port sa v Host hlavičke naozaj posiela, preto sa nesmie orezať
  assert.equal(normalizeHost('https://remote.example.com:8443/remote'), 'remote.example.com:8443');
  assert.equal(normalizeHost(''), '');
});

test('validácia odmietne to, čo sa nedá použiť ako Host', () => {
  assert.equal(isValidHost('remote.example.com'), true);
  assert.equal(isValidHost('files.example.org'), true);
  assert.equal(isValidHost('xn--hkyrky-ptac.net'), true);
  assert.equal(isValidHost('remote.example.com:8443'), true);
  assert.equal(isValidHost('remote.example.com:70000'), false);
  assert.equal(isValidHost('remote.example.com:'), false);
  assert.equal(isValidHost('localhost'), false);
  assert.equal(isValidHost('a..b'), false);
  assert.equal(isValidHost('-a.b'), false);
  assert.equal(isValidHost('a.b-'), false);
  assert.equal(isValidHost('a_b.c'), false);
  assert.equal(isValidHost(''), false);
});
