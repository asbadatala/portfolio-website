import { expect, test } from '@playwright/test';
import { installMocks, openHome } from './mock-api.js';

/** Turns the flag on, and stands in for OpenAI's side of the WebRTC connection. @param {import('@playwright/test').Page} page */
async function installRealtime(page) {
  await page.route('**/api/voice/config', (route) => route.fulfill({ json: { engine: 'realtime' } }));
  await page.route('**/api/voice/realtime', (route) => route.fulfill({ json: { sdp: 'v=0', desk: 'bare desk' } }));
  await page.route('**/api/voice/realtime/sync', (route) => route.fulfill({ json: { desk: 'bare desk', events: [] } }));
  await page.addInitScript(() => {
    const w = /** @type {any} */ (window);
    w.sent = [];
    w.RTCPeerConnection = class {
      connectionState = 'connected';
      localDescription = { sdp: 'v=0 offer' };
      addTrack() {}
      createDataChannel() {
        const channel = {
          readyState: 'open',
          onopen: () => {},
          onmessage: /** @type {(event: any) => void} */ (() => {}),
          send: (/** @type {string} */ data) => w.sent.push(JSON.parse(data)),
        };
        w.fromModel = (/** @type {object} */ event) => channel.onmessage({ data: JSON.stringify(event) });
        setTimeout(() => channel.onopen(), 0);
        return channel;
      }
      async createOffer() {
        return {};
      }
      async setLocalDescription() {}
      async setRemoteDescription() {}
      close() {
        w.peerClosed = true;
      }
    };
  });
}

/** @param {import('@playwright/test').Page} page @param {object[]} events */
const fromModel = (page, events) =>
  page.evaluate((list) => list.forEach((event) => /** @type {any} */ (window).fromModel(event)), events);

test('with the flag on, a spoken request opens the page over the realtime call', async ({ page }) => {
  const api = await installMocks(page);
  await installRealtime(page);
  const configured = page.waitForResponse('**/api/voice/config');
  await openHome(page);
  await configured;
  await page.getByRole('button', { name: 'Use voice mode' }).click();
  await expect(page.locator('#call-bar')).toHaveAttribute('data-connected', '');
  await expect(page.locator('.voice-divider-label')).toContainText('Voice mode on');

  await fromModel(page, [
    { type: 'input_audio_buffer.speech_started' },
    { type: 'input_audio_buffer.committed', item_id: 'i1' },
  ]);
  await expect(page.locator('.bubble-interim')).toHaveText('…');
  await fromModel(page, [
    { type: 'response.output_audio_transcript.delta', response_id: 'r1', delta: 'I’ll open it now.' },
    { type: 'conversation.item.input_audio_transcription.completed', item_id: 'i1', transcript: 'Open Ankit’s résumé' },
    {
      type: 'response.done',
      response: {
        id: 'r1',
        status: 'completed',
        output: [{ type: 'function_call', name: 'open_document', call_id: 'c1', arguments: '{"id":"resume"}' }],
      },
    },
  ]);
  await expect(page.locator('#desk')).toHaveAttribute('data-overlay', 'document');
  await expect(page.locator('.bubble-visitor', { hasText: 'Open Ankit’s résumé' })).toBeVisible();
  await expect(page.locator('.tool-step', { hasText: 'Opened the résumé' })).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => /** @type {any} */ (window).sent.map((/** @type {any} */ e) => e.item?.type ?? e.type)))
    .toEqual(expect.arrayContaining(['function_call_output', 'response.create']));

  await page.getByRole('button', { name: 'End call' }).click();
  await expect(page.locator('#talk-btn')).toBeVisible();
  expect(await page.evaluate(() => /** @type {any} */ (window).peerClosed)).toBe(true);
  // Deepgram is never opened.
  expect(api.stt).toBeNull();
});

test('a day with too many calls says so and leaves the chat usable', async ({ page }) => {
  await installMocks(page);
  await installRealtime(page);
  await page.route('**/api/voice/realtime', (route) =>
    route.fulfill({ status: 429, json: { detail: { error: 'Rate limit exceeded', retry_after: 40000 } } }),
  );
  const configured = page.waitForResponse('**/api/voice/config');
  await openHome(page);
  await configured;
  await page.getByRole('button', { name: 'Use voice mode' }).click();
  await expect(page.locator('#notice')).toContainText('You can keep chatting by typing');
  await expect(page.locator('#talk-btn')).toBeVisible();
});
