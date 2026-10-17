import test from 'node:test';
import assert from 'node:assert/strict';
import { matchShortcut as m, tabShortcutIndex, shortcutLabel, trackSuperKey, cmdHeld } from './platform.js';

const ev = (o) => ({ key: '', code: '', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...o });

test('macOS', () => {
  assert.ok(m(ev({ metaKey: true, key: 't' }), 'newTab', undefined, 'mac'));
  assert.ok(!m(ev({ ctrlKey: true, shiftKey: true, key: 'T' }), 'newTab', undefined, 'mac'));
  assert.ok(m(ev({ metaKey: true, key: '3' }), 'switchTab', 3, 'mac'));
  assert.ok(!m(ev({ metaKey: true, key: '3' }), 'switchTab', 4, 'mac'));
  assert.ok(m(ev({ metaKey: true, key: 'v' }), 'paste', undefined, 'mac'));
  assert.ok(m(ev({ metaKey: true, key: 'c' }), 'copy', undefined, 'mac'));
  assert.ok(m(ev({ metaKey: true, key: 'q' }), 'quit', undefined, 'mac'));
  assert.ok(m(ev({ metaKey: true, key: '=' }), 'zoomIn', undefined, 'mac'));
  assert.ok(!m(ev({ metaKey: true, altKey: true, key: 't' }), 'newTab', undefined, 'mac'));
});

test('Linux', () => {
  const cs = { ctrlKey: true, shiftKey: true };
  assert.ok(m(ev({ ...cs, key: 'T' }), 'newTab', undefined, 'linux'));
  assert.ok(!m(ev({ metaKey: true, key: 't' }), 'newTab', undefined, 'linux'));
  assert.ok(m(ev({ altKey: true, key: '3', code: 'Digit3' }), 'switchTab', 3, 'linux'));
  assert.ok(m(ev({ altKey: true, key: '€', code: 'Digit3' }), 'switchTab', 3, 'linux'));
  assert.equal(tabShortcutIndex(ev({ ctrlKey: true, key: '3' }), 'linux'), 0);
  assert.ok(m(ev({ ...cs, key: 'V' }), 'paste', undefined, 'linux'));
  assert.ok(m(ev({ ...cs, key: 'C' }), 'copy', undefined, 'linux'));
  assert.ok(m(ev({ ...cs, key: 'Q' }), 'quit', undefined, 'linux'));
  assert.ok(m(ev({ ctrlKey: true, key: '=' }), 'zoomIn', undefined, 'linux'));
  assert.ok(m(ev({ ctrlKey: true, key: '0' }), 'zoomReset', undefined, 'linux'));
});

test('Linux: Ctrl+C a Ctrl+V bez Shiftu nie sú skratky', () => {
  for (const a of ['copy', 'paste', 'quit', 'newTab', 'closeTab']) {
    assert.ok(!m(ev({ ctrlKey: true, key: 'c' }), a, undefined, 'linux'), a);
    assert.ok(!m(ev({ ctrlKey: true, key: 'v' }), a, undefined, 'linux'), a);
  }
});

test('Linux: Cmd+C a Cmd+V ako na Macu (Cmd = Super)', () => {
  assert.ok(m(ev({ metaKey: true, key: 'c' }), 'copy', undefined, 'linux'));
  assert.ok(m(ev({ metaKey: true, key: 'v' }), 'paste', undefined, 'linux'));
  // WebKitGTK nemusí Super hlásiť v metaKey: stav sa berie z keydown/keyup klávesu Super
  assert.ok(!m(ev({ key: 'c' }), 'copy', undefined, 'linux'));
  trackSuperKey({ type: 'keydown', key: 'Meta', code: 'MetaLeft' });
  assert.ok(m(ev({ key: 'c' }), 'copy', undefined, 'linux'));
  assert.ok(m(ev({ key: 'V' }), 'paste', undefined, 'linux'));
  assert.ok(cmdHeld(ev({ key: 'x' })));
  assert.ok(!m(ev({ ctrlKey: true, key: 'c' }), 'copy', undefined, 'linux')); // Ctrl+C ostáva prerušením
  trackSuperKey({ type: 'keyup', key: 'Meta', code: 'MetaLeft' });
  assert.ok(!m(ev({ key: 'c' }), 'copy', undefined, 'linux'));
  trackSuperKey({ type: 'keydown', key: 'Super', code: 'OSLeft' });
  trackSuperKey({ type: 'blur' });
  assert.ok(!cmdHeld(ev({ key: 'c' })));
});

test('popisky', () => {
  assert.equal(shortcutLabel('newTab', 'mac'), 'Cmd+T');
  assert.equal(shortcutLabel('newTab', 'linux'), 'Ctrl+Shift+T');
});
