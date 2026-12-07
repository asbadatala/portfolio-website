import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { createActions, createUiClick } from '../../public/js/actions.js';
import { createStore, reducer } from '../../public/js/store.js';

const content = JSON.parse(
  readFileSync(new URL('../../public/content/portfolio.json', import.meta.url), 'utf8'),
);

test('a UI click logs one chip and no click note through the shared runner', async () => {
  const store = createStore(reducer);
  /** @type {{chips: string[]}} */
  const log = { chips: [] };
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
    logChip: (text) => log.chips.push(text),
  });

  await runUiClick('show_projects', { layout: 'grid' });
  assert.deepEqual(log.chips, ['show_projects("grid") · 0ms']);

  log.chips.length = 0;
  await runUiClick('open_post', { slug: 'portfolio' });
  assert.deepEqual(log.chips, ['open_post("portfolio") · 0ms']);
});