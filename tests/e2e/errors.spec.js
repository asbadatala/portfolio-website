import { expect, test } from '@playwright/test';
import { hitOffenders } from './audit.js';
import { installMocks, openHome } from './mock-api.js';

const limited = (/** @type {number} */ seconds) => (/** @type {import('@playwright/test').Route} */ route) =>
  route.fulfill({ status: 429, json: { detail: { error: 'Rate limit exceeded', retry_after: seconds } } });

/** @param {import('@playwright/test').Page} page */
async function send(page) {
  await page.locator('#chat-input').fill('hello');
  await page.locator('#chat-send-btn').click();
}

/** @param {import('@playwright/test').Page} page */
async function call(page) {
  await page.getByRole('button', { name: 'Use voice mode' }).click();
  await expect(page.locator('#call-bar')).toHaveAttribute('data-connected', '');
}

test('a minute’s limit shows one message, and holds the retry until it can work', async ({ page }) => {
  await installMocks(page);
  await page.route('**/api/chat', limited(2), { times: 1 });
  await openHome(page);
  await send(page);
  await expect(page.locator('.bubble-error')).toContainText('Give me 2 seconds, then try again.');
  await expect(page.locator('#notice')).toBeHidden();
  const retry = page.locator('.bubble-error .retry-btn');
  await expect(retry).toBeDisabled();
  await expect(retry).toHaveText(/Try again in \ds/);
  await expect(retry).toBeEnabled({ timeout: 4000 });
  await retry.click();
  await expect(page.locator('.bubble-agent', { hasText: 'Noted: hello' })).toBeVisible();
});

test('the day’s limit offers what still works instead of a retry', async ({ page }) => {
  await installMocks(page);
  await page.route('**/api/chat', limited(40000));
  await openHome(page);
  await send(page);
  const error = page.locator('.bubble-error');
  await expect(error).toContainText('today');
  await expect(error.getByRole('button', { name: 'Try again' })).toHaveCount(0);
  await expect(error.getByRole('link', { name: 'Email Ankit' })).toHaveAttribute('href', 'mailto:ankitbadatala2019@gmail.com');
  expect((await hitOffenders(page)).filter((item) => !item.allowed)).toEqual([]);
  await error.getByRole('button', { name: 'Open the résumé' }).click();
  await expect(page.locator('#desk')).toHaveAttribute('data-overlay', 'document');
});

test('a microphone message stays until dismissed, clear of the tooltip', async ({ page }) => {
  await installMocks(page);
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('no', 'NotAllowedError'));
  });
  await openHome(page);
  await page.clock.install();
  await page.getByRole('button', { name: 'Use voice mode' }).click();
  const notice = page.locator('#notice');
  await expect(notice).toContainText('Microphone permission denied');
  await expect(page.locator('#talk-btn .tip')).toBeHidden();
  await page.clock.runFor(60_000);
  await expect(notice).toBeVisible();
  expect((await hitOffenders(page)).filter((item) => !item.allowed)).toEqual([]);
  await notice.getByRole('button', { name: 'Dismiss' }).click();
  await expect(notice).toBeHidden();
  await expect(page.locator('#chat-input')).toBeFocused();
});

test('a promise to open a page is spoken before the follow-up reply arrives', async ({ page }) => {
  const api = await installMocks(page);
  /** @type {() => void} */
  let sendFollowUp = () => {};
  const followUp = new Promise((resolve) => (sendFollowUp = () => resolve(undefined)));
  await page.route('**/api/voice/chat', async (route) => {
    const second = Boolean(route.request().postDataJSON().tool_results?.length);
    if (second) await followUp;
    const events = second
      ? [{ content: 'It’s open.' }]
      : [
          { content: 'I’ll open the résumé.' },
          { tool_call: { id: 'call_resume', name: 'open_document', arguments: { id: 'resume' } } },
        ];
    const body = `${events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join('')}data: [DONE]\n\n`;
    await route.fulfill({ status: 200, contentType: 'text/event-stream', body });
  });
  await openHome(page);
  await call(page);
  await expect.poll(() => api.stt !== null).toBe(true);
  api.stt?.send(JSON.stringify({ type: 'TurnInfo', event: 'EndOfTurn', transcript: 'open his resume' }));

  await expect.poll(() => api.spoken.some((text) => text.includes('I’ll open the résumé.')), { timeout: 10_000 }).toBe(true);
  expect(api.spoken.at(-1)).toContain('"Flush"');
  expect(api.spoken.some((text) => text.includes('It’s open.'))).toBe(false);
  sendFollowUp();
  await expect.poll(() => api.spoken.some((text) => text.includes('It’s open.'))).toBe(true);
});

test('dropped speech recognition reconnects, and a second drop ends the call and says so', async ({ page }) => {
  const api = await installMocks(page);
  await openHome(page);
  await call(page);
  await expect.poll(() => api.stt !== null).toBe(true);
  const first = api.stt;
  const listen = new URL(first?.url() ?? '').searchParams;
  expect(listen.getAll('keyterm')).toContain('Ankit');
  expect(listen.get('model')).toBe('flux-general-en-v1.5');
  await first?.close({ code: 1011 });
  await expect.poll(() => api.stt !== first).toBe(true);
  await expect(page.locator('#call-label')).toHaveText(/Listening|Speaking/);
  api.stt?.send(JSON.stringify({ type: 'TurnInfo', event: 'EndOfTurn', transcript: 'still there' }));
  await expect(page.locator('.bubble-agent', { hasText: 'Heard: still there' })).toBeVisible({ timeout: 10_000 });

  await api.stt?.close({ code: 1011 });
  await expect(page.locator('#notice')).toContainText('The voice connection dropped. You can call again or keep typing.');
  await expect(page.locator('#talk-btn')).toBeVisible();
});

test('ending a call on purpose is not taken for a drop', async ({ page }) => {
  await installMocks(page);
  await openHome(page);
  await call(page);
  await page.getByRole('button', { name: 'End call' }).click();
  await expect(page.locator('#talk-btn')).toBeVisible();
  await expect(page.locator('#notice')).toBeHidden();
});

test('the day’s voice limit is said once, and the call ends with typing still open', async ({ page }) => {
  const api = await installMocks(page);
  await page.route('**/api/voice/chat', limited(40000));
  await openHome(page);
  await call(page);
  await expect.poll(() => api.stt !== null).toBe(true);
  api.stt?.send(JSON.stringify({ type: 'TurnInfo', event: 'EndOfTurn', transcript: 'hello' }));
  await expect(page.locator('.bubble-agent', { hasText: 'keep chatting by typing' })).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('#notice')).toContainText('Voice mode has reached its limit for today');
  await expect(page.locator('#talk-btn')).toBeVisible();
});
