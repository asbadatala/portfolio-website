import { expect, test } from '@playwright/test';

import { ask, installMocks, openHome } from './mock-api.js';

const RESUME_CHIP = /open_document\("resume"\) · \d+ms/;

/** @param {import('@playwright/test').Locator} locator */
async function boxOf(locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error('expected a box');
  return box;
}

test('every page links a favicon that resolves', async ({ page }) => {
  for (const path of ['/', '/blogs.html', '/blog/streaming-voice-ai-pipeline.html', '/blog/productivity-tools-2026.html']) {
    await page.goto(path);
    const icon = page.locator('head link[rel="icon"]').first();
    await expect(icon).toHaveAttribute('href', /.+/);
    const href = await icon.getAttribute('href');
    const res = await page.request.get(href ?? '');
    expect(res.ok()).toBe(true);
  }
});

test('on desktop the desk scene and chat panel fill the viewport with no bottom gap', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await installMocks(page);
  await openHome(page);

  const layout = await page.evaluate(() => {
    const scene = document.querySelector('.desk-scene');
    const panel = document.querySelector('#panel');
    if (!scene || !panel) throw new Error('missing layout nodes');
    const sceneBox = scene.getBoundingClientRect();
    const panelBox = panel.getBoundingClientRect();
    const vh = window.innerHeight;
    return {
      scrollH: document.documentElement.scrollHeight,
      sceneGap: vh - sceneBox.bottom,
      panelGap: vh - panelBox.bottom,
      panelWidth: panelBox.width,
    };
  });

  expect(layout.scrollH).toBeLessThanOrEqual(720 + 1);
  expect(layout.sceneGap).toBeLessThanOrEqual(1);
  expect(layout.panelGap).toBeLessThanOrEqual(1);
  expect(layout.panelWidth).toBeGreaterThan(570);
  expect(layout.panelWidth).toBeLessThan(582);
});

test('there is no top icon bar, and the greeting introduces Ankit', async ({ page }) => {
  await installMocks(page);
  await openHome(page);

  await expect(page.locator('nav, .social-links, .icon-bar, .top-bar')).toHaveCount(0);
  await expect(page.getByRole('link', { name: /github|linkedin|spotify/i })).toHaveCount(0);
  const title = await page.locator('h1').boundingBox();
  expect(title?.width ?? 0).toBeLessThanOrEqual(2);
  expect(title?.height ?? 0).toBeLessThanOrEqual(2);
  await expect(page.locator('.bubble-agent').first()).toContainText('Ankit’s agent');
  await expect(page.locator('.bubble-agent').first()).toContainText('senior AI engineer');
});

test('typing, /resume, and the suggestion open the résumé with the same chip', async ({ page }) => {
  const api = await installMocks(page);

  async function expectResume() {
    await expect(page.locator('#desk')).toHaveAttribute('data-overlay', 'document');
    await expect(page.locator('#resume-overlay')).toHaveAttribute('data-open', '');
    await expect(page.locator('.tool-step')).toHaveText(RESUME_CHIP);
  }

  await openHome(page);
  await page.locator('#chat-input').fill('open your résumé');
  await page.locator('#chat-send-btn').click();
  await expect(page.locator('.bubble-agent', { hasText: 'The résumé is on the desk.' })).toBeVisible();
  await expectResume();

  await openHome(page);
  api.chats.length = 0;
  await page.locator('#chat-input').click();
  await page.keyboard.type('/resume');
  await page.keyboard.press('Enter');
  await expectResume();
  expect(api.chats).toEqual([]);

  await openHome(page);
  await page.getByRole('button', { name: 'Open your résumé' }).click();
  await expect(page.locator('.bubble-visitor', { hasText: 'Open your résumé' })).toBeVisible();
  await expect(page.locator('.bubble-agent', { hasText: 'The résumé is on the desk.' })).toBeVisible();
  await expectResume();
});

test('the projects grid opens on a blurred desk, its pills are real links, and Back to desk closes it', async ({ page }) => {
  await installMocks(page);
  await openHome(page);
  await page.locator('#chat-input').click();
  await page.keyboard.type('/work');
  await page.keyboard.press('Enter');

  const overlay = page.locator('#projects-overlay');
  await expect(overlay).toHaveAttribute('data-open', '');
  await expect(overlay).toHaveCSS('backdrop-filter', 'blur(22px)');
  await expect(page.getByRole('heading', { name: /Projects/ })).toBeVisible();

  const pills = overlay.locator('a.pill');
  expect(await pills.count()).toBeGreaterThan(0);
  for (const pill of await pills.all()) {
    await expect(pill).toHaveAttribute('href', /^(?:https:\/\/|\/)/);
    await expect(pill).toHaveText(/Visit|Demo|Blog|Code/);
  }
  await expect(overlay.locator('a.pill', { hasText: 'Demo' })).toHaveCount(0);
  const portfolio = overlay.locator('[data-project="portfolio"]');
  await expect(portfolio.locator('a.pill')).toHaveText(['Visit', 'Blog', 'Code']);
  await expect(overlay.locator('[data-project="how-close"] a.pill')).toHaveText('Visit');
  await expect(overlay.locator('[data-project="mobile-app"] a.pill')).toHaveCount(0);

  await page.getByRole('button', { name: 'Back to desk' }).click();
  await expect(page.locator('#desk')).toHaveAttribute('data-overlay', 'none');
  await expect(overlay).not.toHaveAttribute('data-open', '');
});

test('clicking a project pill, then “tell me more about this one”, is about that project', async ({ page }) => {
  // Demo stays hidden until the video exists. Blog is the same open_link quiet event.
  const api = await installMocks(page);
  await openHome(page);
  await page.locator('#chat-input').click();
  await page.keyboard.type('/work');
  await page.keyboard.press('Enter');
  await expect(page.locator('#projects-overlay')).toHaveAttribute('data-open', '');

  const popup = page.waitForEvent('popup');
  await page.locator('[data-project="portfolio"] a.pill', { hasText: 'Blog' }).click();
  await (await popup).close();

  await page.locator('#chat-input').fill('tell me more about this one');
  await page.locator('#chat-send-btn').click();
  await expect(page.locator('.bubble-agent', { hasText: 'This one is portfolio.blog.' })).toBeVisible();

  const turn = api.chats.at(-1);
  expect(turn?.message).toBe('tell me more about this one');
  expect(turn?.events).toContainEqual({ source: 'click', action: 'open_link', args: { target: 'portfolio.blog' } });
  expect(turn?.ui_state).toMatchObject({ overlay: 'projects', mode: 'text' });
});

test('voice keeps the thread, shows the divider, and transcribes into bubbles', async ({ page }) => {
  test.setTimeout(45_000);
  const api = await installMocks(page);
  await openHome(page);
  await ask(page, 'What has Ankit shipped?');
  await ask(page, 'And what is he doing now?');

  await page.getByRole('button', { name: 'Talk to the agent', exact: true }).click();
  await expect(page.locator('.voice-divider-label')).toContainText('Voice mode on');
  await expect(page.locator('.bubble-agent', { hasText: 'You’re on voice now' })).toBeVisible();
  await expect(page.locator('.bubble-visitor', { hasText: 'What has Ankit shipped?' })).toBeVisible();
  await expect(page.locator('.bubble-visitor', { hasText: 'And what is he doing now?' })).toBeVisible();
  await expect.poll(() => api.stt !== null).toBe(true);

  api.stt?.send(JSON.stringify({ type: 'TurnInfo', event: 'Update', transcript: 'tell me about How Close' }));
  await expect(page.locator('.bubble-interim')).toHaveText('tell me about How Close');
  api.stt?.send(JSON.stringify({ type: 'TurnInfo', event: 'EndOfTurn', transcript: 'tell me about How Close' }));
  await expect(page.locator('.bubble-interim')).toHaveCount(0);
  await expect(page.locator('.bubble-visitor', { hasText: 'tell me about How Close' })).toBeVisible();
  await expect(page.locator('.bubble-agent', { hasText: 'Heard: tell me about How Close' })).toBeVisible();
});

test('mute, end call and AI-powered stay on screen with a long history', async ({ page }) => {
  test.setTimeout(45_000);
  await page.setViewportSize({ width: 1280, height: 640 });
  const api = await installMocks(page);
  await openHome(page);
  const paragraph = 'Tell me about the work behind this portfolio, in as much detail as you can. ';
  for (let i = 0; i < 6; i++) await ask(page, `${paragraph}${i}`);

  await page.getByRole('button', { name: 'Talk to the agent', exact: true }).click();
  await expect(page.locator('.voice-divider-label')).toContainText('Voice mode on');
  await expect.poll(() => api.stt !== null).toBe(true);

  const messages = page.locator('#chat-messages');
  const metrics = await messages.evaluate((el) => ({ scroll: el.scrollHeight, client: el.clientHeight }));
  expect(metrics.scroll).toBeGreaterThan(metrics.client);
  await messages.evaluate((el) => {
    el.scrollTop = 0;
  });

  const viewport = page.viewportSize();
  for (const selector of ['#mute-btn', '#end-call-btn']) {
    const control = page.locator(selector);
    await expect(control).toBeVisible();
    const box = await boxOf(control);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual((viewport?.height ?? 0) + 1);
    const id = await page.evaluate(
      ({ x, y }) => document.elementFromPoint(x, y)?.closest('button')?.id ?? '',
      { x: box.x + box.width / 2, y: box.y + box.height / 2 },
    );
    expect(id).toBe(selector.slice(1));
  }

  const powered = page.locator('.panel-footer span', { hasText: 'AI-powered' });
  await expect(powered).toBeVisible();
  const box = await boxOf(powered);
  expect(box.y + box.height).toBeLessThanOrEqual((viewport?.height ?? 0) + 1);
  const hit = await page.evaluate(
    ({ x, y }) => document.elementFromPoint(x, y)?.textContent ?? '',
    { x: box.x + box.width / 2, y: box.y + box.height / 2 },
  );
  expect(hit).toContain('AI-powered');
});

test('below 1024px the chat is a bottom sheet and overlays are full screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installMocks(page);
  await openHome(page);

  const panel = page.locator('#panel');
  await expect(panel).toHaveAttribute('data-sheet', 'collapsed');
  await expect(page.locator('#sheet-grip')).toBeVisible();
  const sheet = await boxOf(panel);
  expect(sheet.width).toBeGreaterThan(380);
  expect(sheet.y + sheet.height).toBeGreaterThan(830);
  expect(sheet.height).toBeLessThan(420);

  await page.goto('/?view=resume');
  await expect(page.locator('#resume-overlay')).toHaveAttribute('data-open', '');
  await expect(page.locator('#resume-overlay .overlay-close')).toBeVisible();
  const resume = await page.locator('#resume-overlay').boundingBox();
  expect(resume?.width ?? 0).toBeGreaterThan(380);
  expect(resume?.height ?? 0).toBeGreaterThan(800);

  await page.goto('/?view=projects');
  await expect(page.locator('#projects-overlay')).toHaveAttribute('data-open', '');
  const grid = await page.locator('#projects-overlay').boundingBox();
  expect(grid?.width ?? 0).toBeGreaterThan(380);
  expect(grid?.height ?? 0).toBeGreaterThan(800);
});

test('the keyboard reaches the input, runs a slash command, and closes the overlay', async ({ page }) => {
  await installMocks(page);
  await openHome(page);

  const input = page.locator('#chat-input');
  for (let i = 0; i < 12 && !(await input.evaluate((el) => el === document.activeElement)); i++) {
    await page.keyboard.press('Tab');
  }
  await expect(input).toBeFocused();
  await page.keyboard.type('/');
  await expect(page.locator('#slash-menu')).toBeVisible();
  await expect(page.locator('#slash-list [role="option"]').first()).toContainText('Résumé');
  await page.keyboard.press('Enter');
  await expect(page.locator('#desk')).toHaveAttribute('data-overlay', 'document');
  await expect(page.locator('.tool-step')).toHaveText(RESUME_CHIP);
  await page.keyboard.press('Escape');
  await expect(page.locator('#desk')).toHaveAttribute('data-overlay', 'none');
  await expect(input).toBeFocused();
});
