import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeOsc52 } from './osc52.js';

test('text zo skutočného OSC 52 od Claude Code', () => {
  // zachytené z claude 2.1.302 po označení myšou
  const t = decodeOsc52('c;ICBDbGF1ZGUgQ29kZSB2Mi4xLjMwMgogIEhhaWt1IDUuNSDCtyBDbGF1ZGUgTWF4Cg==');
  assert.equal(t, '  Claude Code v2.1.302\n  Haiku 5.5 · Claude Max\n');
});

test('diakritika', () => {
  assert.equal(decodeOsc52('c;' + Buffer.from('čšž ľťň').toString('base64')), 'čšž ľťň');
});

test('dotaz a chybné dáta', () => {
  assert.equal(decodeOsc52('c;?'), null);
  assert.equal(decodeOsc52('c;'), null);
  assert.equal(decodeOsc52('bez-bodkočiarky'), null);
  assert.equal(decodeOsc52('c;***'), null);
});
