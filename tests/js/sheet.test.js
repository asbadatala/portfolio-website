import { test } from 'node:test';
import assert from 'node:assert/strict';

import { settleSheet } from '../../public/js/sheet.js';

const sizes = { collapsedHeight: 140, fullHeight: 840 };

test('a slow release settles on the nearer state', () => {
  assert.equal(settleSheet({ ...sizes, height: 480, velocity: 0 }), 'collapsed');
  assert.equal(settleSheet({ ...sizes, height: 500, velocity: 0.1 }), 'full');
});

test('a flick settles in its direction wherever it is released', () => {
  assert.equal(settleSheet({ ...sizes, height: 200, velocity: 0.8 }), 'full');
  assert.equal(settleSheet({ ...sizes, height: 800, velocity: -0.8 }), 'collapsed');
});
