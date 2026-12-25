import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  chipText,
  stepLabel,
  createActions,
  describeCall,
  linkName,
  linkTargets,
  registry,
  resolveLink,
  validateArgs,
} from '../../public/js/actions.js';
import { createStore, reducer } from '../../public/js/store.js';

/** @typedef {import('../../public/js/actions.js').Content} Content */
/** @typedef {import('../../public/js/actions.js').ActionResult} ActionResult */

/** @type {Content} */
const content = JSON.parse(
  readFileSync(new URL('../../public/content/portfolio.json', import.meta.url), 'utf8'),
);

/**
 * A registry wired to fakes that record what the actions did.
 * @param {{content?: Content | null, openUrl?: boolean, voiceStarts?: boolean, settleMs?: number}} [options]
 */
function setup({ content: loaded = content, openUrl = true, voiceStarts = true, settleMs = 140 } = {}) {
  const store = createStore(reducer);
  let clock = 1000;
  const log = {
    /** @type {string[]} */ chips: [],
    /** @type {string[]} */ settled: [],
    /** @type {string[]} */ opened: [],
    /** @type {string[]} */ downloads: [],
    voiceStarts: 0,
    voiceEnds: 0,
  };
  const { runAction } = createActions({
    store,
    getContent: () => loaded,
    now: () => clock,
    async settle(kind) {
      clock += settleMs;
      log.settled.push(kind);
    },
    openUrl(url) {
      log.opened.push(url);
      return openUrl;
    },
    downloadFile: (url) => log.downloads.push(url),
    async startVoice() {
      log.voiceStarts += 1;
      if (voiceStarts) store.dispatch({ type: 'mode/set', mode: 'voice' });
      return voiceStarts;
    },
    endVoice() {
      log.voiceEnds += 1;
      store.dispatch({ type: 'mode/set', mode: 'text' });
    },
    showChip: (text) => log.chips.push(text),
  });
  return { store, runAction, log };
}

test('the registry holds the actions this PR wires up', () => {
  assert.deepEqual(Object.keys(registry).sort(), [
    'close_overlay',
    'close_post',
    'download',
    'end_voice',
    'focus_project',
    'open_document',
    'open_link',
    'open_post',
    'show_projects',
    'start_voice',
  ]);
});

test('enums come from the content file', () => {
  assert.deepEqual(registry.open_document.params(content), { id: ['resume'] });
  assert.deepEqual(registry.download.params(content), { id: ['resume'] });
  assert.deepEqual(registry.show_projects.params(content), { layout: ['grid'] });
  assert.deepEqual(registry.focus_project.params(content), {
    id: ['portfolio', 'living-dc', 'osu-campus-simulator', 'how-close'],
  });
  assert.deepEqual(linkTargets(content), [
    'github',
    'linkedin',
    'spotify',
    'portfolio.visit',
    'portfolio.code',
    'living-dc.visit',
    'living-dc.code',
    'osu-campus-simulator.visit',
    'how-close.visit',
    'how-close.code',
  ]);
  assert.equal(resolveLink(content, 'how-close.visit'), 'https://howclose.vercel.app');
  assert.equal(resolveLink(content, 'living-dc.blog'), '/content/posts/living-dc.html');
  assert.equal(resolveLink(content, 'how-close.blog'), '/content/posts/how-close.html');
  assert.equal(resolveLink(content, 'linkedin'), content.profile.links.linkedin);
});

test('calls are described the way the chip shows them', () => {
  assert.equal(describeCall('open_document', { id: 'resume' }), 'open_document("resume")');
  assert.equal(describeCall('close_overlay', {}), 'close_overlay()');
  assert.equal(chipText('open_document', { id: 'resume' }, 139.6), 'open_document("resume") · 140ms');
});

test('arguments are checked against the enums', () => {
  const params = { id: ['resume'] };
  assert.equal(validateArgs(params, { id: 'resume' }), null);
  assert.match(String(validateArgs(params, { id: 'cv' })), /"id" must be one of: resume/);
  assert.match(String(validateArgs(params, {})), /"id" must be one of/);
  assert.match(String(validateArgs(params, { id: 'resume', extra: 'x' })), /unexpected argument "extra"/);
  assert.match(String(validateArgs(params, ['resume'])), /must be an object/);
  assert.match(String(validateArgs(params, null)), /must be an object/);
  assert.match(String(validateArgs({ id: [] }, { id: 'resume' })), /content not loaded/);
});

test('an invalid call fails without acting, a chip or an event', async () => {
  const { store, runAction, log } = setup();
  const before = store.getState();
  /** @type {[string, unknown][]} */
  const calls = [
    ['open_document', { id: 'projects' }],
    ['show_projects', { layout: 'carousel' }],
    ['show_projects', {}],
    ['focus_project', { id: 'memorylane' }],
    ['open_link', { target: 'twitter' }],
    ['download', {}],
    ['close_overlay', { now: 'please' }],
    ['delete_everything', {}],
    ['toString', {}],
  ];
  for (const [name, args] of calls) {
    const result = await runAction(name, args, { source: 'llm' });
    assert.equal(result.ok, false, name);
  }
  assert.equal(store.getState(), before);
  assert.deepEqual(log, { chips: [], settled: [], opened: [], downloads: [], voiceStarts: 0, voiceEnds: 0 });
});

test('actions that need content fail until it has loaded', async () => {
  const { runAction, log } = setup({ content: null });
  const result = await runAction('open_document', { id: 'resume' }, { source: 'deeplink' });
  assert.equal(result.ok, false);
  assert.deepEqual(log.settled, []);
  assert.equal((await runAction('close_overlay', {}, { source: 'click' })).ok, true);
});

test('open_document opens the résumé and waits for it to settle before reporting', async () => {
  const { store, runAction, log } = setup();
  const result = await runAction('open_document', { id: 'resume' }, { source: 'llm' });
  assert.deepEqual(result, { ok: true, status: 'opened', latencyMs: 140 });
  assert.deepEqual(store.getState().overlay, { kind: 'document', id: 'resume' });
  assert.deepEqual(log.settled, ['document']);
  assert.deepEqual(log.chips, ['open_document("resume") · 140ms']);
  assert.deepEqual(store.getState().pendingEvents, [], 'the LLM already knows about its own call');
});

test('opening what is already open reports it without waiting', async () => {
  const { runAction, log } = setup();
  await runAction('open_document', { id: 'resume' }, { source: 'deeplink' });
  const again = await runAction('open_document', { id: 'resume' }, { source: 'llm' });
  assert.equal(again.ok && again.status, 'already_open');
  assert.equal(again.ok && again.latencyMs, 0);
  assert.deepEqual(log.settled, ['document']);
});

test('show_projects opens the grid and waits for it to settle', async () => {
  const { store, runAction, log } = setup();
  const result = await runAction('show_projects', { layout: 'grid' }, { source: 'llm' });
  assert.deepEqual(result, { ok: true, status: 'opened', latencyMs: 140 });
  assert.deepEqual(store.getState().overlay, { kind: 'projects', layout: 'grid' });
  assert.deepEqual(log.chips, ['show_projects("grid") · 140ms']);
  const again = await runAction('show_projects', { layout: 'grid' }, { source: 'llm' });
  assert.equal(again.ok && again.status, 'already_open');
  assert.deepEqual(log.settled, ['projects']);
});

test('focus_project opens the grid when needed and outlines the card', async () => {
  const { store, runAction, log } = setup();
  const opened = await runAction('focus_project', { id: 'how-close' }, { source: 'llm' });
  assert.deepEqual(opened, { ok: true, status: 'focused', latencyMs: 140 });
  assert.equal(store.getState().focusedProject, 'how-close');
  assert.deepEqual(log.settled, ['projects']);

  const moved = await runAction('focus_project', { id: 'portfolio' }, { source: 'llm' });
  assert.deepEqual(moved, { ok: true, status: 'focused', latencyMs: 0 }, 'the grid is already open');
  const same = await runAction('focus_project', { id: 'portfolio' }, { source: 'llm' });
  assert.equal(same.ok && same.status, 'already_focused');
  assert.deepEqual(log.chips, [
    'focus_project("how-close") · 140ms',
    'focus_project("portfolio") · 0ms',
    'focus_project("portfolio") · 0ms',
  ]);
});

test('a pill click is a quiet event naming the link it opened', async () => {
  const { store, runAction, log } = setup();
  await runAction('show_projects', { layout: 'grid' }, { source: 'deeplink' });
  await runAction('open_link', { target: 'how-close.visit' }, { source: 'click' });
  assert.deepEqual(log.opened, ['https://howclose.vercel.app']);
  assert.deepEqual(store.getState().pendingEvents, [
    { source: 'click', action: 'open_link', args: { target: 'how-close.visit' } },
  ]);
});

test('open_post opens the reader and close_post returns to that card’s grid', async () => {
  const store = createStore(reducer);
  /** @type {string[]} */ const prepared = [];
  /** @type {string[]} */ const settled = [];
  const { runAction } = createActions({
    store,
    getContent: () => content,
    now: () => 0,
    settle: async (kind) => { settled.push(kind); },
    openUrl: () => true,
    downloadFile() {},
    startVoice: async () => true,
    endVoice() {},
    showChip() {},
    preparePost: async (href) => { prepared.push(href); },
  });
  const opened = await runAction('open_post', { slug: 'portfolio' }, { source: 'click' });
  assert.equal(opened.ok && opened.status, 'opened');
  assert.deepEqual(prepared, ['/content/posts/portfolio.html']);
  assert.deepEqual(store.getState().overlay, { kind: 'post', id: 'portfolio' });
  assert.deepEqual(store.getState().pendingEvents, [
    { source: 'click', action: 'open_post', args: { slug: 'portfolio' } },
  ]);
  const again = await runAction('open_post', { slug: 'portfolio' }, { source: 'llm' });
  assert.equal(again.ok && again.status, 'already_open');
  const closed = await runAction('close_post', {}, { source: 'click' });
  assert.equal(closed.ok && closed.status, 'closed');
  assert.deepEqual(store.getState().overlay, { kind: 'projects', layout: 'grid' });
  const idle = await runAction('close_post', {}, { source: 'llm' });
  assert.equal(idle.ok && idle.status, 'already_closed');
  assert.deepEqual(settled, ['post', 'projects']);
});

test('close_post from the bare desk opens the grid', async () => {
  const { store, runAction } = setup();
  const result = await runAction('close_post', {}, { source: 'llm' });
  assert.equal(result.ok && result.status, 'closed');
  assert.deepEqual(store.getState().overlay, { kind: 'projects', layout: 'grid' });
});

test('a same-origin video demo is not an open_link target; an https blog still is', () => {
  const withVideo = {
    ...content,
    projects: [
      ...content.projects,
      { id: 'clips', title: 'Clips', links: { demo: '/demos/tour.mp4?v=1', blog: 'https://example.com/post' } },
    ],
  };
  const targets = linkTargets(withVideo);
  assert.equal(targets.includes('clips.demo'), false);
  assert.equal(targets.includes('clips.blog'), true);
  assert.equal(targets.includes('portfolio.blog'), false);
});

test('close_overlay settles the overlay that was open', async () => {
  const { store, runAction, log } = setup();
  const idle = await runAction('close_overlay', {}, { source: 'llm' });
  assert.equal(idle.ok && idle.status, 'already_closed');
  await runAction('open_document', { id: 'resume' }, { source: 'deeplink' });
  const closed = await runAction('close_overlay', {}, { source: 'llm' });
  assert.equal(closed.ok && closed.status, 'closed');
  assert.equal(store.getState().overlay.kind, 'none');
  assert.deepEqual(log.settled, ['document', 'document']);
});

test('each source gets the chip and quiet event the plan gives it', async () => {
  /** @type {[import('../../public/js/store.js').Source, boolean, boolean][]} */
  const expected = [
    ['llm', true, false],
    ['slash', true, true],
    ['fallback', true, true],
    ['click', false, true],
    ['deeplink', false, false],
  ];
  for (const [source, chip, event] of expected) {
    const { store, runAction, log } = setup();
    await runAction('open_document', { id: 'resume' }, { source });
    assert.equal(log.chips.length, chip ? 1 : 0, `${source} chip`);
    assert.equal(store.getState().pendingEvents.length, event ? 1 : 0, `${source} event`);
  }
});

test('quiet events are structured, with no free text', async () => {
  const { store, runAction } = setup();
  await runAction('open_document', { id: 'resume' }, { source: 'deeplink' });
  await runAction('close_overlay', {}, { source: 'click' });
  await runAction('download', { id: 'resume' }, { source: 'slash' });
  assert.deepEqual(store.getState().pendingEvents, [
    { source: 'click', action: 'close_overlay', args: {} },
    { source: 'slash', action: 'download', args: { id: 'resume' } },
  ]);
});

test('open_link opens the resolved URL', async () => {
  const { runAction, log } = setup();
  const result = await runAction('open_link', { target: 'portfolio.code' }, { source: 'click' });
  assert.equal(result.ok && result.status, 'opened');
  assert.deepEqual(log.opened, ['https://github.com/asbadatala/portfolio-website']);
});

test('agent open_link never calls window.open and always offers the link button', async () => {
  const { runAction, log } = setup({ openUrl: false });
  const result = await runAction('open_link', { target: 'linkedin' }, { source: 'llm' });
  assert.deepEqual(result, { ok: true, status: 'needs_click', url: content.profile.links.linkedin, latencyMs: 0 });
  assert.deepEqual(log.chips, ['open_link("linkedin") · 0ms']);
  assert.deepEqual(log.opened, []);
});

test('a blocked click still reports needs_click when window.open fails', async () => {
  const { runAction, log } = setup({ openUrl: false });
  const result = await runAction('open_link', { target: 'linkedin' }, { source: 'click' });
  assert.deepEqual(result, { ok: true, status: 'needs_click', url: content.profile.links.linkedin, latencyMs: 0 });
  assert.deepEqual(log.opened, [content.profile.links.linkedin]);
});

test('download fetches the résumé PDF', async () => {
  const { runAction, log } = setup();
  const result = await runAction('download', { id: 'resume' }, { source: 'click' });
  assert.equal(result.ok && result.status, 'started');
  assert.deepEqual(log.downloads, ['/objects/Ankit_Badatala_Resume_Dec_18.pdf']);
});

test('voice starts and ends once, and a failed start is a failed action', async () => {
  const { runAction, log } = setup();
  assert.equal((await runAction('start_voice', {}, { source: 'click' })).ok, true);
  const again = await runAction('start_voice', {}, { source: 'llm' });
  assert.equal(again.ok && again.status, 'already_on');
  assert.equal((await runAction('end_voice', {}, { source: 'llm' })).ok, true);
  const off = await runAction('end_voice', {}, { source: 'llm' });
  assert.equal(off.ok && off.status, 'already_off');
  assert.deepEqual([log.voiceStarts, log.voiceEnds], [1, 1]);

  const failing = setup({ voiceStarts: false });
  /** @type {ActionResult} */
  const result = await failing.runAction('start_voice', {}, { source: 'slash' });
  assert.deepEqual(result, { ok: false, error: 'the call did not start' });
  assert.deepEqual(failing.log.chips, []);
  assert.deepEqual(failing.store.getState().pendingEvents, []);
});

test('blocked links are named for the visitor', () => {
  assert.equal(linkName(content, 'linkedin'), 'LinkedIn');
  assert.equal(linkName(content, 'how-close.visit'), 'the site for How Close');
  assert.equal(linkName(content, 'living-dc.blog'), 'the blog post for Living DC');
  assert.equal(linkName(content, 'how-close.blog'), 'the blog post for How Close');
  assert.equal(linkName(content, 'portfolio.blog'), 'the blog post for AI-Powered Portfolio Website');
  assert.equal(linkName(content, 'osu-campus-simulator.blog'), 'the blog post for OSU Campus Simulator');
});

test('a chip reads as plain words, with the link it opened by name', () => {
  assert.equal(stepLabel('open_document("resume") · 140ms'), 'Opened the résumé');
  assert.equal(stepLabel('open_link("linkedin") · 3ms'), 'Opened LinkedIn');
  assert.equal(stepLabel('open_link("how-close.code") · 3ms'), 'Opened the code');
  assert.equal(stepLabel('close_overlay() · 3ms'), 'Closed the page');
  // An offered link hasn't opened anything yet.
  assert.equal(stepLabel('open_link("github") · 3ms', true), 'Found the GitHub link');
  assert.equal(stepLabel('open_link("living-dc.code") · 3ms', true), 'Found the link to the code');
});
