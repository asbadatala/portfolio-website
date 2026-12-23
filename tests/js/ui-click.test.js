import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { createActions, createUiClick } from '../../public/js/actions.js';
import { createStore, reducer } from '../../public/js/store.js';

const content = JSON.parse(
  readFileSync(new URL('../../public/content/portfolio.json', import.meta.url), 'utf8'),
);

test('a click shows nothing in the chat, but the agent still hears about it', async () => {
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
  const runUiClick = createUiClick({ runAction });

  await runUiClick('show_projects', { layout: 'grid' });
  await runUiClick('open_post', { slug: 'portfolio' });
  await runUiClick('close_post', {});
  await runUiClick('close_overlay', {});
  assert.deepEqual(log.chips, []);
  assert.deepEqual(
    store.getState().pendingEvents.map((event) => [event.source, event.action]),
    [
      ['click', 'show_projects'],
      ['click', 'open_post'],
      ['click', 'close_post'],
      ['click', 'close_overlay'],
    ],
  );

  // The agent opening the same thing does show.
  await runAction('show_projects', { layout: 'grid' }, { source: 'llm' });
  assert.match(log.chips[0], /^show_projects\("grid"\) · \d+ms$/);
});
