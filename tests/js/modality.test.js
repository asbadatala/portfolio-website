import { test } from 'node:test';
import assert from 'node:assert/strict';

import { syncModality } from '../../public/js/overlays/modality.js';

function fakeOverlay() {
  /** @type {Record<string, string>} */
  const attrs = {};
  return {
    attrs,
    setAttribute: (/** @type {string} */ name, /** @type {string} */ value) => {
      attrs[name] = value;
    },
    removeAttribute: (/** @type {string} */ name) => {
      delete attrs[name];
    },
  };
}

test('below 1024px both overlays are modal and an open one makes the chat inert', () => {
  const panel = { inert: false };
  const overlays = [fakeOverlay(), fakeOverlay()];
  syncModality({ fullScreen: true, overlayOpen: true, panel, overlays });
  assert.equal(panel.inert, true);
  assert.deepEqual(overlays.map((o) => o.attrs['aria-modal']), ['true', 'true']);

  syncModality({ fullScreen: true, overlayOpen: false, panel, overlays });
  assert.equal(panel.inert, false, 'a closed overlay leaves the chat usable');
  assert.deepEqual(overlays.map((o) => o.attrs['aria-modal']), ['true', 'true']);
});

test('on desktop the overlays sit beside a usable chat, so they are not modal', () => {
  const panel = { inert: true };
  const overlays = [fakeOverlay(), fakeOverlay()];
  syncModality({ fullScreen: true, overlayOpen: true, panel, overlays });
  syncModality({ fullScreen: false, overlayOpen: true, panel, overlays });
  assert.equal(panel.inert, false);
  assert.deepEqual(overlays.map((o) => 'aria-modal' in o.attrs), [false, false]);
});
