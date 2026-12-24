import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, test } from '@playwright/test';

import { installMocks, openHome } from './mock-api.js';

const indexHtml = join(dirname(fileURLToPath(import.meta.url)), '../../public/index.html');
const SUBTITLE = "How I designed the AI agent on this site, which answers questions about my career by text or voice: the options I weighed, and what each one cost in money, speed and accuracy.";

test('extracts the real posts: an h1 and no script', async ({ page }) => {
  await page.goto('/');
  const posts = await page.evaluate(async () => {
    const spec = '/js/blog-extract.js';
    const { extractPost } = await import(spec);
    const voice = extractPost(await (await fetch('/content/blog/streaming-voice-ai-pipeline.html')).text());
    const close = extractPost(await (await fetch('/blog/how-close-data-center-proximity.html')).text());
    const livingDc = extractPost(await (await fetch('/blog/living-dc-many-public-data-feeds-one-3d-map.html')).text());
    return { voice, close, livingDc };
  });
  expect(posts.voice?.title).toBe('Designing a Voice AI Agent: Trade-offs and Benchmarks');
  expect(posts.voice?.html ?? '').not.toMatch(/<script/i);
  expect(posts.close?.title).toBe('How I Built How Close: One Address, Several Public Datasets');
  expect(posts.close?.subtitle).toContain('One address fans out');
  expect(posts.livingDc?.title).toBe('How I Built Living DC: Many Public Data Feeds, One 3D Map');
  expect(posts.livingDc?.subtitle).toContain('pinned and audited bake');
});

test('nav Projects and a Blog card click leave the chat alone', async ({ page }) => {
  await installMocks(page);
  await openHome(page);
  await page.locator('#desk-nav').getByRole('button', { name: 'Projects' }).click();
  await expect(page.locator('#projects-overlay')).toHaveAttribute('data-open', '');

  await page.locator('[data-project="portfolio"] a[data-kind="blog"]').click();
  await expect(page.locator('#reader-overlay')).toHaveAttribute('data-open', '');
  await expect(page.locator('.tool-step')).toHaveCount(0);
  await expect(page.locator('#chat-messages')).not.toContainText('You clicked');
  await expect(page.locator('#chat-messages .bubble-agent', { hasText: SUBTITLE })).toHaveCount(0);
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
  await expect(reader.locator('.reader-title')).toHaveText('Designing a Voice AI Agent: Trade-offs and Benchmarks');
  await expect(reader.locator('.reader-meta')).toHaveText(/^December 2026 · \d+ min read · Written by Ankit Badatala and /);
  await expect(page.locator('#chat-messages .bubble-agent', { hasText: SUBTITLE })).toHaveCount(0);
  await expect(page.locator('.bubble-agent').first()).toContainText('Hi! I’m Ankit’s AI agent');
  await expect(page.locator('.bubble-agent').nth(1)).toContainText('Living DC');
  expect(api.chats).toEqual([]);
  await expect(page.locator('#desk-nav')).toBeVisible();
  await expect(page.locator('.reader-crumb')).toHaveCount(0);
  await expect(page.locator('#chat-input')).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(page.locator('[data-project="portfolio"] a[data-kind="blog"]')).toBeFocused();
  await expect(reader).not.toHaveAttribute('data-open', '');

  await page.locator('#chat-input').fill('/blog portfolio');
  await page.locator('#chat-send-btn').click();
  await expect(reader).toHaveAttribute('data-open', '');
  await expect(page.locator('.tool-step').last()).toHaveAttribute('data-call', /open_post\("portfolio"\) · \d+ms/);
  await expect(page.locator('.bubble-agent', { hasText: SUBTITLE })).toHaveCount(1);
  expect(api.chats).toEqual([]);

  await page.keyboard.press('Escape');
  await page.locator('#chat-input').fill('open the blog');
  await page.locator('#chat-send-btn').click();
  await expect(reader).toHaveAttribute('data-open', '');
  await expect(page.locator('.tool-step').last()).toHaveAttribute('data-call', /open_post\("portfolio"\) · \d+ms/);
  await expect(page.locator('.bubble-agent', { hasText: 'The post is on the desk.' })).toBeVisible();
  await expect(page.locator('.bubble-agent', { hasText: SUBTITLE })).toHaveCount(1);
});

test('Living DC blog opens from the grid and from a shared post URL', async ({ page }) => {
  const LIVING_DC_TITLE = 'How I Built Living DC: Many Public Data Feeds, One 3D Map';
  await page.route('**/projects/*/blog', (route) => {
    if (route.request().resourceType() !== 'document') return route.continue();
    return route.fulfill({ path: indexHtml, contentType: 'text/html' });
  });
  const api = await installMocks(page);
  await openHome(page);
  await page.locator('#chat-input').click();
  await page.keyboard.type('/work');
  await page.keyboard.press('Enter');
  await page.locator('[data-project="living-dc"] a[data-kind="blog"]').click();
  const reader = page.locator('#reader-overlay');
  await expect(reader).toHaveAttribute('data-open', '');
  await expect(reader.locator('.reader-title')).toHaveText(LIVING_DC_TITLE);
  expect(api.chats).toEqual([]);

  await page.keyboard.press('Escape');
  await page.goto('/projects/living-dc/blog');
  await expect(reader).toHaveAttribute('data-open', '');
  await expect(reader.locator('.reader-title')).toHaveText(LIVING_DC_TITLE);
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
  await expect(reader.locator('.reader-title')).toHaveText('Designing a Voice AI Agent: Trade-offs and Benchmarks');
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

/** @param {import('@playwright/test').Page} page */
async function assertMobileReader(page) {
  const metrics = await page.evaluate(() => {
    const viewport = window.innerWidth;
    const sheet = document.querySelector('.reader-sheet');
    const body = document.querySelector('.reader-body');
    const scroll = document.querySelector('.reader-scroll');
    const paragraph = body?.querySelector('p');
    const sheetRect = sheet?.getBoundingClientRect();
    const overlay = document.querySelector('#reader-overlay');
    const overlayBottom = overlay?.getBoundingClientRect().bottom ?? 0;
    const collapsed = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--sheet-collapsed')) || 140;
    const paragraphRect = paragraph?.getBoundingClientRect();
    const scrollPad = scroll ? parseFloat(getComputedStyle(scroll).paddingBottom) : 0;
    const scrollPadInline = scroll
      ? parseFloat(getComputedStyle(scroll).paddingLeft) + parseFloat(getComputedStyle(scroll).paddingRight)
      : 0;
    const scrollClient = scroll?.clientWidth ?? 0;
    const paragraphRight = paragraphRect?.right ?? 0;
    const scrollRight = scroll?.getBoundingClientRect().right ?? 0;
    return {
      viewport,
      sheetWidth: sheetRect?.width ?? 0,
      scrollWidth: document.documentElement.scrollWidth,
      paragraphWidth: paragraphRect?.width ?? 0,
      textClearOfScrollbar: paragraphRight <= scrollRight - 4,
      scrollPadInline,
      scrollClient,
      readerAboveSheet: Math.abs(overlayBottom - (window.innerHeight - collapsed)) < 4,
      scrollPad,
      bodyFilter: body ? getComputedStyle(body).filter : '',
    };
  });
  // 40px margins each side at most, as on the résumé.
  expect(metrics.viewport - metrics.sheetWidth).toBeLessThanOrEqual(80);
  expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.viewport);
  expect(metrics.paragraphWidth).toBeGreaterThan(100);
  expect(metrics.textClearOfScrollbar).toBe(true);
  expect(metrics.scrollPadInline).toBeGreaterThanOrEqual(32);
  expect(metrics.readerAboveSheet).toBe(true);
  expect(metrics.scrollPad).toBeGreaterThanOrEqual(16);
  expect(metrics.bodyFilter).toBe('none');
  await expect(page.locator('.reader-body p').first()).toBeVisible();
}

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
  await assertMobileReader(page);
});

test('at 768px the mobile reader fills the desk without horizontal scroll', async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  await installMocks(page);
  await openHome(page);
  await page.locator('#chat-input').fill('/blog portfolio');
  await page.locator('#chat-send-btn').click();
  await expect(page.locator('#reader-overlay')).toHaveAttribute('data-open', '');
  await assertMobileReader(page);
});

test('a post is as wide as the résumé, at every window size', async ({ page }) => {
  await installMocks(page);
  // Pages slide in; without motion they are measured where they rest. A quick click here also
  // used to scroll the desk sideways and leave it there.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const width of [390, 768, 1280, 1728, 2560]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    await page.locator('[data-nav-action="open_document"]:visible').first().click();
    await expect(page.locator('#resume-overlay')).toHaveAttribute('data-open', '');
    const resume = await page.locator('.resume-sheet').boundingBox();
    await page.goto('/?view=projects');
    await page.locator('#projects-overlay a[href="/projects/portfolio/blog"]').first().click();
    await expect(page.locator('#reader-overlay')).toHaveAttribute('data-open', '');
    const post = await page.locator('.reader-sheet').boundingBox();
    expect([post?.x, post?.width], `${width}px window`).toEqual([resume?.x, resume?.width]);
  }
});

test('the two voice diagrams sit side by side, except on a phone', async ({ page }) => {
  await installMocks(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const width of [390, 768, 1024, 1280, 1728]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/?view=projects');
    await page.locator('#projects-overlay a[href="/projects/portfolio/blog"]').first().click();
    const diagrams = page.locator('.reader-body figure pre');
    await expect(diagrams).toHaveCount(2);
    const [left, right] = await diagrams.evaluateAll((all) => all.map((el) => el.getBoundingClientRect().top));
    expect(left === right, `${width}px window`).toBe(width > 390);
    const cut = await diagrams.evaluateAll((all) => all.some((el) => el.scrollWidth > el.clientWidth));
    expect(cut, `${width}px window`).toBe(false);
  }
});

test('a footnote in a post scrolls to its section without changing the address', async ({ page }) => {
  await installMocks(page);
  await page.goto('/?view=projects');
  await page.locator('#projects-overlay a[href="/projects/portfolio/blog"]').first().click();
  const heading = page.locator('.reader-body #prompt-caching');
  await expect(heading).not.toBeInViewport();
  await expect(page).toHaveURL(/\/projects\/portfolio\/blog$/);
  const address = page.url();
  await page.locator('.reader-body').getByRole('link', { name: '* With prompt caching.' }).click();
  await expect(heading).toBeInViewport();
  expect(page.url()).toBe(address);
});
