import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { installMocks, openHome } from './mock-api.js';

/** @type {{key: string, value: string}[]} */
const headers = JSON.parse(readFileSync('vercel.json', 'utf8')).headers[0].headers;
const policy = headers.find((header) => header.key === 'Content-Security-Policy')?.value ?? '';

/**
 * Serves pages with the headers Vercel adds, and collects whatever the policy blocks.
 * @param {import('@playwright/test').Page} page
 */
async function withHeaders(page) {
  /** @type {string[]} */
  const blocked = [];
  page.on('console', (message) => {
    if (/Content Security Policy|Permissions-Policy/i.test(message.text())) blocked.push(message.text());
  });
  await page.route('**/*', async (route) => {
    if (route.request().resourceType() !== 'document') return route.fallback();
    if (!route.request().url().startsWith('http://localhost')) return route.fulfill({ body: 'framed' });
    const response = await route.fetch();
    const added = Object.fromEntries(headers.map(({ key, value }) => [key.toLowerCase(), value]));
    return route.fulfill({ response, headers: { ...response.headers(), ...added } });
  });
  return blocked;
}

test('the desk, chat, reader, videos and voice all work under the security policy', async ({ page }) => {
  const blocked = await withHeaders(page);
  const api = await installMocks(page);
  await openHome(page);
  await page.locator('#chat-input').fill('hello');
  await page.locator('#chat-send-btn').click();
  await expect(page.locator('.bubble-agent', { hasText: 'Noted: hello' })).toBeVisible();
  // Markdown needs both CDN libraries.
  expect(await page.evaluate(() => 'marked' in window && 'DOMPurify' in window)).toBe(true);

  await page.getByRole('button', { name: 'Projects', exact: true }).click();
  await page.locator('[data-project="living-dc"] a.pill', { hasText: 'LinkedIn' }).click();
  await expect(page.frameLocator('.video-lightbox-embed').locator('body')).toHaveText('framed');
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Use voice mode' }).click();
  await expect(page.locator('#call-bar')).toHaveAttribute('data-connected', '');
  await expect.poll(() => api.stt !== null).toBe(true);
  await page.getByRole('button', { name: 'End call' }).click();
  // The mock sockets never leave the page, so the real address is checked here.
  expect(policy).toContain("connect-src 'self' wss://api.deepgram.com");
  expect(blocked).toEqual([]);
});

for (const path of [
  '/resume/',
  '/blogs.html',
  '/desk/portfolio.html',
  '/desk/living-dc.html',
  '/desk/how-close.html',
  '/blog/how-close-data-center-proximity.html',
  '/blog/living-dc-many-public-data-feeds-one-3d-map.html',
  '/blog/productivity-tools-2026.html',
  '/content/blog/streaming-voice-ai-pipeline.html',
]) {
  test(`${path} loads with nothing blocked`, async ({ page }) => {
    const blocked = await withHeaders(page);
    await installMocks(page);
    await page.goto(path);
    await page.waitForLoadState('load');
    expect(blocked).toEqual([]);
  });
}

test('an injected script is refused', async ({ page }) => {
  const blocked = await withHeaders(page);
  await installMocks(page);
  await openHome(page);
  await page.evaluate(() => {
    const script = document.createElement('script');
    script.textContent = 'window.injected = true';
    document.body.append(script);
  });
  expect(await page.evaluate(() => 'injected' in window)).toBe(false);
  expect(blocked).toHaveLength(1);
});
