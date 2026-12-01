import { test } from 'node:test';
import assert from 'node:assert/strict';

import { PHONE_HOLD, PHONE_IN_VIDEO, coverPoint, phoneInFrame } from '../../public/js/desk.js';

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

test('the phone anchor scales from the measured plate onto the pickup frame', () => {
  const full = phoneInFrame(3840, 2160);
  assert.equal(full.x, PHONE_IN_VIDEO.x);
  assert.equal(full.y, PHONE_IN_VIDEO.y);
  const pickup = phoneInFrame(1920, 1080);
  assert.equal(pickup.x, PHONE_IN_VIDEO.x / 2);
  assert.equal(pickup.y, PHONE_IN_VIDEO.y / 2);
});
