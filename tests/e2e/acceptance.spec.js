import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, test } from '@playwright/test';

import { ask, installMocks, openHome } from './mock-api.js';

const indexHtml = join(dirname(fileURLToPath(import.meta.url)), '../../public/index.html');

const RESUME_CHIP = /open_document\("resume"\) · \d+ms/;

/** @param {import('@playwright/test').Locator} locator */
async function boxOf(locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error('expected a box');
  return box;
}

test('every page links a favicon that resolves', async ({ page }) => {
  await page.route('**/projects/*/blog', (route) => {
    if (route.request().resourceType() !== 'document') return route.continue();
    return route.fulfill({ path: indexHtml, contentType: 'text/html' });
  });
  for (const path of ['/', '/blogs.html', '/projects/portfolio/blog', '/blog/productivity-tools-2026.html']) {
    await page.goto(path);
    const icon = page.locator('head link[rel="icon"]').first();
    await expect(icon).toHaveAttribute('href', /.+/);
    const href = await icon.getAttribute('href');
    const res = await page.request.get(href ?? '');
    expect(res.ok()).toBe(true);
  }
});

const DESKTOP_SIZES = [
  { width: 1024, height: 768 },
  { width: 1100, height: 1000 },
  { width: 1366, height: 768 },
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
  { width: 3008, height: 1289 },
  { width: 3840, height: 2160 },
];

test('on desktop the marble fills the page, and the chat floats 24px inside its right edge', async ({ page }) => {
  test.setTimeout(90_000);
  await installMocks(page);
  for (const size of DESKTOP_SIZES) {
    const at = `${size.width}x${size.height}`;
    await page.setViewportSize(size);
    await openHome(page);
    // A browser extension can add elements to the page; they must not push it around.
    await page.evaluate(() => {
      const el = document.createElement('div');
      el.style.height = '200px';
      document.body.appendChild(el);
    });
    const desk = await boxOf(page.locator('#desk'));
    expect(desk, at).toEqual({ x: 0, y: 0, ...size });
    const panel = await boxOf(page.locator('#panel'));
    expect(panel.width, at).toBeCloseTo(Math.min(560, Math.max(400, size.width * 0.28)), 0);
    expect(size.width - panel.x - panel.width, at).toBeCloseTo(24, 0);
    expect(panel.y, at).toBeCloseTo(24, 0);
    expect(size.height - panel.y - panel.height, at).toBeCloseTo(24, 0);
    const footer = await boxOf(page.locator('.panel-footer'));
    expect(footer.y + footer.height, at).toBeLessThanOrEqual(panel.y + panel.height);

    // The chair back and the desk's edge sit at 732 and 1478 of the picture's 2587 units. Neither goes under the chat.
    const scene = await boxOf(page.locator('.desk-scene'));
    expect(scene.x + (732 / 2587) * scene.width, at).toBeGreaterThan(0);
    expect(scene.x + (1478 / 2587) * scene.width, at).toBeLessThan(panel.x);
    if (size.width / size.height > 1.3) {
      expect(scene.x, at).toBeLessThanOrEqual(1);
      expect(scene.y, at).toBeLessThanOrEqual(1);
      expect(scene.y + scene.height, at).toBeGreaterThanOrEqual(size.height - 1);
    }

    for (const [view, card] of [
      ['resume', '.resume-sheet'],
      ['projects', '.projects-grid'],
    ]) {
      await page.goto(`/?view=${view}`);
      await expect(page.locator(`#${view}-overlay`)).toHaveAttribute('data-open', '');
      const box = await boxOf(page.locator(card));
      expect(box.x, `${view} ${at}`).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width, `${view} ${at}`).toBeLessThan(panel.x);
      const nav = await boxOf(page.getByRole('navigation', { name: 'Quick links' }));
      expect(nav.x + nav.width, `${view} ${at}`).toBeLessThan(panel.x);
    }
  }
});

test('the desk nav opens the résumé, the grid and the profile links, and the greeting introduces Ankit', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installMocks(page);
  await openHome(page);

  const nav = page.getByRole('navigation', { name: 'Quick links' });
  await expect(nav).toBeVisible();
  for (const [name, href] of [
    ['GitHub', 'https://github.com/asbadatala'],
    ['LinkedIn', 'https://www.linkedin.com/in/ankit-badatala/'],
    ['Spotify', 'https://open.spotify.com/playlist/37i9dQZF1EId7X707AWDvX'],
  ]) {
    const link = nav.getByRole('link', { name: `${name} ↗ (opens in a new tab)`, exact: true });
    await expect(link).toHaveAttribute('href', href);
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('title', name);
    const popup = page.waitForEvent('popup');
    await link.click();
    await (await popup).close();
    await expect(page.locator('.tool-step').last()).toContainText(`open_link("${name.toLowerCase()}")`);
  }
  await expect(page.locator('.desk-name')).toBeVisible();
  const resumeTab = nav.getByRole('button', { name: 'Résumé' });
  const projectsTab = nav.getByRole('button', { name: 'Projects' });

  await resumeTab.click();
  await expect(page.locator('#desk')).toHaveAttribute('data-overlay', 'document');
  await expect(resumeTab).toHaveAttribute('aria-current', 'page');
  await expect(projectsTab).not.toHaveAttribute('aria-current', 'page');
  await expect(page.locator('.tool-step').last()).toContainText('open_document("resume")');
  await expect(nav).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#desk')).toHaveAttribute('data-overlay', 'none');
  await expect(resumeTab).not.toHaveAttribute('aria-current', 'page');
  await projectsTab.click();
  await expect(page.locator('#desk')).toHaveAttribute('data-overlay', 'projects');
  await expect(projectsTab).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('.tool-step').last()).toContainText('show_projects("grid")');
  await expect(nav).toBeVisible();
  await expect(page.locator('#chat-messages')).not.toContainText('You clicked');

  // A post is part of its project, so Projects stays highlighted, and Back to desk clears it without a chip.
  await page.locator('[data-project="portfolio"] a[data-kind="blog"]').click();
  await expect(page.locator('#desk')).toHaveAttribute('data-overlay', 'post');
  await expect(projectsTab).toHaveAttribute('aria-current', 'page');
  const chips = await page.locator('.tool-step').count();
  await nav.getByRole('button', { name: 'Back to desk', exact: true }).click();
  await expect(page.locator('#desk')).toHaveAttribute('data-overlay', 'none');
  await expect(projectsTab).not.toHaveAttribute('aria-current', 'page');
  await expect(page.locator('.tool-step')).toHaveCount(chips);

  await expect(page.locator('#chat-input')).toHaveAttribute('placeholder', 'Ask anything, or type / for commands');
  await expect(page.locator('.footer-text')).toHaveText('AI can make mistakes. Check the résumé for details.');
  const title = await page.locator('h1.sr-only').boundingBox();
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
  await expect(page.locator('#chat-input')).toHaveAttribute('placeholder', 'Ask anything, or type / for commands');
  await expectResume();

  await openHome(page);
  api.chats.length = 0;
  await page.locator('#chat-input').click();
  await page.keyboard.type('/resume');
  await page.keyboard.press('Enter');
  await expectResume();
  expect(api.chats).toEqual([]);

  await openHome(page);
  await page.getByRole('button', { name: 'Open Ankit’s résumé' }).click();
  await expect(page.locator('.bubble-visitor', { hasText: 'Open Ankit’s résumé' })).toBeVisible();
  await expect(page.locator('.bubble-agent', { hasText: 'The résumé is on the desk.' })).toBeVisible();
  await expectResume();
});

test('the projects grid opens on a blurred desk, its pills are real links, and the home icon closes it', async ({ page }) => {
  await installMocks(page);
  await openHome(page);
  await page.locator('#chat-input').click();
  await page.keyboard.type('/work');
  await page.keyboard.press('Enter');

  const overlay = page.locator('#projects-overlay');
  await expect(overlay).toHaveAttribute('data-open', '');
  await expect(page.locator('.desk-veil')).toHaveCSS('opacity', '1');
  await expect(page.locator('.desk-veil')).toHaveCSS('backdrop-filter', 'blur(16px)');
  await expect(page.getByRole('heading', { name: /Projects/ })).toBeVisible();

  const pills = overlay.locator('a.pill');
  expect(await pills.count()).toBeGreaterThan(0);
  for (const pill of await pills.all()) {
    await expect(pill).toHaveAttribute('href', /^(?:https:\/\/|\/)/);
    await expect(pill).toHaveText(/Visit|Demo|Blog|Code/);
  }
  await expect(overlay.locator('a.pill', { hasText: 'Demo' })).toHaveCount(0);
  const portfolio = overlay.locator('[data-project="portfolio"]');
  await expect(portfolio.locator('a.pill')).toHaveText(['Visit ↗', 'Blog', 'Code ↗']);
  await expect(overlay.locator('[data-project="how-close"] a.pill')).toHaveText(['Visit ↗', 'Blog', 'Code ↗']);
  await expect(overlay.locator('[data-project="living-dc"] a.pill')).toHaveText(['Visit ↗', 'Blog', 'Code ↗']);
  await expect(overlay.locator('[data-project="mobile-app"]')).toHaveCount(0);

  await page.getByRole('button', { name: 'Ankit: home' }).click();
  await expect(page.locator('#desk')).toHaveAttribute('data-overlay', 'none');
  await expect(overlay).not.toHaveAttribute('data-open', '');
});

test('project cards align at phone and desktop widths', async ({ page }) => {
  await installMocks(page);
  await openHome(page);
  await page.locator('#chat-input').click();
  await page.keyboard.type('/work');
  await page.keyboard.press('Enter');
  await expect(page.locator('#projects-overlay')).toHaveAttribute('data-open', '');

  await page.setViewportSize({ width: 1280, height: 900 });
  const desktopHeights = await page.locator('#projects-overlay .project-card').evaluateAll((cards) =>
    cards.map((card) => Math.round(card.getBoundingClientRect().height)),
  );
  expect(desktopHeights.length).toBe(3);
  expect(new Set(desktopHeights).size).toBe(1);

  await page.setViewportSize({ width: 390, height: 900 });
  const phone = await page.locator('#projects-overlay .project-card').evaluateAll((cards) =>
    cards.map((card) => {
      const desc = card.querySelector('.project-description');
      return {
        width: Math.round(card.getBoundingClientRect().width),
        clipped: desc ? desc.scrollHeight > desc.clientHeight + 1 : false,
      };
    }),
  );
  expect(new Set(phone.map((c) => c.width)).size).toBe(1);
  expect(phone.every((c) => !c.clipped)).toBe(true);
});

test('clicking a project pill, then “tell me more about this one”, is about that project', async ({ page }) => {
  // Demo stays hidden until the video exists. Code is the open_link quiet event; Blog opens the reader.
  const api = await installMocks(page);
  await openHome(page);
  await page.locator('#chat-input').click();
  await page.keyboard.type('/work');
  await page.keyboard.press('Enter');
  await expect(page.locator('#projects-overlay')).toHaveAttribute('data-open', '');

  const popup = page.waitForEvent('popup');
  await page.locator('[data-project="portfolio"] a.pill', { hasText: 'Code' }).click();
  await (await popup).close();

  await page.locator('#chat-input').fill('tell me more about this one');
  await page.locator('#chat-send-btn').click();
  await expect(page.locator('.bubble-agent', { hasText: 'This one is portfolio.code.' })).toBeVisible();

  const turn = api.chats.at(-1);
  expect(turn?.message).toBe('tell me more about this one');
  expect(turn?.events).toContainEqual({ source: 'click', action: 'open_link', args: { target: 'portfolio.code' } });
  expect(turn?.ui_state).toMatchObject({ overlay: 'projects', mode: 'text' });
});

test('voice keeps the thread, shows the divider, and transcribes into bubbles', async ({ page }) => {
  test.setTimeout(45_000);
  const api = await installMocks(page);
  await openHome(page);
  await ask(page, 'What has Ankit shipped?');
  await ask(page, 'And what is he doing now?');

  await page.getByRole('button', { name: 'Talk to my agent', exact: true }).click();
  await expect(page.locator('.voice-divider-label')).toContainText('Voice mode on');
  await expect(page.locator('.bubble-agent', { hasText: 'You’re on voice now' })).toHaveCount(0);
  await expect(page.locator('.bubble-agent', { hasText: 'You’re on voice now' })).toBeVisible({ timeout: 3000 });
  await expect(page.locator('.bubble-visitor', { hasText: 'What has Ankit shipped?' })).toBeVisible();
  await expect(page.locator('.bubble-visitor', { hasText: 'And what is he doing now?' })).toBeVisible();
  await expect.poll(() => api.stt !== null).toBe(true);

  api.stt?.send(JSON.stringify({ type: 'TurnInfo', event: 'Update', transcript: 'tell me about How Close' }));
  await expect(page.locator('.bubble-interim')).toHaveText('tell me about How Close');
  api.stt?.send(JSON.stringify({ type: 'TurnInfo', event: 'EndOfTurn', transcript: 'tell me about How Close' }));
  await expect(page.locator('.bubble-interim')).toHaveCount(0);
  await expect(page.locator('.bubble-visitor', { hasText: 'tell me about How Close' })).toBeVisible();
  // The desk stays as it is during a call; only the call box in the panel moves.
  await expect(page.locator('.call-card')).toBeVisible();
  await expect(page.locator('#talk-btn')).toBeHidden();
  await expect(page.locator('#desk video:visible')).toHaveCount(0);
  await expect(page.locator('.bubble-agent', { hasText: 'Heard: tell me about How Close' })).toBeVisible();
});

test('mute, end call and the footer stay on screen with a long history', async ({ page }) => {
  test.setTimeout(45_000);
  await page.setViewportSize({ width: 1280, height: 640 });
  const api = await installMocks(page);
  await openHome(page);
  const paragraph = 'Tell me about the work behind this portfolio, in as much detail as you can. ';
  for (let i = 0; i < 6; i++) await ask(page, `${paragraph}${i}`);

  await page.getByRole('button', { name: 'Talk to my agent', exact: true }).click();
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

  const footer = page.locator('.footer-text');
  await expect(footer).toBeVisible();
  const box = await boxOf(footer);
  expect(box.y + box.height).toBeLessThanOrEqual((viewport?.height ?? 0) + 1);
  const hit = await page.evaluate(
    ({ x, y }) => document.elementFromPoint(x, y)?.textContent ?? '',
    { x: box.x + box.width / 2, y: box.y + box.height / 2 },
  );
  expect(hit).toContain('AI can make mistakes');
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

  // The quick-links pill is centred on a phone.
  const nav = await boxOf(page.getByRole('navigation', { name: 'Quick links' }));
  expect(Math.abs(nav.x + nav.width / 2 - 195)).toBeLessThan(1.5);

  // 16px keeps iOS Safari from zooming into the input when it is focused.
  const input = page.locator('#chat-input');
  expect(await input.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16);
  expect(await input.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);

  // Swiping the open sheet down slides it closed from under the finger, with no jump to the bar.
  await page.locator('#sheet-grip').click();
  await expect(panel).toHaveAttribute('data-sheet', 'full');
  await page.waitForTimeout(400);
  await page.evaluate(() => {
    const el = /** @type {HTMLElement} */ (document.getElementById('panel'));
    /** @type {number[]} */
    const heights = [];
    /** @type {any} */ (window).__sheetHeights = heights;
    /** @type {number[]} */
    const gripOffsets = [];
    /** @type {any} */ (window).__gripOffsets = gripOffsets;
    const grip = /** @type {HTMLElement} */ (document.getElementById('sheet-grip'));
    const tick = () => {
      heights.push(el.getBoundingClientRect().height);
      gripOffsets.push(Math.round(grip.getBoundingClientRect().top - el.getBoundingClientRect().top));
      if (heights.length < 120) requestAnimationFrame(tick);
    };
    tick();
  });
  const grip = await boxOf(page.locator('#sheet-grip'));
  let y = grip.y + 10;
  await page.mouse.move(grip.x + grip.width / 2, y);
  await page.mouse.down();
  // 450px of an 844px sheet: past halfway, so it settles collapsed whatever the speed.
  for (let i = 0; i < 30; i++) {
    y += 15;
    await page.mouse.move(grip.x + grip.width / 2, y);
    await page.waitForTimeout(16);
  }
  await page.mouse.up();
  await expect(panel).toHaveAttribute('data-sheet', 'collapsed');
  await page.waitForTimeout(500);
  const heights = /** @type {number[]} */ (await page.evaluate(() => /** @type {any} */ (window).__sheetHeights));
  const biggestStep = Math.max(...heights.slice(1).map((h, i) => Math.abs(h - heights[i])));
  expect(biggestStep).toBeLessThan(80);
  // The handle is pinned to the sheet's top edge for the whole slide.
  const gripOffsets = /** @type {number[]} */ (await page.evaluate(() => /** @type {any} */ (window).__gripOffsets));
  expect(new Set(gripOffsets).size).toBe(1);
  await expect.poll(async () => Math.round((await boxOf(panel)).height)).toBe(Math.round(sheet.height));
  expect(await page.evaluate(() => history.state?.sheet ?? null)).toBeNull();
  // The desk sits evenly between the pill and the chat bar. The desk itself
  // fills 15%-88% of the frame's height.
  const scene = await boxOf(page.locator('.desk-scene'));
  const above = scene.y + 0.147 * scene.height - (nav.y + nav.height);
  const below = sheet.y - (scene.y + 0.881 * scene.height);
  expect(Math.abs(above - below)).toBeLessThan(2);
  expect(above).toBeGreaterThan(20);
  // The subject (chair back to desk edge, 38%-77% of the frame's width) is
  // centred left to right; the shadow to its left doesn't count.
  const leftGap = scene.x + 0.381 * scene.width;
  const rightGap = 390 - (scene.x + 0.77 * scene.width);
  expect(Math.abs(leftGap - rightGap)).toBeLessThan(2);

  await page.goto('/?view=resume');
  await expect(page.locator('#resume-overlay')).toHaveAttribute('data-open', '');
  // The home icon in the pill stays on screen over the résumé, and Download
  // PDF sits in the card's header, below the contact lines.
  const home = await boxOf(page.getByRole('button', { name: 'Ankit: home' }));
  const download = await boxOf(page.locator('#resume-overlay [data-action="download"]'));
  expect(download.y).toBeGreaterThan(home.y + home.height);
  expect(download.y).toBeLessThan(360);
  // The whole overlay scrolls, so a swipe that starts on the name still moves it.
  await page.waitForTimeout(300);
  await page.mouse.move(120, 160);
  await page.mouse.wheel(0, 400);
  await expect.poll(() => page.locator('#resume-overlay').evaluate((el) => el.scrollTop)).toBeGreaterThan(300);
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
test('the résumé header leads with the email, and the Projects heading opens the grid', async ({ page }) => {
  await installMocks(page);
  await page.goto('/?view=resume');
  await expect(page.locator('#resume-overlay')).toHaveAttribute('data-open', '');
  const header = page.locator('.resume-links a');
  await expect(header.first()).toHaveText('ankitbadatala2019@gmail.com');
  await expect(header.first()).toHaveAttribute('href', 'mailto:ankitbadatala2019@gmail.com');
  await expect(page.locator('.resume-links')).not.toContainText('ankitsdesk.vercel.app');
  await expect(page.locator('.resume-body')).toContainText('specialization in Machine Learning');
  await expect(page.locator('.resume-body')).not.toContainText('Intern');

  const heading = page.locator('.resume-label-link', { hasText: 'Projects' });
  await expect(heading).toHaveAttribute('href', '/?view=projects');
  await heading.click();
  await expect(page.locator('#projects-overlay')).toHaveAttribute('data-open', '');
  await expect(page.locator('.tool-step').last()).toHaveText(/show_projects\("grid"\) · \d+ms/);
});
