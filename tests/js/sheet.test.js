import { test } from 'node:test';
import assert from 'node:assert/strict';

import { settleSheet, slideDuration } from '../../public/js/sheet.js';

const sizes = { collapsedHeight: 140, fullHeight: 840 };

test('a slow release settles on the nearer state', () => {
  assert.equal(settleSheet({ ...sizes, height: 480, velocity: 0 }), 'collapsed');
  assert.equal(settleSheet({ ...sizes, height: 500, velocity: 0.1 }), 'full');
});

test('a flick settles in its direction wherever it is released', () => {
  assert.equal(settleSheet({ ...sizes, height: 200, velocity: 0.8 }), 'full');
  assert.equal(settleSheet({ ...sizes, height: 800, velocity: -0.8 }), 'collapsed');
});

test('a slide starts at the finger’s speed and stays between 200ms and 380ms', () => {
  // An ease-out cubic starts at 3 × distance / duration.
  assert.equal(slideDuration(-450, -4.5), 300);
  assert.equal(slideDuration(-450, -20), 200, 'a hard flick is still at least 200ms');
  assert.equal(slideDuration(700, 0), 380, 'a tap has no speed and starts at 0.8px/ms, capped at 380ms');
  assert.equal(slideDuration(30, 0), 200, 'a short spring back is not over in a frame');
});
