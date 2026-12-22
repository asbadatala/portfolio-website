import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { createActions, registry, validateArgs } from '../../public/js/actions.js';
import { createStore, initialState, reducer } from '../../public/js/store.js';
import { SUGGESTIONS, quoted, suggestionsFor } from '../../public/js/suggestions.js';

/** @typedef {import('../../public/js/actions.js').Content} Content */
/** @typedef {import('../../public/js/store.js').Overlay} Overlay */

/** @type {Content} */
const content = JSON.parse(readFileSync(new URL('../../public/content/portfolio.json', import.meta.url), 'utf8'));

/** @param {Overlay} overlay */
const texts = (overlay) => suggestionsFor({ overlay }).map((s) => s.text);

test('each desk state has the brief’s third-person lists', () => {
  assert.deepEqual(texts({ kind: 'none' }), [
    'Open his résumé',
    'Show me his projects',
    'Take me to his LinkedIn',
    'Why should we hire Ankit?',
  ]);
  assert.deepEqual(texts({ kind: 'document', id: 'resume' }), [
    'Summarize it in 3 lines',
    'Show his projects',
    'Take me to his LinkedIn',
  ]);
  assert.deepEqual(texts({ kind: 'projects', layout: 'grid' }), [
    'How was this site built?',
    'Tell me about Living DC',
    'Open his résumé',
  ]);
  assert.deepEqual(texts({ kind: 'post', id: 'portfolio' }), [
    'Summarize this post',
    'What stack did he use?',
    'Back to his projects',
  ]);
});

test('voice mode quotes the same suggestions', () => {
  for (const overlay of /** @type {const} */ ([
    { kind: 'none' },
    { kind: 'document', id: 'resume' },
    { kind: 'projects', layout: 'grid' },
    { kind: 'post', id: 'portfolio' },
  ])) {
    assert.deepEqual(
      suggestionsFor({ overlay }).map((suggestion) => quoted(suggestion.text)),
      suggestionsFor({ overlay }).map((suggestion) => `\u201C${suggestion.text}\u201D`),
    );
  }
});

test('an outlined card or voice mode doesn’t change the list', () => {
  const grid = /** @type {const} */ ({ kind: 'projects', layout: 'grid' });
  const base = suggestionsFor({ overlay: grid });
  const state = { ...initialState, overlay: grid, focusedProject: 'living-dc', mode: /** @type {const} */ ('voice') };
  assert.equal(suggestionsFor(state), base);
});

test('every list has 3–4 unnumbered suggestions with a known icon', () => {
  for (const [state, list] of Object.entries(SUGGESTIONS)) {
    assert.ok(list.length >= 3 && list.length <= 4, state);
    for (const { text, icon } of list) {
      assert.doesNotMatch(text, /^\s*\d/, `${state}: ${text}`);
      assert.ok(['document', 'folder', 'arrow', 'chat', 'lines'].includes(icon), `${state}: ${icon}`);
    }
  }
});

test('every fallback is a registry action with arguments the content allows', () => {
  for (const list of Object.values(SUGGESTIONS)) {
    for (const { text, fallback } of list) {
      if (!fallback) continue;
      const entry = registry[fallback.action];
      assert.ok(entry, `${text}: ${fallback.action}`);
      assert.equal(validateArgs(entry.params(content), fallback.args), null, text);
    }
  }
});

test('only the summary, which has nothing to show on the desk, lacks a fallback', () => {
  const without = Object.values(SUGGESTIONS)
    .flat()
    .filter((s) => !s.fallback)
    .map((s) => s.text);
  assert.deepEqual(without, ['Summarize it in 3 lines', 'Summarize this post', 'What stack did he use?']);
});

/**
 * Runs a suggestion's fallback through the real registry, as the chat does when the LLM fails.
 * @param {Overlay} overlay
 * @param {string} text
 */
async function runFallback(overlay, text) {
  const store = createStore(reducer, { ...initialState, overlay });
  /** @type {string[]} */ const chips = [];
  /** @type {string[]} */ const opened = [];
  const { runAction } = createActions({
    store,
    getContent: () => content,
    now: () => 0,
    settle: async () => {},
    openUrl: (url) => (opened.push(url), false),
    downloadFile() {},
    startVoice: async () => true,
    endVoice() {},
    showChip: (chip) => chips.push(chip),
  });
  const suggestion = suggestionsFor({ overlay }).find((s) => s.text === text);
  const fallback = /** @type {import('../../public/js/suggestions.js').Fallback} */ (suggestion?.fallback);
  const result = await runAction(fallback.action, fallback.args, { source: 'fallback' });
  return { result, state: store.getState(), chips, opened };
}

test('a fallback acts, shows its chip and tells the next request what happened', async () => {
  const { result, state, chips } = await runFallback({ kind: 'none' }, 'Open his résumé');
  assert.equal(result.ok, true);
  assert.deepEqual(state.overlay, { kind: 'document', id: 'resume' });
  assert.deepEqual(chips, ['open_document("resume") · 0ms']);
  assert.deepEqual(state.pendingEvents, [{ source: 'fallback', action: 'open_document', args: { id: 'resume' } }]);
});

test('the grid’s fallbacks outline the card the question is about', async () => {
  const grid = /** @type {const} */ ({ kind: 'projects', layout: 'grid' });
  assert.equal((await runFallback(grid, 'How was this site built?')).state.focusedProject, 'portfolio');
  assert.equal((await runFallback(grid, 'Tell me about Living DC')).state.focusedProject, 'living-dc');
  const resume = await runFallback(grid, 'Open his résumé');
  assert.deepEqual(resume.state.overlay, { kind: 'document', id: 'resume' });
});

test('a LinkedIn fallback from chat offers the link without calling window.open', async () => {
  const { result, opened } = await runFallback({ kind: 'none' }, 'Take me to his LinkedIn');
  assert.deepEqual(opened, []);
  assert.equal(result.ok && result.status, 'needs_click');
  assert.equal(result.ok && result.url, content.profile.links.linkedin);
});