import { expect, test } from '@playwright/test';

import { installMocks, openHome } from './mock-api.js';

test('voice-on plays the pickup once and does not seek backward', async ({ page }) => {
  test.setTimeout(30_000);
  await installMocks(page);
  await openHome(page);
  await page.evaluate(() => {
    /** @type {{id: string, ev: string, currentTime: number}[]} */
    const log = [];
    /** @type {any} */ (window).__mediaLog = log;
    for (const id of ['call-answer-vid', 'desk-call']) {
      const video = /** @type {HTMLVideoElement} */ (document.getElementById(id));
      for (const ev of ['play', 'seeking', 'seeked']) {
        video.addEventListener(ev, () => {
          log.push({ id, ev, currentTime: video.currentTime });
        });
      }
    }
  });

  await page.getByRole('button', { name: 'Talk to the agent', exact: true }).click();
  await expect.poll(async () => page.locator('#call-answer-vid').evaluate((video) => {
    const el = /** @type {HTMLVideoElement} */ (video);
    return el.ended && el.paused;
  }), { timeout: 12_000 }).toBe(true);

  const after = await page.evaluate(() => {
    const answer = /** @type {HTMLVideoElement} */ (document.getElementById('call-answer-vid'));
    const call = /** @type {HTMLVideoElement} */ (document.getElementById('desk-call'));
    const log = /** @type {{id: string, ev: string, currentTime: number}[]} */ (
      /** @type {any} */ (window).__mediaLog
    );
    return {
      log,
      answerTime: answer.currentTime,
      answerDuration: answer.duration,
      answerActive: answer.classList.contains('active'),
      callActive: call.classList.contains('active'),
      callTime: call.currentTime,
    };
  });

  const plays = after.log.filter((entry) => entry.ev === 'play');
  expect(plays).toEqual([{ id: 'call-answer-vid', ev: 'play', currentTime: expect.any(Number) }]);
  const playIndex = after.log.findIndex((entry) => entry.ev === 'play');
  const seeksAfterPlay = after.log.slice(playIndex + 1).filter((entry) => entry.ev === 'seeking' || entry.ev === 'seeked');
  expect(seeksAfterPlay).toEqual([]);
  expect(after.answerActive).toBe(true);
  expect(after.callActive).toBe(false);
  expect(after.callTime).toBe(0);
  expect(after.answerDuration - after.answerTime).toBeLessThan(0.05);

  await page.getByRole('button', { name: 'End call' }).click();
  await expect.poll(() => page.locator('#call-end-vid').evaluate((video) => {
    const el = /** @type {HTMLVideoElement} */ (video);
    return !el.paused || el.currentTime > 0;
  })).toBe(true);
  await expect(page.locator('#call-answer-vid')).not.toHaveClass(/active/);
});
