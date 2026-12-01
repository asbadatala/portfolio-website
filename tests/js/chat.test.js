import { test } from 'node:test';
import assert from 'node:assert/strict';

import { friendlyError } from '../../public/js/chat.js';

test('every transient failure offers a retry; an over-long message does not', () => {
  for (const kind of /** @type {const} */ (['server', 'offline', 'timeout', 'rate-limit'])) {
    assert.equal(friendlyError(kind).retry, true, kind);
  }
  assert.equal(friendlyError('too-long').retry, false);
});

test('error copy is friendly and never leaks a raw error', () => {
  for (const kind of /** @type {const} */ (['server', 'offline', 'timeout', 'rate-limit', 'too-long'])) {
    const { text } = friendlyError(kind);
    assert.ok(text.length > 20, kind);
    assert.doesNotMatch(text, /error|exception|\d{3}/i, kind);
  }
});
