import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createConversation } from '../../public/js/realtime.js';
import { SPOKEN_FALLBACK } from '../../public/js/voice.js';

const flush = () => new Promise((resolve) => setImmediate(resolve));

/** @param {{sync?: (turns: any[]) => Promise<any>, result?: any}} [options] */
function setup({ sync, result = { ok: true, status: 'opened', latencyMs: 1 } } = {}) {
  /** @type {any[]} */
  const sent = [];
  /** @type {any[]} */
  const synced = [];
  /** @type {any[]} */
  const ran = [];
  /** @type {string[]} */
  const thread = [];
  /** @type {string[]} */
  const states = [];
  const talk = createConversation({
    desk: 'bare desk',
    send: (event) => sent.push(event),
    sync: (turns) => {
      if (turns.length) synced.push(...turns);
      return sync ? sync(turns) : Promise.resolve({ desk: 'bare desk', events: [] });
    },
    runTool: async (call) => {
      ran.push(call);
      return result;
    },
    openVisitorTurn() {
      const at = thread.push('visitor: …') - 1;
      return {
        set: (text) => {
          thread[at] = `visitor: ${text}`;
        },
        remove: () => {
          thread[at] = 'removed';
        },
      };
    },
    onAgentText: (text) => thread.push(`agent: ${text}`),
    onAgentEnd() {},
    onState: (state) => states.push(state),
    apologize: () => thread.push('spoken apology'),
  });
  return { talk, sent, synced, ran, thread, states };
}

const message = (/** @type {string} */ transcript) => ({ type: 'message', content: [{ type: 'output_audio', transcript }] });
const functionCall = (/** @type {string} */ name, /** @type {object} */ args = {}) => ({
  type: 'function_call',
  name,
  call_id: 'call_1',
  arguments: JSON.stringify(args),
});
const done = (/** @type {object[]} */ output, status = 'completed', extra = {}) => ({
  type: 'response.done',
  response: { id: 'r1', status, output, ...extra },
});
/** @param {ReturnType<typeof setup>['talk']} talk @param {string} [words] */
function hear(talk, words) {
  talk.handle({ type: 'input_audio_buffer.speech_started' });
  talk.handle({ type: 'input_audio_buffer.speech_stopped' });
  talk.handle({ type: 'input_audio_buffer.committed', item_id: 'i1' });
  if (words) transcript(talk, words);
}
/** @param {ReturnType<typeof setup>['talk']} talk @param {string} words */
function transcript(talk, words) {
  talk.handle({ type: 'conversation.item.input_audio_transcription.completed', item_id: 'i1', transcript: words });
}

test('a tool call runs on the page, and its result and the new screen go back before the reply', async () => {
  const { talk, sent, ran, synced } = setup({ sync: async () => ({ desk: 'résumé open', events: [] }) });
  hear(talk, 'Open his résumé');
  talk.handle(done([message('I’ll open it.'), functionCall('open_document', { id: 'resume' })]));
  await flush();
  assert.deepEqual(ran, [{ id: 'call_1', name: 'open_document', arguments: { id: 'resume' } }]);
  assert.deepEqual(sent.map((event) => event.item?.type ?? event.type), ['function_call_output', 'message', 'response.create']);
  assert.equal(sent[0].item.output, '{"ok":true,"status":"opened"}');
  assert.deepEqual(sent[1].item, { type: 'message', role: 'system', content: [{ type: 'input_text', text: 'résumé open' }] });
  assert.deepEqual(synced, [
    { role: 'user', content: 'Open his résumé' },
    { role: 'assistant', content: 'I’ll open it.' },
    { role: 'tool', name: 'open_document', arguments: { id: 'resume' }, status: 'opened' },
  ]);
});

test('a failed action is reported as failed, never as done', async () => {
  const { talk, sent, synced } = setup({ result: { ok: false, error: 'secret detail' } });
  hear(talk, 'Open it');
  talk.handle(done([functionCall('open_document', { id: 'nope' })]));
  await flush();
  assert.equal(sent[0].item.output, '{"ok":false,"status":"failed"}');
  assert.deepEqual(synced, [{ role: 'user', content: 'Open it' }]);
});

test('after two rounds of tools the reply must be in words', async () => {
  const { talk, sent } = setup();
  hear(talk, 'Open it');
  for (let i = 0; i < 2; i++) {
    talk.handle(done([functionCall('open_document', { id: 'resume' })]));
    await flush();
  }
  const replies = sent.filter((event) => event.type === 'response.create');
  assert.deepEqual(replies.map((event) => event.response), [undefined, { tool_choice: 'none' }]);
});

test('the visitor’s bubble keeps its place when the reply starts before the transcript', async () => {
  const { talk, thread, synced } = setup();
  hear(talk);
  talk.handle({ type: 'response.output_audio_transcript.delta', response_id: 'r1', delta: 'Hello.' });
  talk.handle(done([message('Hello.')]));
  await flush();
  assert.deepEqual(synced, []);
  transcript(talk, 'Hi there');
  await flush();
  assert.deepEqual(thread, ['visitor: Hi there', 'agent: Hello.']);
  assert.deepEqual(synced, [{ role: 'user', content: 'Hi there' }, { role: 'assistant', content: 'Hello.' }]);
});

test('a noise with no words leaves no bubble and no history', async () => {
  const { talk, thread, synced } = setup();
  hear(talk, ' ');
  talk.handle(done([]));
  await flush();
  assert.deepEqual(thread, ['removed']);
  assert.deepEqual(synced, []);
});

test('a reply cut off by the visitor runs no tool', async () => {
  const { talk, ran } = setup();
  hear(talk, 'Open it');
  talk.handle(done([functionCall('open_document', { id: 'resume' })], 'cancelled'));
  await flush();
  assert.deepEqual(ran, []);
});

test('hanging up waits for the goodbye, and asks for no further reply', async () => {
  const { talk, ran, sent } = setup();
  hear(talk, 'Bye');
  talk.handle({ type: 'output_audio_buffer.started' });
  talk.handle(done([message('Bye!'), functionCall('end_voice')]));
  await flush();
  assert.deepEqual(ran, []);
  talk.handle({ type: 'output_audio_buffer.stopped' });
  talk.close();
  await flush();
  assert.deepEqual(sent.filter((event) => event.type === 'response.create'), []);
});

test('end_voice runs once the goodbye has played', async () => {
  const { talk, ran } = setup();
  hear(talk, 'Bye');
  talk.handle({ type: 'output_audio_buffer.started' });
  talk.handle(done([functionCall('end_voice')]));
  talk.handle({ type: 'output_audio_buffer.stopped' });
  await flush();
  assert.equal(ran[0].name, 'end_voice');
});

test('the greeting is spoken but not shown or saved twice', async () => {
  const { talk, sent, thread, synced } = setup();
  talk.say('Hello!');
  assert.equal(sent[0].response.tool_choice, 'none');
  talk.handle({ type: 'response.created', response: { id: 'r1', metadata: sent[0].response.metadata } });
  talk.handle({ type: 'response.output_audio_transcript.delta', response_id: 'r1', delta: 'Hello!' });
  talk.handle(done([message('Hello!')]));
  await flush();
  assert.deepEqual(thread, []);
  assert.deepEqual(synced, []);
});

test('a click on the page is told to the model without asking for a reply', async () => {
  const { talk, sent } = setup({ sync: async () => ({ desk: 'grid open', events: ['[user clicked: x]'] }) });
  talk.deskChanged();
  await flush();
  assert.deepEqual(sent.map((event) => event.type), ['conversation.item.create']);
  assert.equal(sent[0].item.content[0].text, '[user clicked: x]\n\ngrid open');
});

test('a tapped suggestion resolves when its reply ends, and is refused mid-reply', async () => {
  const { talk } = setup();
  const turn = talk.ask('Show his projects');
  assert.deepEqual(await talk.ask('Again'), { busy: true });
  talk.handle(done([message('Sure.')]));
  assert.deepEqual(await turn, { failed: false, acted: false });
});

test('a failed reply says so and lets the suggestion fall back', async () => {
  const { talk, thread } = setup();
  const turn = talk.ask('Show his projects');
  talk.handle(done([], 'failed'));
  assert.deepEqual(await turn, { failed: true, acted: false });
  assert.deepEqual(thread.slice(-2), [`agent: ${SPOKEN_FALLBACK}`, 'spoken apology']);
});

test('a rate-limited reply is tried once more', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { talk, sent, thread } = setup();
  const limited = { status_details: { error: { code: 'rate_limit_exceeded' } } };
  hear(talk, 'Hi');
  talk.handle(done([], 'failed', limited));
  t.mock.timers.tick(3000);
  assert.equal(sent.filter((event) => event.type === 'response.create').length, 1);
  talk.handle(done([], 'failed', limited));
  assert.deepEqual(thread.slice(-2), [`agent: ${SPOKEN_FALLBACK}`, 'spoken apology']);
});

test('hanging up saves what was said and answers a waiting suggestion', async () => {
  const { talk, synced } = setup();
  const turn = talk.ask('Show his projects');
  talk.close();
  assert.deepEqual(await turn, { failed: false, acted: false });
  assert.deepEqual(synced, [{ role: 'user', content: 'Show his projects' }]);
});
