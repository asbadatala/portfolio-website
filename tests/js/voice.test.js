import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  SPOKEN_FALLBACK,
  VOICE_GREETING_DELAY_MS,
  VOICE_HELLO,
  createDelayedGreeting,
  downsample,
  float32ToInt16,
  formatCallTime,
  int16BytesToFloat32,
  takeSentences,
} from '../../public/js/voice.js';

test('splits complete sentences and keeps the unfinished tail', () => {
  assert.deepEqual(takeSentences('Hi there. How are you? I am'), {
    sentences: ['Hi there. ', 'How are you? '],
    rest: 'I am',
  });
});

test('treats a newline after punctuation as a sentence end', () => {
  assert.deepEqual(takeSentences('Done!\nNext.\n'), { sentences: ['Done!\n', 'Next.\n'], rest: '' });
});

test('does not split decimals or a trailing period without a space', () => {
  assert.deepEqual(takeSentences('It cost 3.5 million.'), { sentences: [], rest: 'It cost 3.5 million.' });
});

test('reassembles sentences streamed one character at a time', () => {
  const text = 'One. Two! Three? Four';
  const sentences = [];
  let buffer = '';
  for (const char of text) {
    const parsed = takeSentences(buffer + char);
    sentences.push(...parsed.sentences);
    buffer = parsed.rest;
  }
  assert.deepEqual(sentences, ['One. ', 'Two! ', 'Three? ']);
  assert.equal(buffer, 'Four');
});

test('converts float samples to Linear16 and back, clamping out-of-range input', () => {
  const pcm = float32ToInt16(new Float32Array([0, 1, -1, 2, -2, 0.5]));
  assert.deepEqual([...pcm], [0, 32767, -32768, 32767, -32768, 16383]);

  const floats = int16BytesToFloat32(new Uint8Array(pcm.buffer));
  assert.equal(floats[0], 0);
  assert.equal(floats[2], -1);
  assert.ok(Math.abs(floats[5] - 0.5) < 1e-4);
});

test('reads Linear16 from an offset view and ignores a trailing odd byte', () => {
  const bytes = new Uint8Array([9, 0x00, 0x40, 0x00, 0xc0, 7]);
  const floats = int16BytesToFloat32(bytes.subarray(1, 6));
  assert.deepEqual([...floats], [0.5, -0.5]);
});

test('the call timer reads minutes and seconds', () => {
  assert.equal(formatCallTime(0), '00:00');
  assert.equal(formatCallTime(42_000), '00:42');
  assert.equal(formatCallTime(125_000), '02:05');
  assert.equal(formatCallTime(-10), '00:00');
});

test('the greeting is the brief’s first line, and a failure is a short spoken sentence', () => {
  assert.equal(
    VOICE_HELLO,
    'You’re on voice now. Ask me anything — I can still open things on the website screen while we talk.',
  );
  assert.equal(SPOKEN_FALLBACK.includes('['), false);
  assert.ok(SPOKEN_FALLBACK.split(/\s+/).length <= 15);
  assert.ok(SPOKEN_FALLBACK.endsWith('?'));
});

test('the voice greeting waits about one second and cancels on a quick hang-up', () => {
  assert.equal(VOICE_GREETING_DELAY_MS, 1000);
  /** @type {Array<{ fn: () => void, ms: number }>} */
  const scheduled = [];
  /** @type {(handler: () => void, timeout: number) => ReturnType<typeof setTimeout>} */
  const schedule = (fn, ms) => {
    scheduled.push({ fn, ms });
    return setTimeout(fn, ms);
  };
  const greeting = createDelayedGreeting({
    delayMs: 25,
    schedule,
    clear: clearTimeout,
  });
  let fired = false;
  greeting.arm(1, () => {
    fired = true;
  });
  assert.equal(scheduled.at(-1)?.ms, 25);
  assert.equal(greeting.cancelPending(), true);
  assert.equal(fired, false);
  greeting.arm(2, () => {
    fired = true;
  });
  greeting.bump();
  assert.equal(fired, false);
});

test('downsamples 48kHz to 16kHz without reading past the end', () => {
  const input = Float32Array.from({ length: 4096 }, (_, i) => i);
  const output = downsample(input, 48000, 16000);
  assert.equal(output.length, 1365);
  assert.equal(output[1], 3);
  assert.ok(output.every((sample) => Number.isFinite(sample)));
  assert.equal(downsample(input, 16000, 16000), input);
});
