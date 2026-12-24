import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  MAX_TOOL_ROUNDS,
  createLinkOfferTurn,
  fallbackToRun,
  friendlyError,
  isLongWait,
  replyLinkAllow,
  replyLinkAllowed,
  retryAfterOf,
  runTurn,
  toolResult,
  uiStateForServer,
} from '../../public/js/chat.js';
import { initialState } from '../../public/js/store.js';

/** @typedef {import('../../public/js/store.js').UiState} UiState */
/** @typedef {import('../../public/js/chat.js').ToolCall} ToolCall */
/** @typedef {import('../../public/js/actions.js').ActionResult} ActionResult */

test('link offer dedupe is per assistant turn, not for the whole session', () => {
  const first = createLinkOfferTurn();
  assert.equal(first.tryOffer('github'), true);
  assert.equal(first.tryOffer('github'), false);
  assert.equal(first.tryOffer('linkedin'), true);

  const second = createLinkOfferTurn();
  assert.equal(second.tryOffer('github'), true);
});

test('every transient failure offers a retry; an over-long message does not', () => {
  for (const kind of /** @type {const} */ (['server', 'offline', 'timeout', 'rate-limit'])) {
    assert.equal(friendlyError(kind).retry, true, kind);
  }
  assert.equal(friendlyError('too-long').retry, false);
});

test('error copy is friendly and never leaks a raw error', () => {
  for (const kind of /** @type {const} */ (['server', 'offline', 'timeout', 'rate-limit', 'daily-limit', 'too-long'])) {
    const { text } = friendlyError(kind);
    assert.ok(text.length > 20, kind);
    assert.doesNotMatch(text, /error|exception|\d{3}/i, kind);
  }
});

/**
 * A streamed response whose body arrives in the given pieces, so lines can split across reads.
 * @param {string[]} pieces
 */
function sseResponse(pieces) {
  const encoder = new TextEncoder();
  const body = new ReadableStream({
    start(controller) {
      for (const piece of pieces) controller.enqueue(encoder.encode(piece));
      controller.close();
    },
  });
  return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });
}

/** @param {...object} payloads */
const sse = (...payloads) => [...payloads.map((p) => `data: ${JSON.stringify(p)}\n\n`), 'data: [DONE]\n\n'];

const OPEN_RESUME = { id: 'call_1', name: 'open_document', arguments: { id: 'resume' } };

/**
 * Runs a turn against scripted responses and records what the browser did.
 * @param {Response[]} responses
 * @param {{state?: UiState, result?: (call: ToolCall) => ActionResult}} [options]
 */
async function turn(responses, { state = initialState, result } = {}) {
  /** @type {any[]} */ const bodies = [];
  /** @type {ToolCall[]} */ const ran = [];
  /** @type {string[]} */ const content = [];
  /** @type {number[]} */ const sent = [];
  let current = state;
  const outcome = await runTurn({
    message: 'open your résumé',
    sessionId: 's1',
    async post(body) {
      bodies.push(body);
      return /** @type {Response} */ (responses.shift());
    },
    getState: () => current,
    eventsSent: (count) => sent.push(count),
    async runTool(call) {
      ran.push(call);
      current = { ...current, overlay: { kind: 'document', id: 'resume' } };
      return result ? result(call) : { ok: true, status: 'opened', latencyMs: 140 };
    },
    onContent: (text) => content.push(text),
    onToolResult() {},
    onChunk() {},
    onRound() {},
  });
  return { outcome, bodies, ran, content, sent };
}

test('a plain answer streams content and sends the desk and quiet events once', async () => {
  const state = {
    ...initialState,
    overlay: /** @type {const} */ ({ kind: 'projects', layout: 'grid' }),
    focusedProject: 'portfolio',
    pendingEvents: [{ source: /** @type {const} */ ('click'), action: 'open_post', args: { slug: 'portfolio' } }],
  };
  const { outcome, bodies, content, sent, ran } = await turn([sseResponse(sse({ content: 'It’s ' }, { content: 'this site.' }))], { state });

  assert.deepEqual(outcome, { kind: 'done' });
  assert.deepEqual(content, ['It’s ', 'this site.']);
  assert.deepEqual(ran, []);
  assert.deepEqual(sent, [1]);
  assert.deepEqual(bodies, [
    {
      message: 'open your résumé',
      session_id: 's1',
      ui_state: { overlay: 'projects', focused_project: 'portfolio', post: null, mode: 'text' },
      events: [{ source: 'click', action: 'open_post', args: { slug: 'portfolio' } }],
    },
  ]);
});

test('a tool_call runs in the browser, then a continuation carries the result back', async () => {
  const { outcome, bodies, ran, content } = await turn([
    sseResponse(sse({ tool_call: OPEN_RESUME })),
    sseResponse(sse({ content: 'It’s on the desk.' })),
  ]);

  assert.deepEqual(outcome, { kind: 'done' });
  assert.deepEqual(ran, [OPEN_RESUME]);
  assert.deepEqual(content, ['It’s on the desk.']);
  assert.equal(bodies.length, 2);
  assert.equal('tool_results' in bodies[0], false);
  assert.deepEqual(bodies[1], {
    message: 'open your résumé',
    session_id: 's1',
    ui_state: { overlay: 'resume', focused_project: null, post: null, mode: 'text' },
    events: [],
    tool_results: [{ ...OPEN_RESUME, ok: true, status: 'opened' }],
  });
});

test('a tool_call split across network reads still arrives whole', async () => {
  const line = `data: ${JSON.stringify({ tool_call: OPEN_RESUME })}\n\n`;
  const { ran } = await turn([
    sseResponse([line.slice(0, 20), line.slice(20), 'data: [DONE]\n\n']),
    sseResponse(sse({ content: 'Done.' })),
  ]);
  assert.deepEqual(ran, [OPEN_RESUME]);
});

test('blocked tabs and failed actions go back as needs_click and failed', async () => {
  const link = { id: 'call_1', name: 'open_link', arguments: { target: 'linkedin' } };
  const blocked = await turn([sseResponse(sse({ tool_call: link })), sseResponse(sse({ content: 'Here’s the link.' }))], {
    result: () => ({ ok: true, status: 'needs_click', latencyMs: 3, url: 'https://www.linkedin.com/in/ankit-badatala/' }),
  });
  assert.deepEqual(blocked.bodies[1].tool_results, [{ ...link, ok: true, status: 'needs_click' }]);

  const failed = await turn([sseResponse(sse({ tool_call: OPEN_RESUME })), sseResponse(sse({ content: 'Sorry.' }))], {
    result: () => ({ ok: false, error: '"id" must be one of: (none yet, content not loaded)' }),
  });
  assert.deepEqual(failed.bodies[1].tool_results, [{ ...OPEN_RESUME, ok: false, status: 'failed' }]);
});

test(`the browser runs at most ${MAX_TOOL_ROUNDS} tool calls per turn`, async () => {
  const again = () => sseResponse(sse({ tool_call: OPEN_RESUME }));
  const { ran, bodies, outcome } = await turn([again(), again(), again()]);
  assert.equal(ran.length, MAX_TOOL_ROUNDS);
  assert.equal(bodies.length, MAX_TOOL_ROUNDS + 1);
  assert.equal(bodies.at(-1).tool_results.length, MAX_TOOL_ROUNDS);
  assert.deepEqual(outcome, { kind: 'done' });
});

test('end_voice runs locally and ends the turn with no follow-up request', async () => {
  const call = { id: 'call_1', name: 'end_voice', arguments: {} };
  const { outcome, bodies, ran, content } = await turn([
    sseResponse(sse({ content: 'Talk soon. ' }, { tool_call: call })),
  ]);

  assert.deepEqual(outcome, { kind: 'done' });
  assert.deepEqual(ran, [call]);
  assert.deepEqual(content, ['Talk soon. ']);
  assert.equal(bodies.length, 1);
  assert.equal('tool_results' in bodies[0], false);
});

test('an SSE error or a refused request ends the turn without running anything', async () => {
  const errored = await turn([sseResponse(sse({ error: 'The model is unavailable right now.' }))]);
  assert.deepEqual(errored.outcome, { kind: 'stream-error' });

  const limited = await turn([new Response('slow down', { status: 429 })], {
    state: { ...initialState, pendingEvents: [{ source: 'click', action: 'close_overlay', args: {} }] },
  });
  assert.deepEqual(limited.outcome, { kind: 'http', status: 429 });
  assert.deepEqual(limited.sent, [], 'events stay queued for the next request');
  assert.deepEqual(limited.ran, []);
});

test('a suggestion’s fallback runs only when its turn failed and nothing else acted', () => {
  const fallback = { action: 'open_document', args: { id: 'resume' } };
  assert.equal(fallbackToRun(fallback, { failed: true, acted: false }), fallback);
  assert.equal(fallbackToRun(fallback, { failed: false, acted: false }), null, 'the LLM answered');
  assert.equal(fallbackToRun(fallback, { failed: true, acted: true }), null, 'a tool call already acted');
  assert.equal(fallbackToRun(null, { failed: true, acted: false }), null, 'typed messages have none');
});

test('a reply link has to be in the content file or on this site', () => {
  const content = JSON.parse(readFileSync(new URL('../../public/content/portfolio.json', import.meta.url), 'utf8'));
  const allow = replyLinkAllow(content);

  assert.equal(replyLinkAllowed('https://howclose.vercel.app', allow), true);
  assert.equal(replyLinkAllowed('https://www.linkedin.com/in/ankit-badatala', allow), true, 'trailing slash is optional');
  assert.equal(replyLinkAllowed('https://github.com/asbadatala/portfolio-website', allow), true);
  assert.equal(replyLinkAllowed('/blog/streaming-voice-ai-pipeline.html', allow), true);
  assert.equal(replyLinkAllowed('https://badatala.com/blog/streaming-voice-ai-pipeline.html', allow), true);

  assert.equal(replyLinkAllowed('https://evil.example/phish', allow), false);
  assert.equal(replyLinkAllowed('https://github.com/asbadatala/other', allow), false);
  assert.equal(replyLinkAllowed('javascript:alert(1)', allow), false);
  assert.equal(replyLinkAllowed('//evil.example', allow), false);
  assert.equal(replyLinkAllowed('https://howclose.vercel.app.evil.example', allow), false);
});

test('the desk and results are reported in the server’s shape', () => {
  assert.deepEqual(uiStateForServer(initialState), { overlay: 'none', focused_project: null, post: null, mode: 'text' });
  assert.deepEqual(uiStateForServer({ ...initialState, overlay: { kind: 'post', id: 'how-close' } }), {
    overlay: 'post',
    focused_project: null,
    post: 'how-close',
    mode: 'text',
  });
  assert.deepEqual(toolResult(OPEN_RESUME, { ok: true, status: 'already_open', latencyMs: 0 }), {
    ...OPEN_RESUME,
    ok: true,
    status: 'already_open',
  });
});

test('a rate limit says how long to wait, and a day’s limit offers no retry', async () => {
  assert.match(friendlyError('rate-limit', 35).text, /Give me 35 seconds/);
  assert.match(friendlyError('rate-limit', 1).text, /Give me 1 second,/);
  assert.equal(friendlyError('daily-limit').retry, false);
  assert.equal(isLongWait(60), false);
  assert.equal(isLongWait(40000), true);
  assert.equal(isLongWait(undefined), false);
  assert.equal(await retryAfterOf(Response.json({ detail: { retry_after: 34.2 } })), 35);
  assert.equal(await retryAfterOf(new Response('slow down')), undefined);
});
