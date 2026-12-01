import { test } from 'node:test';
import assert from 'node:assert/strict';

import { PHONE_HOLD, PHONE_IN_VIDEO, coverPoint, nextCallHoldAction } from '../../public/js/desk.js';

test('the center of a cover-fitted video stays at the center of its box', () => {
  const video = { x: 1920, y: 1080, videoWidth: 3840, videoHeight: 2160 };
  for (const box of [
    { width: 1000, height: 1000 },
    { width: 960, height: 810 },
    { width: 400, height: 900 },
  ]) {
    const point = coverPoint(box, video);
    assert.ok(Math.abs(point.x - box.width / 2) < 1e-6);
    assert.ok(Math.abs(point.y - box.height / 2) < 1e-6);
  }
});

test('a corner of the video lands outside a box that crops it', () => {
  // A square box crops the sides of a 16:9 frame, so x=0 is left of the box.
  const point = coverPoint({ width: 1000, height: 1000 }, { x: 0, y: 0, videoWidth: 3840, videoHeight: 2160 });
  assert.ok(point.x < 0);
  assert.equal(point.y, 0);
  assert.ok(Math.abs(point.scale - 1000 / 2160) < 1e-9);
});

test('the phone point sits inside the call video, in the hold that keeps it at his ear', () => {
  assert.ok(PHONE_IN_VIDEO.x > 1500 && PHONE_IN_VIDEO.x < 2500);
  assert.ok(PHONE_IN_VIDEO.y > 500 && PHONE_IN_VIDEO.y < 1200);
  assert.ok(PHONE_HOLD.end - PHONE_HOLD.start < 1);
  assert.ok(PHONE_HOLD.start > 4 && PHONE_HOLD.end < 6);
});

test('the on-call clip seeks into the hold once, then freezes on the last frame', () => {
  let state = { frozen: false };
  const early = nextCallHoldAction(state, PHONE_HOLD.start - 0.2);
  assert.equal(early.seek, PHONE_HOLD.start);
  assert.equal(early.frozen, false);

  const hold = nextCallHoldAction(state, PHONE_HOLD.end + 0.01);
  assert.equal(hold.seek, PHONE_HOLD.end);
  assert.equal(hold.pause, true);
  assert.equal(hold.frozen, true);
  state = { frozen: true };

  const drift = nextCallHoldAction(state, PHONE_HOLD.end + 0.5);
  assert.equal(drift.seek, PHONE_HOLD.end);
  assert.equal(drift.pause, true);
  assert.equal(drift.frozen, true);

  const steady = nextCallHoldAction(state, PHONE_HOLD.end);
  assert.deepEqual(steady, { frozen: true });
});
