import test from 'node:test';
import assert from 'node:assert/strict';
import {
  initialChat,
  reduceEvent,
  loadHistory,
  addUserMessage,
  visibleBlocks,
  lineDiff,
  toolSummary,
  cleanUserText,
  interruptLine,
  workStatus,
} from './chatModel.js';

const run = (events, s = initialChat()) => events.reduce((st, ev) => reduceEvent(st, ev), s);

test('init uloží model a lomkové príkazy', () => {
  const s = run([{ type: 'system', subtype: 'init', model: 'm1', slash_commands: ['compact'] }]);
  assert.equal(s.meta.model, 'm1');
  assert.deepEqual(s.meta.slashCommands, ['compact']);
  assert.equal(s.items.length, 0);
});

test('čiastkový text sa skladá a hotová správa ho nahradí bez duplikátu', () => {
  let s = addUserMessage(initialChat(), 'ahoj');
  assert.equal(s.busy, true);
  s = run(
    [
      { type: 'stream_event', event: { type: 'message_start', message: { id: 'msg1' } } },
      { type: 'stream_event', event: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } } },
      { type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Ča' } } },
      { type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'u' } } },
    ],
    s,
  );
  const live = s.items.find((i) => i.kind === 'assistant');
  assert.deepEqual(
    visibleBlocks(live).map((b) => [b.type, b.text, b.live]),
    [['text', 'Čau', true]],
  );
  s = run([{ type: 'assistant', message: { id: 'msg1', content: [{ type: 'text', text: 'Čau' }] } }], s);
  const done = s.items.find((i) => i.kind === 'assistant');
  assert.equal(visibleBlocks(done).length, 1);
  assert.equal(visibleBlocks(done)[0].live, undefined);
});

test('nástroj: čiastkový JSON, hotové volanie a výsledok', () => {
  let s = run([
    { type: 'stream_event', event: { type: 'message_start', message: { id: 'm' } } },
    {
      type: 'stream_event',
      event: { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 't1', name: 'Bash', input: {} } },
    },
    {
      type: 'stream_event',
      event: { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"command":"ls' } },
    },
  ]);
  let a = s.items[0];
  assert.deepEqual(visibleBlocks(a)[0].input, {}); // neúplný JSON
  s = run(
    [
      { type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '"}' } } },
      { type: 'assistant', message: { id: 'm', content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } }] } },
      // ten istý blok druhýkrát (opakovaná udalosť) sa nepridá
      { type: 'assistant', message: { id: 'm', content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } }] } },
      { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: 'a\nb' }] }] } },
    ],
    s,
  );
  a = s.items[0];
  assert.equal(a.blocks.length, 1);
  assert.deepEqual(a.blocks[0].result, { text: 'a\nb', isError: false });
  // živý výstup claude neopakuje text používateľa
  assert.equal(s.items.filter((i) => i.kind === 'user').length, 0);
});

test('result ukončí prácu a nesie cenu', () => {
  const s = run([{ type: 'result', subtype: 'success', total_cost_usd: 0.012, num_turns: 2, duration_ms: 1500 }], addUserMessage(initialChat(), 'x'));
  assert.equal(s.busy, false);
  const r = s.items.at(-1);
  assert.equal(r.kind, 'result');
  assert.equal(r.costUsd, 0.012);
  assert.equal(r.isError, false);
});

test('stderr sa zlučuje do jednej hlášky', () => {
  const s = run([
    { type: 'stderr', text: 'chyba 1' },
    { type: 'stderr', text: 'chyba 2' },
  ]);
  assert.equal(s.items.length, 1);
  assert.equal(s.items[0].text, 'chyba 1\nchyba 2');
});

test('história: text používateľa, lomkový príkaz a vsuvky', () => {
  const s = loadHistory(initialChat(), [
    { type: 'user', message: { role: 'user', content: 'ahoj<system-reminder>tajné</system-reminder>' } },
    { type: 'user', message: { role: 'user', content: '<command-name>/model</command-name><command-args>opus</command-args>' } },
    { type: 'assistant', message: { id: 'a', content: [{ type: 'text', text: 'čau' }] } },
  ]);
  assert.deepEqual(
    s.items.map((i) => [i.kind, i.text ?? null]),
    [
      ['user', 'ahoj'],
      ['notice', '/model opus'],
      ['assistant', null],
      ['notice', 'Pokračovanie konverzácie'],
    ],
  );
  assert.equal(loadHistory(initialChat(), []).items.length, 0);
});

test('diff riadkov', () => {
  assert.deepEqual(lineDiff('a\nb\nc', 'a\nB\nc'), [
    { op: ' ', text: 'a' },
    { op: '-', text: 'b' },
    { op: '+', text: 'B' },
    { op: ' ', text: 'c' },
  ]);
  assert.deepEqual(lineDiff('', 'x'), [
    { op: '-', text: '' },
    { op: '+', text: 'x' },
  ]);
});

test('popis nástroja a pomocné funkcie', () => {
  assert.equal(toolSummary('Bash', { command: 'ls', description: 'Zoznam' }), 'Zoznam');
  assert.equal(toolSummary('Read', { file_path: '/a/b/c/d/e.js' }), '…/c/d/e.js');
  assert.equal(toolSummary('Neznámy', {}), '');
  assert.equal(cleanUserText('  x <system-reminder>y</system-reminder> '), 'x');
  assert.equal(interruptLine('r1').request.subtype, 'interrupt');
});

test('názov session z Claude Code ide do meta (pre pátičku)', () => {
  const s = run([
    { type: 'system', subtype: 'init', model: 'm1' },
    { type: 'system', subtype: 'session_title_changed', title: '  WANDER-FIND-MOVIE  ' },
  ]);
  assert.equal(s.meta.title, 'WANDER-FIND-MOVIE');
  assert.equal(s.meta.model, 'm1');
  // prázdny názov (napr. po vymazaní) hlavičku nemení
  const t = run([{ type: 'system', subtype: 'session_title_changed', title: '   ' }], s);
  assert.equal(t.meta.title, 'WANDER-FIND-MOVIE');
});

test('farba session z /color (naživo aj z histórie)', () => {
  const live = run([
    {
      type: 'assistant',
      local_command_run: { command: 'color', args: 'red' },
      message: { model: '<synthetic>', content: [{ type: 'text', text: 'Session color set to: red' }] },
    },
  ]);
  assert.equal(live.meta.sessionColor, 'red');
  // história: Claude Code drží farbu len v pamäti, v prepise je výstup príkazu
  const hist = reduceEvent(
    initialChat(),
    { type: 'user', message: { content: '<local-command-stdout>Session color set to: blue</local-command-stdout>' } },
    true,
  );
  assert.equal(hist.meta.sessionColor, 'blue');
  const reset = reduceEvent(
    hist,
    { type: 'user', message: { content: '<local-command-stdout>Session color reset to default</local-command-stdout>' } },
    true,
  );
  assert.equal(reset.meta.sessionColor, null);
  // neznáma farba sa nezapíše
  const bad = run([
    {
      type: 'assistant',
      local_command_run: { command: 'color', args: 'rainbow' },
      message: { content: [{ type: 'text', text: '"rainbow" isn\'t an available color. Options: red, blue' }] },
    },
  ]);
  assert.equal(bad.meta.sessionColor, undefined);
});

test('práca v chate: Bash a agenti v aktuálnom ťahu', () => {
  const tool = (name, id, result = null, input = {}) => ({ type: 'tool', id, name, input, result });
  const chat = {
    items: [
      { kind: 'user', text: 'x' },
      {
        kind: 'assistant',
        blocks: [
          tool('Task', 't1', null, { description: 'Prieskum' }),
          tool('Bash', 'b1', null, { command: 'npm test' }),
          tool('Task', 't2', { text: 'ok' }, { description: 'Druhý' }),
        ],
      },
    ],
  };
  const w = workStatus(chat);
  assert.equal(w.busy, true);
  assert.equal(w.bash.length, 1);
  assert.equal(w.agents.length, 2);
  assert.equal(w.agentsRunning.length, 1);
  assert.equal(w.agentsDone, 1);
  assert.equal(w.percent, 50);
  // práca z predošlého ťahu sa neráta
  const old = {
    items: [
      { kind: 'assistant', blocks: [tool('Task', 'old')] },
      { kind: 'user', text: 'nová' },
      { kind: 'assistant', blocks: [] },
    ],
  };
  assert.equal(workStatus(old).agents.length, 0);
  assert.equal(workStatus(old).busy, false);
});
