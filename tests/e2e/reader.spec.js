import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, test } from '@playwright/test';

import { installMocks, openHome } from './mock-api.js';

const indexHtml = join(dirname(fileURLToPath(import.meta.url)), '../../public/index.html');
const SUBTITLE = 'Real-time speech recognition, LLM inference, and text-to-speech with interruption support and ultra low latency.';
const TITLE = 'AI-Powered Portfolio Website';

test('extracts the real posts: an h1 and no script', async ({ page }) => {
  await page.goto('/');
  const posts = await page.evaluate(async () => {
    const spec = '/js/blog-extract.js';
    const { extractPost } = await import(spec);
    const voice = extractPost(await (await fetch('/blog/streaming-voice-ai-pipeline.html')).text());
    const close = extractPost(await (await fetch('/blog/how-close-data-center-proximity.html')).text());
    return { voice, close };
  });
  expect(posts.voice?.title).toBe('How I Built a Streaming Voice AI Pipeline End-to-End');
  expect(posts.voice?.html ?? '').not.toMatch(/<script/i);
  expect(posts.close?.title).toBe('How I Built How Close: One Address, Several Public Datasets');
  expect(posts.close?.subtitle).toContain('One address fans out');
});

test('a Blog click, /blog and a mocked tool call open the same reader', async ({ page }) => {
  const api = await installMocks(page);
  await openHome(page);
  await page.locator('#chat-input').click();
  await page.keyboard.type('/work');
  await page.keyboard.press('Enter');
  await expect(page.locator('#projects-overlay')).toHaveAttribute('data-open', '');

  await page.locator('[data-project="portfolio"] a[data-kind="blog"]').click();
  const reader = page.locator('#reader-overlay');
  await expect(reader).toHaveAttribute('data-open', '');
  await expect(reader.locator('.reader-title')).toHaveText('How I Built a Streaming Voice AI Pipeline End-to-End');
  await expect(page.locator('.click-note')).toHaveText(`You clicked Blog on "${TITLE}"`);
  await expect(page.locator('.tool-step').last()).toHaveText(/open_post\("portfolio"\) · \d+ms/);
  await expect(page.locator('.bubble-agent', { hasText: SUBTITLE })).toBeVisible();
  await expect(page.locator('.bubble-agent').first()).toContainText('Hi — I’m Ankit’s agent');
  expect(api.chats).toEqual([]);
  await expect(page.locator('.reader-newtab')).toHaveAttribute('href', '/blog/streaming-voice-ai-pipeline.html');
  await expect(page.locator('#desk-nav')).toBeVisible();
  await expect(page.locator('#chat-input')).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(page.locator('[data-project="portfolio"] a[data-kind="blog"]')).toBeFocused();
  await expect(reader).not.toHaveAttribute('data-open', '');

  await page.locator('#chat-input').fill('/blog portfolio');
  await page.locator('#chat-send-btn').click();
  await expect(reader).toHaveAttribute('data-open', '');
  await expect(page.locator('.tool-step').last()).toHaveText(/open_post\("portfolio"\) · \d+ms/);
  await expect(page.locator('.bubble-agent', { hasText: SUBTITLE })).toHaveCount(2);
  await expect(page.locator('.click-note')).toHaveCount(1);
  expect(api.chats).toEqual([]);

  await page.keyboard.press('Escape');
  await page.locator('#chat-input').fill('open the blog');
  await page.locator('#chat-send-btn').click();
  await expect(reader).toHaveAttribute('data-open', '');
  await expect(page.locator('.tool-step').last()).toHaveText(/open_post\("portfolio"\) · \d+ms/);
  await expect(page.locator('.bubble-agent', { hasText: 'The post is on the desk.' })).toBeVisible();
  await expect(page.locator('.bubble-agent', { hasText: SUBTITLE })).toHaveCount(2);
});

test('a shared post URL shows the reader, and Back returns through the grid', async ({ page }) => {
  await page.route('**/projects/*/blog', (route) => {
    if (route.request().resourceType() !== 'document') return route.continue();
    return route.fulfill({ path: indexHtml, contentType: 'text/html' });
  });
  await installMocks(page);
  await page.goto('/projects/portfolio/blog');
  const reader = page.locator('#reader-overlay');
  await expect(reader).toHaveAttribute('data-open', '');
  await expect(reader.locator('.reader-title')).toHaveText('How I Built a Streaming Voice AI Pipeline End-to-End');
  await expect(page.locator('#chat-input')).toBeVisible();

  await page.goBack();
  await expect(page.locator('#projects-overlay')).toHaveAttribute('data-open', '');
  await expect(reader).not.toHaveAttribute('data-open', '');
  await page.goBack();
  await expect(page.locator('#desk')).toHaveAttribute('data-overlay', 'none');
});

test('summarize sends the open post, and a stack question leaves the reader open', async ({ page }) => {
  const api = await installMocks(page);
  await openHome(page);
  await page.locator('#chat-input').fill('/blog portfolio');
  await page.locator('#chat-send-btn').click();
  await expect(page.locator('#reader-overlay')).toHaveAttribute('data-open', '');

  await page.getByRole('button', { name: 'Summarize this post' }).click();
  await expect(page.locator('.bubble-agent', { hasText: 'Summary of portfolio.' })).toBeVisible();
  expect(api.chats.at(-1)?.ui_state).toMatchObject({ overlay: 'post', post: 'portfolio' });

  await page.getByRole('button', { name: 'What stack did he use?' }).click();
  await expect(page.locator('.bubble-agent', { hasText: 'Noted: What stack did he use?' })).toBeVisible();
  await expect(page.locator('#reader-overlay')).toHaveAttribute('data-open', '');
});

test('below 1024px the reader leaves the chat usable', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installMocks(page);
  await openHome(page);
  await page.locator('#chat-input').fill('/blog portfolio');
  await page.locator('#chat-send-btn').click();
  await expect(page.locator('#reader-overlay')).toHaveAttribute('data-open', '');
  await expect(page.locator('#chat-input')).toBeVisible();
  await expect(page.locator('#panel')).not.toHaveAttribute('inert', '');
  const hitsPanel = await page.locator('#chat-input').evaluate((input) => {
    const rect = input.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
    return Boolean(hit?.closest('#panel'));
  });
  expect(hitsPanel).toBe(true);
  await expect(page.locator('#desk-nav')).toBeVisible();
});
