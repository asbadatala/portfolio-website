import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { createActions, registry, validateArgs } from '../../public/js/actions.js';
import { COMMANDS, commandToRun, filterCommands, moveActive, parseSlash } from '../../public/js/slash.js';
import { createStore, initialState, reducer } from '../../public/js/store.js';

/** @type {import('../../public/js/actions.js').Content} */
const content = JSON.parse(readFileSync(new URL('../../public/content/portfolio.json', import.meta.url), 'utf8'));

/** @param {string} query */
const names = (query) => filterCommands(query).map((command) => command.name);

test('the menu lists §7’s commands in order: Open, then Do', () => {
  assert.deepEqual(
    COMMANDS.map((c) => `${c.group}:/${c.name}`),
    ['open:/resume', 'open:/work', 'open:/github', 'open:/linkedin', 'open:/spotify', 'do:/call', 'do:/download', 'do:/reset'],
  );
});

test('/call talks to the agent; nothing reads as calling Ankit', () => {
  const call = COMMANDS.find((c) => c.name === 'call');
  assert.equal(call?.label, 'Talk to the agent');
  assert.equal(call?.icon, 'wave');
  for (const { label } of COMMANDS) assert.doesNotMatch(label, /\bcall\b|phone/i);
});

test('parseSlash reads a lone slash word, case and accents folded', () => {
  assert.deepEqual(parseSlash('/'), { query: '' });
  assert.deepEqual(parseSlash('/res'), { query: 'res' });
  assert.deepEqual(parseSlash('  /RESUME '), { query: 'resume' });
  assert.deepEqual(parseSlash('/résumé'), { query: 'resume' });
});

test('parseSlash leaves messages alone', () => {
  assert.equal(parseSlash(''), null);
  assert.equal(parseSlash('open your résumé'), null);
  assert.equal(parseSlash('/resume please'), null);
  assert.equal(parseSlash('what does /work do?'), null);
});

test('filtering matches the command, a word of its label or a keyword', () => {
  assert.deepEqual(names(''), COMMANDS.map((c) => c.name));
  assert.deepEqual(names('re'), ['resume', 'download', 'reset']);
  assert.deepEqual(names('proj'), ['work']);
  assert.deepEqual(names('talk'), ['call']);
  assert.deepEqual(names('voice'), ['call']);
  assert.deepEqual(names('pdf'), ['download']);
  assert.deepEqual(names('d'), ['download', 'reset']);
  assert.deepEqual(names('nope'), []);
});

test('Enter runs the highlighted row while the menu is open', () => {
  assert.equal(commandToRun('/', { open: true, active: 0 })?.name, 'resume');
  assert.equal(commandToRun('/re', { open: true, active: 2 })?.name, 'reset');
  assert.equal(commandToRun('/re', { open: true, active: 9 })?.name, 'reset');
});

test('/blog lists posts, and /blog <id> opens one; a stray token stays a message', () => {
  const ids = ['portfolio', 'living-dc', 'osu-campus-simulator', 'how-close'];
  assert.equal(commandToRun('/blog', { open: false, active: 0 }, ids)?.action, 'list_posts');
  assert.deepEqual(commandToRun('/blog how-close', { open: true, active: 0 }, ids), {
    name: 'blog',
    label: 'Blog',
    group: 'open',
    icon: 'document',
    action: 'open_post',
    args: { slug: 'how-close' },
  });
  assert.equal(commandToRun('/blog nope', { open: false, active: 0 }, ids), null);
  assert.equal(commandToRun('/resume now', { open: false, active: 0 }, ids), null);
  assert.equal(parseSlash('/resume now'), null);
});

test('with the menu dismissed only an exact command runs; anything else is a message', () => {
  assert.equal(commandToRun('/reset', { open: false, active: 0 })?.name, 'reset');
  assert.equal(commandToRun('/re', { open: false, active: 0 }), null);
  assert.equal(commandToRun('/nope', { open: true, active: 0 }), null);
  assert.equal(commandToRun('hello', { open: true, active: 0 }), null);
});

test('↑/↓ wrap around', () => {
  assert.equal(moveActive(0, -1, 8), 7);
  assert.equal(moveActive(7, 1, 8), 0);
  assert.equal(moveActive(2, 1, 8), 3);
  assert.equal(moveActive(0, 1, 0), 0);
});

test('every command is a registry action with arguments the content allows', () => {
  for (const { name, action, args } of COMMANDS) {
    const entry = registry[action];
    assert.ok(entry, `/${name}: ${action}`);
    assert.equal(validateArgs(entry.params(content), args), null, `/${name}`);
  }
});

test('/resume runs with source "slash": it acts, shows its chip and queues a quiet event, with no chat request', async () => {
  const store = createStore(reducer, initialState);
  /** @type {string[]} */ const chips = [];
  const { runAction } = createActions({
    store,
    getContent: () => content,
    now: () => 0,
    settle: async () => {},
    openUrl: () => true,
    downloadFile() {},
    startVoice: async () => true,
    endVoice() {},
    showChip: (chip) => chips.push(chip),
  });
  const command = /** @type {import('../../public/js/slash.js').Command} */ (commandToRun('/resume', { open: true, active: 0 }));
  const result = await runAction(command.action, command.args, { source: 'slash' });
  assert.equal(result.ok, true);
  assert.deepEqual(store.getState().overlay, { kind: 'document', id: 'resume' });
  assert.deepEqual(chips, ['open_document("resume") · 0ms']);
  assert.deepEqual(store.getState().pendingEvents, [{ source: 'slash', action: 'open_document', args: { id: 'resume' } }]);
});
