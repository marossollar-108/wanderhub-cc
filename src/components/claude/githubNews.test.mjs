import test from 'node:test';
import assert from 'node:assert/strict';
import {
  commitType,
  dayKey,
  groupByDay,
  highlightParts,
  relativeTime,
  repoColor,
  shortRepo,
} from './githubNews.js';

test('typ commitu z konvenčného prefixu', () => {
  assert.deepEqual(commitType('feat: nová vec'), { label: 'Nové', kind: 'feat' });
  assert.deepEqual(commitType('fix(chat): oprava'), { label: 'Oprava', kind: 'fix' });
  assert.deepEqual(commitType('Fix the footer'), { label: 'Oprava', kind: 'fix' });
  assert.deepEqual(commitType('feature request'), { label: 'Zmena', kind: 'other' });
  assert.deepEqual(commitType(''), { label: 'Zmena', kind: 'other' });
});

test('farba repozitára: nastavená alebo stabilná z palety', () => {
  assert.equal(repoColor('a/b', { 'a/b': '#123456' }), '#123456');
  assert.equal(repoColor('a/b', {}), repoColor('a/b', {}));
  assert.match(repoColor('a/b', {}), /^#[0-9A-F]{6}$/i);
  assert.equal(shortRepo('marossollar-108/wanderhub-cc'), 'wanderhub-cc');
});

test('commity sa zoskupia po dňoch', () => {
  const now = new Date('2026-12-05T12:00:00');
  const commits = [
    { date: '2026-12-05T10:00:00', title: 'dnes' },
    { date: '2026-12-04T10:00:00', title: 'včera' },
    { date: '2026-12-02T10:00:00', title: 'skôr' },
  ];
  const groups = groupByDay(commits, now);
  assert.equal(groups.length, 3);
  assert.equal(groups[0].label, 'Dnes');
  assert.equal(groups[1].label, 'Včera');
  assert.match(groups[2].label, /2\. 12\. 2026/);
  assert.equal(dayKey('2026-12-05T10:00:00'), '2026-12-05');
});

test('relatívny čas a zvýraznenie hľadania', () => {
  const now = new Date('2026-12-05T12:00:00').getTime();
  assert.equal(relativeTime('2026-12-05T11:59:30', now), 'práve teraz');
  assert.equal(relativeTime('2026-12-05T11:30:00', now), 'pred 30 min');
  assert.equal(relativeTime('2026-12-05T09:00:00', now), 'pred 3 h');
  const parts = highlightParts('Oprava footeru', 'footer');
  assert.deepEqual(parts, [
    { text: 'Oprava ', hit: false },
    { text: 'footer', hit: true },
    { text: 'u', hit: false },
  ]);
  assert.deepEqual(highlightParts('bez zhody', 'xyz'), [{ text: 'bez zhody', hit: false }]);
});
