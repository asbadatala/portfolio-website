import { test } from 'node:test';
import assert from 'node:assert/strict';

import { displayUrl } from '../../public/js/overlays/resume.js';

test('links show as in frame 02, without scheme, www or trailing slash', () => {
  assert.equal(displayUrl('https://badatala.com'), 'badatala.com');
  assert.equal(displayUrl('https://www.linkedin.com/in/ankit-badatala/'), 'linkedin.com/in/ankit-badatala');
  assert.equal(displayUrl('https://github.com/asbadatala'), 'github.com/asbadatala');
});
