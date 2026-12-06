import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { clickNoteText, createActions, createUiClick } from '../../public/js/actions.js';
import { createStore, reducer } from '../../public/js/store.js';

const content = JSON.parse(
  readFileSync(new URL('../../public/content/portfolio.json', import.meta.url), 'utf8'),
);

test('click notes name the control the visitor clicked', () => {
  assert.equal(clickNoteText(content, 'show_projects', { layout: 'grid' }), 'You clicked Projects');
  assert.equal(clickNoteText(content, 'open_document', { id: 'resume' }), 'You clicked Résumé');
  assert.equal(
    clickNoteText(content, 'open_post', { slug: 'portfolio' }),
    'You clicked Blog on "AI-Powered Portfolio Website"',
  );
  assert.equal(clickNoteText(content, 'open_link', { target: 'github' }), 'You clicked GitHub');
});

test('a UI click logs one note and one chip through the shared runner', async () => {
  const store = createStore(reducer);
  /** @type {{clicks: string[], chips: string[]}} */
  const log = { clicks: [], chips: [] };
  const { runAction } = createActions({
    store,
    getContent: () => content,
    settle: async () => {},
    openUrl: () => true,
    downloadFile() {},
    async startVoice() {
      return true;
    },
    endVoice() {},
    showChip: (text) => log.chips.push(text),
  });
  const runUiClick = createUiClick({
    runAction,
    getContent: () => content,
    logClick: (text) => log.clicks.push(text),
    logChip: (text) => log.chips.push(text),
  });

  await runUiClick('show_projects', { layout: 'grid' });
  assert.deepEqual(log.clicks, ['You clicked Projects']);
  assert.deepEqual(log.chips, ['show_projects("grid") · 0ms']);

  log.clicks.length = 0;
  log.chips.length = 0;
  await runUiClick('open_post', { slug: 'portfolio' });
  assert.deepEqual(log.clicks, ['You clicked Blog on "AI-Powered Portfolio Website"']);
  assert.deepEqual(log.chips, ['open_post("portfolio") · 0ms']);
  assert.equal(log.clicks.length, log.chips.length, 'each UI click has the same transcript shape');
});