import test from 'node:test';
import assert from 'node:assert/strict';
import { ansiSegments, xterm256 } from './ansi.js';

test('bez kódov ostane jeden segment', () => {
  assert.deepEqual(ansiSegments('ahoj'), [{ text: 'ahoj', bold: false, dim: false, color: null }]);
  assert.deepEqual(ansiSegments(''), []);
});

test('tučné a tlmené sa zapnú aj vypnú', () => {
  const s = ansiSegments('\x1b[1mA\x1b[22mB\x1b[2mC\x1b[0mD');
  assert.deepEqual(
    s.map((x) => [x.text, x.bold, x.dim]),
    [
      ['A', true, false],
      ['B', false, false],
      ['C', false, true],
      ['D', false, false],
    ],
  );
});

test('256-farebkové a truecolor kódy', () => {
  const s = ansiSegments('\x1b[1;38;5;126mX\x1b[0m \x1b[38;2;1;2;3mY');
  assert.equal(s[0].text, 'X');
  assert.equal(s[0].bold, true);
  assert.equal(s[0].color, xterm256(126));
  assert.equal(s[2].text, 'Y');
  assert.equal(s[2].color, '#010203');
});

test('základné farby a reset na predvolenú', () => {
  const s = ansiSegments('\x1b[31mA\x1b[39mB');
  assert.equal(s[0].color, '#cd3131');
  assert.equal(s[1].color, null);
});

test('paleta 256 → hex', () => {
  assert.equal(xterm256(0), '#000000');
  assert.equal(xterm256(15), '#ffffff');
  assert.equal(xterm256(16), '#000000'); // prvý kváder
  assert.equal(xterm256(196), '#ff0000');
  assert.equal(xterm256(231), '#ffffff');
  assert.equal(xterm256(232), '#080808');
  assert.equal(xterm256(255), '#eeeeee');
});

test('neznáma sekvencia sa ignoruje, text ostane', () => {
  const s = ansiSegments('a\x1b[4mb\x1b[0mc');
  assert.equal(s.map((x) => x.text).join(''), 'abc');
});
