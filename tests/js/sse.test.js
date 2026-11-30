import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parseSse, SSE_DONE } from '../../public/js/sse.js';

test('parses content, error and done events', () => {
  const { events, rest } = parseSse(
    'data: {"content":"Hi"}\n\ndata: {"error":"boom"}\n\ndata: [DONE]\n\n',
  );
  assert.deepEqual(events, [{ content: 'Hi' }, { error: 'boom' }, SSE_DONE]);
  assert.equal(rest, '');
});

test('returns an unterminated line as rest and completes it on the next read', () => {
  const first = parseSse('data: {"content":"Hel');
  assert.deepEqual(first.events, []);
  assert.equal(first.rest, 'data: {"content":"Hel');

  const second = parseSse(first.rest + 'lo"}\n\n');
  assert.deepEqual(second.events, [{ content: 'Hello' }]);
  assert.equal(second.rest, '');
});

test('reassembles a stream split at every byte', () => {
  const stream = 'data: {"content":"a"}\n\ndata: {"content":"b c"}\n\ndata: [DONE]\n\n';
  const events = [];
  let buffer = '';
  for (const char of stream) {
    const parsed = parseSse(buffer + char);
    events.push(...parsed.events);
    buffer = parsed.rest;
  }
  assert.deepEqual(events, [{ content: 'a' }, { content: 'b c' }, SSE_DONE]);
});

test('accepts CRLF line endings and data: without a space', () => {
  const { events } = parseSse('data:{"content":"x"}\r\n\r\n');
  assert.deepEqual(events, [{ content: 'x' }]);
});

test('skips comments, other fields, invalid JSON and non-object payloads', () => {
  const { events } = parseSse(
    ': keep-alive\nevent: message\ndata: not json\ndata: 42\ndata: ["a"]\ndata: {"content":"ok"}\n',
  );
  assert.deepEqual(events, [{ content: 'ok' }]);
});
