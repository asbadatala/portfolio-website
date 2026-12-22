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

/** @param {import('@playwright/test').Page} page */
async function shellLayout(page) {
  return page.evaluate(() => {
    const vh = window.innerHeight;
    const body = document.body.getBoundingClientRect();
    const desk = /** @type {HTMLElement} */ (document.querySelector('.desk')).getBoundingClientRect();
    const panel = /** @type {HTMLElement} */ (document.querySelector('#panel')).getBoundingClientRect();
    const composer = /** @type {HTMLElement} */ (document.querySelector('#composer')).getBoundingClientRect();
    const footer = /** @type {HTMLElement} */ (document.querySelector('.panel-footer')).getBoundingClientRect();
    const video = /** @type {HTMLElement} */ (document.querySelector('#desk-typing')).getBoundingClientRect();
    const coverBottom = Math.max(
      ...[...document.querySelectorAll('.desk-scene, .desk-floor, .desk-marble')].map((el) => el.getBoundingClientRect().bottom),
    );
    return {
      vh,
      scrollH: document.documentElement.scrollHeight,
      bodyGap: vh - body.bottom,
      deskGap: vh - desk.bottom,
      panelGap: vh - panel.bottom,
      composerGap: vh - composer.bottom,
      footerGap: vh - footer.bottom,
      sceneGap: vh - coverBottom,
      videoGap: vh - video.bottom,
      panelWidth: panel.width,
    };
  });
}

/**
 * Footer sits above the composer's 12px bottom padding (frame 04).
 * @param {Awaited<ReturnType<typeof shellLayout>>} layout
 */
function expectShellFillsViewport(layout) {
  expect(layout.scrollH, JSON.stringify(layout)).toBeLessThanOrEqual(layout.vh + 1);
  expect(layout.bodyGap, JSON.stringify(layout)).toBeLessThanOrEqual(1);
  expect(layout.deskGap, JSON.stringify(layout)).toBeLessThanOrEqual(1);
  expect(layout.panelGap, JSON.stringify(layout)).toBeLessThanOrEqual(1);
  expect(layout.composerGap, JSON.stringify(layout)).toBeLessThanOrEqual(1);
  expect(layout.footerGap, JSON.stringify(layout)).toBeLessThanOrEqual(12);
  expect(layout.sceneGap, JSON.stringify(layout)).toBeLessThanOrEqual(1);
}

/** @param {number} viewportWidth @param {number} panelWidth */
function expectPanelProportion(viewportWidth, panelWidth) {
  const expected = Math.max(480, viewportWidth * 0.38);
  expect(panelWidth, `viewport ${viewportWidth}`).toBeGreaterThan(expected - 4);
  expect(panelWidth).toBeLessThan(expected + 4);
}

/** @param {import('@playwright/test').Page} page */
async function waitForShellSettled(page) {
  await page.waitForFunction(() => {
    const video = document.querySelector('#desk-typing');
    return video instanceof HTMLVideoElement && video.readyState >= 1;
  });
  await page.evaluate(async () => {
    if (document.fonts?.status === 'loading') await document.fonts.ready;
  });
  await page.waitForTimeout(3000);
}

test('on desktop the app shell fills the viewport at laptop and ultrawide sizes', async ({ page }) => {
  test.setTimeout(180_000);
  await installMocks(page);
  const sizes = [
    { width: 1024, height: 768 },
    { width: 1440, height: 900 },
    { width: 1920, height: 1080 },
    { width: 2560, height: 1440 },
    { width: 3008, height: 1289 },
    { width: 3840, height: 2160 },
  ];

  for (const size of sizes) {
    await page.setViewportSize(size);
    await openHome(page);
    await waitForShellSettled(page);
    expectShellFillsViewport(await shellLayout(page));
    const layout = await shellLayout(page);
    expectPanelProportion(size.width, layout.panelWidth);
  }

  await page.setViewportSize({ width: 1024, height: 768 });
  await openHome(page);
  await waitForShellSettled(page);
  await page.setViewportSize({ width: 3008, height: 1289 });
  await page.waitForTimeout(300);
  await waitForShellSettled(page);
  expectShellFillsViewport(await shellLayout(page));
});

test('panel header, chips, and composer span the panel at wide widths', async ({ page }) => {
  await installMocks(page);
  for (const width of [1920, 2960, 3840]) {
    await page.setViewportSize({ width, height: 1080 });
    await openHome(page);
    const layout = await page.evaluate(() => {
      const panel = /** @type {HTMLElement} */ (document.querySelector('#panel')).getBoundingClientRect();
      const header = /** @type {HTMLElement} */ (document.querySelector('.panel-header')).getBoundingClientRect();
      const messages = /** @type {HTMLElement} */ (document.querySelector('.messages')).getBoundingClientRect();
      const composer = /** @type {HTMLElement} */ (document.querySelector('.composer')).getBoundingClientRect();
      const chip = /** @type {HTMLElement} */ (document.querySelector('.suggestion')).getBoundingClientRect();
      return {
        panel: panel.width,
        header: header.width,
        messages: messages.width,
        composer: composer.width,
        chip: chip.width,
      };
    });
    expect(layout.header, `header @ ${width}`).toBeGreaterThan(layout.panel - 4);
    expect(layout.messages, `messages @ ${width}`).toBeGreaterThan(layout.panel - 4);
    expect(layout.composer, `composer @ ${width}`).toBeGreaterThan(layout.panel - 4);
    expect(layout.chip, `chip @ ${width}`).toBeGreaterThan(layout.messages - 44);
    expect(layout.chip, `chip @ ${width}`).toBeLessThan(layout.messages - 36);
  }
});

test('injected body siblings do not shrink the shell; the desk video spans the desk', async ({ page }) => {
  test.setTimeout(180_000);
  await installMocks(page);

  /**
   * Marble floor mirrors track --scene-zoom; the video stack shrinks inside the scene box.
   * No second backdrop at another scale.
   * @param {import('@playwright/test').Page} page
   */
  async function expectDeskCovered(page) {
    const layout = await page.evaluate(() => {
      /** @param {Element} el */
      function box(el) {
        const r = el.getBoundingClientRect();
        return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
      }
      /** @param {HTMLElement} el */
      function scale(el) {
        return el.getBoundingClientRect().width / el.offsetWidth;
      }
      const root = getComputedStyle(document.documentElement);
      const desk = /** @type {HTMLElement} */ (document.querySelector('.desk'));
      const scene = /** @type {HTMLElement} */ (document.querySelector('.desk-scene'));
      const stack = /** @type {HTMLElement} */ (document.querySelector('.desk-video-stack'));
      const video = /** @type {HTMLElement} */ (document.querySelector('#desk-typing'));
      const marble = /** @type {HTMLElement} */ (document.querySelector('.desk-marble'));
      const d = desk.getBoundingClientRect();
      const panel = /** @type {HTMLElement} */ (document.querySelector('#panel')).getBoundingClientRect();
      const coverW = Math.max(desk.clientWidth * 1.0854, desk.clientHeight * (0.5 / 0.4373) * 1.3214);
      const videoShrink = Number.parseFloat(root.getPropertyValue('--desk-video-scale')) || 1;
      return {
        backdrop: document.querySelector('.desk-backdrop') !== null,
        columnGap: Math.abs(d.right - panel.left),
        columnNarrower: window.innerWidth - desk.clientWidth,
        sceneW: scene.offsetWidth,
        coverW,
        videoShrink,
        zoom: new DOMMatrix(getComputedStyle(/** @type {HTMLElement} */ (document.querySelector('.desk-stage'))).transform).a,
        sceneScale: scale(scene),
        stackScale: stack ? scale(stack) : scale(video),
        videoScale: scale(video),
        mirrorsShown: [...document.querySelectorAll('.desk-floor')].filter((el) => getComputedStyle(el).display !== 'none').length,
        marbleOverhang: marble.getBoundingClientRect().width / d.width,
        desk: { left: d.left, top: d.top, right: d.right, bottom: d.bottom, width: d.width, height: d.height },
        rects: [box(marble)],
      };
    });
    expect(layout.backdrop).toBe(false);
    expect(layout.columnGap).toBeLessThanOrEqual(1);
    expect(layout.columnNarrower).toBeGreaterThan(100);
    expect(layout.sceneW).toBeGreaterThan(layout.coverW - 3);
    expect(layout.sceneW).toBeLessThan(layout.coverW + 3);
    expect(layout.zoom).toBeGreaterThanOrEqual(0.699);
    expect(layout.zoom).toBeLessThanOrEqual(1);
    expect(layout.stackScale).toBeCloseTo(layout.zoom * layout.videoShrink, 2);
    expect(layout.videoScale).toBeCloseTo(layout.stackScale, 2);
    expect(layout.sceneScale).toBeGreaterThan(layout.stackScale + 0.02);
    // The marble floor replaces the poster mirrors and runs ~18% under the panel,
    // which hides the glare spot near the image's bottom-right corner.
    expect(layout.mirrorsShown).toBe(0);
    expect(layout.marbleOverhang).toBeCloseTo(1 / 0.85, 2);
    const { desk, rects } = layout;
    /** @param {number} x @param {number} y */
    function covered(x, y) {
      return rects.some((r) => x >= r.left - 1 && x <= r.right + 1 && y >= r.top - 1 && y <= r.bottom + 1);
    }
    for (const [x, y] of [
      [desk.left + 1, desk.top + 1],
      [desk.right - 1, desk.top + 1],
      [desk.left + 1, desk.bottom - 1],
      [desk.right - 1, desk.bottom - 1],
      [desk.left + desk.width / 2, desk.top + desk.height / 2],
    ]) {
      expect(covered(x, y), `${x},${y}`).toBe(true);
    }
  }

  /** @type {Record<string, number>} */
  const zoomAt = {
    '1024x768': 0.777,
    '1366x768': 0.813,
    '1440x900': 0.777,
    '1920x1080': 0.812,
    '2960x1289': 0.978,
    '3440x1440': 0.94,
    '3840x1080': 0.836,
    '3840x2160': 0.812,
  };

  for (const size of [
    { width: 1024, height: 768 },
    { width: 1366, height: 768 },
    { width: 1440, height: 900 },
    { width: 1920, height: 1080 },
    { width: 2960, height: 1289 },
    { width: 3440, height: 1440 },
    { width: 3840, height: 1080 },
    { width: 3840, height: 2160 },
  ]) {
    await page.setViewportSize(size);
    await openHome(page);
    await waitForShellSettled(page);
    await expectDeskCovered(page);
    const zoom = await page.evaluate(
      () => new DOMMatrix(getComputedStyle(/** @type {HTMLElement} */ (document.querySelector('.desk-stage'))).transform).a,
    );
    expect(zoom, `${size.width}x${size.height}`).toBeCloseTo(zoomAt[`${size.width}x${size.height}`], 2);

    if (size.width === 1024) {
      await page.goto('/?view=resume');
      await expect(page.locator('#resume-overlay')).toHaveAttribute('data-open', '');
      // The card is taller than the desk and scrolls inside the overlay, so
      // only the overlay has to fit the desk; the card fits its width.
      const sheet = await boxOf(page.locator('.resume-sheet'));
      const resume = await boxOf(page.locator('#resume-overlay'));
      const desk = await boxOf(page.locator('#desk'));
      expect(sheet.x).toBeGreaterThanOrEqual(desk.x - 1);
      expect(sheet.x + sheet.width).toBeLessThanOrEqual(desk.x + desk.width + 1);
      expect(resume.y).toBeGreaterThanOrEqual(desk.y - 1);
      expect(resume.y + resume.height).toBeLessThanOrEqual(desk.y + desk.height + 1);
      await page.goto('/?view=projects');
      await expect(page.locator('#projects-overlay')).toHaveAttribute('data-open', '');
      const board = await boxOf(page.locator('.projects-board'));
      expect(board.x).toBeGreaterThanOrEqual(desk.x - 1);
      expect(board.x + board.width).toBeLessThanOrEqual(desk.x + desk.width + 2);
    }

    for (const height of [0, 20, 200]) {
      await page.evaluate((h) => {
        const el = document.createElement('div');
        el.setAttribute('data-inject-test', '');
        if (h) el.style.height = `${h}px`;
        document.body.appendChild(el);
      }, height);
      expectShellFillsViewport(await shellLayout(page));
    }
    await page.evaluate(() => document.querySelectorAll('[data-inject-test]').forEach((n) => n.remove()));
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
  // The pill is centred on the subject (chair back to desk edge, 60.5% across
  // the frame), as on a phone.
  const navBox = await boxOf(nav);
  const deskBox = await boxOf(page.locator('#desk'));
  const video = await boxOf(page.locator('.desk-video-stack'));
  expect(Math.abs(navBox.x + navBox.width / 2 - (video.x + 0.605 * video.width))).toBeLessThan(2);
  expect(Math.round(navBox.y - deskBox.y)).toBe(24);
  // The résumé card shares the pill's centre line.
  await page.goto('/?view=resume');
  await expect(page.locator('#resume-overlay')).toHaveAttribute('data-open', '');
  const card = await boxOf(page.locator('.resume-sheet'));
  expect(Math.abs(card.x + card.width / 2 - (navBox.x + navBox.width / 2))).toBeLessThan(2);
  await openHome(page);

  await nav.getByRole('button', { name: 'Résumé' }).click();
  await expect(page.locator('#desk')).toHaveAttribute('data-overlay', 'document');
  await expect(page.locator('.tool-step').last()).toContainText('open_document("resume")');
  await expect(nav).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#desk')).toHaveAttribute('data-overlay', 'none');
  await nav.getByRole('button', { name: 'Projects' }).click();
  await expect(page.locator('#desk')).toHaveAttribute('data-overlay', 'projects');
  await expect(page.locator('.tool-step').last()).toContainText('show_projects("grid")');
  await expect(nav).toBeVisible();
  await expect(page.locator('#chat-messages')).not.toContainText('You clicked');
  await page.keyboard.press('Escape');

  await expect(page.locator('#chat-input')).toHaveAttribute('placeholder', 'Ask anything, or type / for commands');
  await expect(page.locator('.footer-text')).toHaveText('AI can make mistakes. Check the résumé for details.');
  const title = await page.locator('h1.sr-only').boundingBox();
  expect(title?.width ?? 0).toBeLessThanOrEqual(2);
  expect(title?.height ?? 0).toBeLessThanOrEqual(2);
  await expect(page.locator('.bubble-agent').first()).toContainText('Ankit’s agent');
  await expect(page.locator('.bubble-agent').first()).toContainText('Senior AI Engineer');
  await expect(page.locator('.bubble-agent').nth(1)).toContainText('Show his résumé');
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
  await page.getByRole('button', { name: 'Open his résumé' }).click();
  await expect(page.locator('.bubble-visitor', { hasText: 'Open his résumé' })).toBeVisible();
  await expect(page.locator('.bubble-agent', { hasText: 'The résumé is on the desk.' })).toBeVisible();
  await expectResume();
});

test('agent open_link offers one clickable link per turn without a second tool chip', async ({ page }) => {
  await installMocks(page);
  await openHome(page);
  await page.locator('#chat-input').fill("Open Living DC's GitHub repo");
  await page.locator('#chat-send-btn').click();
  await expect(page.locator('.tool-step', { hasText: 'open_link("living-dc.code")' })).toHaveCount(1);
  const link = page.locator('.bubble-link a[data-link-offer="living-dc.code"]');
  await expect(link).toHaveAttribute('href', 'https://github.com/asbadatala/living-dc');
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  const popup = page.waitForEvent('popup');
  await link.click();
  await (await popup).close();
  await expect(page.locator('.tool-step', { hasText: 'open_link("living-dc.code")' })).toHaveCount(1);

  await page.locator('#chat-input').fill('Take me to his GitHub');
  await page.locator('#chat-send-btn').click();
  await expect(page.locator('.tool-step', { hasText: 'open_link("github")' })).toHaveCount(1);
  await expect(page.locator('.bubble-link a[data-link-offer="github"]')).toHaveCount(1);

  await page.locator('#chat-input').fill('Take me to his GitHub');
  await page.locator('#chat-send-btn').click();
  await expect(page.locator('.tool-step', { hasText: 'open_link("github")' })).toHaveCount(2);
  await expect(page.locator('.bubble-link a[data-link-offer="github"]')).toHaveCount(2);
});

test('the projects grid opens on a blurred desk, its pills are real links, and the home icon closes it', async ({ page }) => {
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
    await expect(pill).toHaveText(/Visit|Demo|Post|Blog|Code/);
  }
  await expect(overlay.locator('.project-demo-chip')).toHaveCount(0);
  const portfolio = overlay.locator('[data-project="portfolio"]');
  await expect(portfolio.locator('a.pill')).toHaveText(['Visit ↗', 'Blog', 'Code ↗']);
  await expect(overlay.locator('[data-project="how-close"] a.pill')).toHaveText(['Visit ↗', 'Blog', 'Code ↗']);
  await expect(overlay.locator('[data-project="living-dc"] ul.project-pills a.pill')).toHaveText([
    'Visit ↗',
    'Demo',
    'Post',
    'Blog',
    'Code ↗',
  ]);
  await expect(overlay.locator('[data-project="portfolio"] a.pill', { hasText: 'Post' })).toHaveCount(0);
  await expect(overlay.locator('[data-project="how-close"] a.pill', { hasText: 'Post' })).toHaveCount(0);
  await expect(overlay.locator('[data-project="mobile-app"]')).toHaveCount(0);

  await page.getByRole('button', { name: 'Home' }).click();
  await expect(page.locator('#desk')).toHaveAttribute('data-overlay', 'none');
  await expect(overlay).not.toHaveAttribute('data-open', '');
});

const demoLightboxViewports = [
  { width: 1440, height: 900, chat: ['open', 'closed'] },
  { width: 1280, height: 800, chat: ['open', 'closed'] },
  { width: 390, height: 844, chat: ['collapsed', 'full'] },
];

for (const { width, height, chat } of demoLightboxViewports) {
  for (const sheet of chat) {
    const chatLabel = width >= 1024 ? `chat ${sheet}` : `chat ${sheet}`;
    test(`Living DC demo lightbox is fully visible at ${width}×${height} (${chatLabel})`, async ({ page }) => {
      await installMocks(page);
      await page.setViewportSize({ width, height });
      await openHome(page);
      const panel = page.locator('#panel');
      if (width < 1024) {
        if (sheet === 'full') {
          await page.locator('#sheet-grip').click();
          await expect(panel).toHaveAttribute('data-sheet', 'full');
        } else {
          await expect(panel).toHaveAttribute('data-sheet', 'collapsed');
        }
      }
      await page.locator('#chat-input').click();
      await page.keyboard.type('/work');
      await page.keyboard.press('Enter');
      await expect(page.locator('#projects-overlay')).toHaveAttribute('data-open', '');

      const pillGroup = await page.locator('[data-project="living-dc"].project-card').evaluate((card) => {
        const list = card.querySelector('ul.project-pills');
        if (!(list instanceof HTMLElement)) return null;
        const cardBox = card.getBoundingClientRect();
        const pills = [...list.querySelectorAll('a.pill')];
        const rows = new Map();
        for (const pill of pills) {
          if (!(pill instanceof HTMLElement)) continue;
          const box = pill.getBoundingClientRect();
          const top = Math.round(box.top);
          if (!rows.has(top)) rows.set(top, []);
          rows.get(top).push(box);
        }
        const rowTops = [...rows.keys()].sort((a, b) => a - b);
        const rowGaps = [];
        for (let i = 1; i < rowTops.length; i++) {
          const prevBottom = Math.max(...rows.get(rowTops[i - 1]).map((/** @type {DOMRect} */ b) => b.bottom));
          const nextTop = Math.min(...rows.get(rowTops[i]).map((/** @type {DOMRect} */ b) => b.top));
          rowGaps.push(Math.round(nextTop - prevBottom));
        }
        return {
          listCount: card.querySelectorAll('ul.project-pills').length,
          pillCount: pills.length,
          labels: pills.map((p) => p.textContent?.trim() ?? ''),
          allInList: pills.every((p) => p.closest('ul.project-pills') === list),
          overflow: pills.some((p) => p.getBoundingClientRect().right > cardBox.right + 1),
          rowGaps,
        };
      });
      if (pillGroup === null) throw new Error('pill group missing');
      expect(pillGroup.listCount).toBe(1);
      expect(pillGroup.pillCount).toBe(5);
      expect(pillGroup.labels).toEqual(['Visit ↗', 'Demo', 'Post', 'Blog', 'Code ↗']);
      expect(pillGroup.allInList).toBe(true);
      expect(pillGroup.overflow).toBe(false);
      if (pillGroup.rowGaps.length > 0) {
        expect(new Set(pillGroup.rowGaps).size).toBe(1);
      }

      await page.locator('[data-project="living-dc"] a.pill', { hasText: 'Demo' }).click();
      const lightbox = page.locator('#video-lightbox');
      await expect(lightbox).toHaveAttribute('data-open', '');
      await expect(page.locator('#reader-overlay')).not.toHaveAttribute('data-open', '');

      const metrics = await page.evaluate(() => {
        const root = document.getElementById('video-lightbox');
        const panel = document.querySelector('.video-lightbox-panel');
        const frame = document.querySelector('.video-lightbox-frame');
        const video = document.querySelector('.video-lightbox-video');
        if (
          !(root instanceof HTMLElement && panel instanceof HTMLElement && frame instanceof HTMLElement
            && video instanceof HTMLVideoElement)
        ) {
          return null;
        }
        const rootBox = root.getBoundingClientRect();
        const p = panel.getBoundingClientRect();
        const f = frame.getBoundingClientRect();
        const vx = window.innerWidth / 2;
        const vy = window.innerHeight / 2;
        const hit = document.elementFromPoint(vx, vy);
        const gapBelow = p.bottom - Math.max(f.bottom, video.getBoundingClientRect().bottom);
        return {
          backdropHeight: Math.round(rootBox.height),
          innerH: Math.round(window.innerHeight),
          gapBelow: Math.round(gapBelow),
          viewportCenterHitsLightbox: Boolean(hit?.closest('#video-lightbox')),
          scrollH: document.documentElement.scrollHeight,
        };
      });
      if (metrics === null) throw new Error('lightbox layout missing');
      expect(metrics.backdropHeight).toBe(metrics.innerH);
      expect(metrics.gapBelow).toBeLessThanOrEqual(2);
      expect(metrics.viewportCenterHitsLightbox).toBe(true);
      expect(metrics.scrollH).toBeLessThanOrEqual(metrics.innerH + 1);

      await page.keyboard.press('Escape');
      await expect(lightbox).not.toHaveAttribute('data-open', '');
      await expect(page.locator('[data-project="living-dc"] a.pill', { hasText: 'Demo' })).toBeFocused();
    });
  }
}

const LIVING_DC_LINKEDIN_EMBED =
  'https://www.linkedin.com/embed/feed/update/urn:li:ugcPost:7537636921590788100';

const lightboxLayoutViewports = [
  { width: 1440, height: 900 },
  { width: 1280, height: 800 },
  { width: 390, height: 844 },
];

for (const { width, height } of lightboxLayoutViewports) {
  for (const mode of /** @type {const} */ (['demo', 'post'])) {
    test(`lightbox close clears ${mode} media at ${width}×${height}`, async ({ page }) => {
      await installMocks(page);
      await page.setViewportSize({ width, height });
      await openHome(page);
      await page.locator('#chat-input').click();
      await page.keyboard.type('/work');
      await page.keyboard.press('Enter');
      await expect(page.locator('#projects-overlay')).toHaveAttribute('data-open', '');

      const pillLabel = mode === 'demo' ? 'Demo' : 'Post';
      await page.locator('[data-project="living-dc"] a.pill', { hasText: pillLabel }).click();
      await expect(page.locator('#video-lightbox')).toHaveAttribute('data-open', '');

      const layout = await page.evaluate((kind) => {
        const close = document.querySelector('.video-lightbox-close');
        const frame = document.querySelector('.video-lightbox-frame');
        const media = document.querySelector(kind === 'post' ? '.video-lightbox-embed' : '.video-lightbox-video');
        if (
          !(close instanceof HTMLElement && frame instanceof HTMLElement && media instanceof HTMLElement)
        ) {
          return null;
        }
        const root = document.getElementById('video-lightbox');
        const closeBox = close.getBoundingClientRect();
        const frameBox = frame.getBoundingClientRect();
        const mediaBox = media.getBoundingClientRect();
        const intersects = !(
          closeBox.right <= mediaBox.left
          || closeBox.left >= mediaBox.right
          || closeBox.bottom <= mediaBox.top
          || closeBox.top >= mediaBox.bottom
        );
        const closeInViewport =
          closeBox.left >= 0
          && closeBox.top >= 0
          && closeBox.right <= window.innerWidth
          && closeBox.bottom <= window.innerHeight;
        let containerWidth = window.innerWidth;
        if (root instanceof HTMLElement) {
          const pad = getComputedStyle(root);
          const padX = parseFloat(pad.paddingLeft) + parseFloat(pad.paddingRight);
          containerWidth = root.getBoundingClientRect().width - padX;
        }
        const gapPx = closeBox.left - mediaBox.right;
        const topDelta = Math.abs(closeBox.top - mediaBox.top);
        const expectedEmbedHeight = Math.min(842, window.innerHeight * 0.88);
        const video = media instanceof HTMLVideoElement ? media : null;
        return {
          containerWidth,
          closeBesideMedia: closeBox.left >= mediaBox.right + 7,
          closeStackedAbove:
            closeBox.bottom <= mediaBox.top + 2
            && Math.abs(closeBox.right - mediaBox.right) <= 2,
          topAligned: topDelta <= 2,
          gapPx: Math.round(gapPx),
          topDelta: Math.round(topDelta),
          close: {
            left: Math.round(closeBox.left),
            top: Math.round(closeBox.top),
            right: Math.round(closeBox.right),
            bottom: Math.round(closeBox.bottom),
            width: Math.round(closeBox.width),
            height: Math.round(closeBox.height),
          },
          frame: {
            left: Math.round(frameBox.left),
            top: Math.round(frameBox.top),
            right: Math.round(frameBox.right),
            bottom: Math.round(frameBox.bottom),
            width: Math.round(frameBox.width),
            height: Math.round(frameBox.height),
          },
          media: {
            left: Math.round(mediaBox.left),
            top: Math.round(mediaBox.top),
            right: Math.round(mediaBox.right),
            bottom: Math.round(mediaBox.bottom),
            width: Math.round(mediaBox.width),
            height: Math.round(mediaBox.height),
          },
          closeIntersectsMedia: intersects,
          closeInViewport,
          innerWidth: Math.round(window.innerWidth),
          scrollWidth: document.documentElement.scrollWidth,
          expectedEmbedHeight: Math.round(expectedEmbedHeight),
          mediaHasSrc:
            kind === 'post'
              ? media instanceof HTMLIFrameElement && Boolean(media.src)
              : video instanceof HTMLVideoElement && Boolean(video.currentSrc || video.src),
          videoPlaying: video ? !video.paused && video.readyState >= 2 : null,
        };
      }, mode);
      if (layout === null) throw new Error('lightbox layout missing');

      expect(layout.closeIntersectsMedia).toBe(false);
      expect(layout.closeInViewport).toBe(true);
      if (layout.containerWidth >= 560) {
        expect(layout.closeBesideMedia).toBe(true);
        expect(layout.topAligned).toBe(true);
        expect(layout.gapPx).toBeGreaterThanOrEqual(8);
        expect(layout.gapPx).toBeLessThanOrEqual(14);
      } else {
        expect(layout.closeStackedAbove).toBe(true);
      }
      expect(layout.close.width).toBeGreaterThanOrEqual(44);
      expect(layout.close.height).toBeGreaterThanOrEqual(44);
      expect(layout.scrollWidth).toBeLessThanOrEqual(layout.innerWidth + 1);
      expect(layout.mediaHasSrc).toBe(true);

      if (mode === 'post') {
        expect(layout.media.height).toBeGreaterThanOrEqual(layout.expectedEmbedHeight - 2);
        expect(layout.media.height).toBeLessThanOrEqual(layout.expectedEmbedHeight + 2);
        const maxFrame =
          layout.containerWidth >= 560
            ? Math.min(layout.containerWidth * 0.92, 504)
            : Math.min(layout.innerWidth * 0.92, 504);
        expect(layout.frame.width).toBeGreaterThanOrEqual(Math.round(maxFrame) - 2);
        expect(layout.frame.width).toBeLessThanOrEqual(Math.round(maxFrame) + 2);
        if (width === 390) {
          expect(layout.media.width).toBeGreaterThanOrEqual(356);
        }
      } else {
        await expect.poll(async () => page.evaluate(() => {
          const video = document.querySelector('.video-lightbox-video');
          return video instanceof HTMLVideoElement
            && Boolean(video.currentSrc || video.src)
            && video.readyState >= 2
            && !video.paused;
        })).toBe(true);
      }

      await page.keyboard.press('Escape');
    });
  }
}

test('Living DC Post opens the shared lightbox with a lazy-loaded iframe', async ({ page }) => {
  await installMocks(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await openHome(page);
  await page.locator('#chat-input').click();
  await page.keyboard.type('/work');
  await page.keyboard.press('Enter');
  await expect(page.locator('#projects-overlay')).toHaveAttribute('data-open', '');

  const postPill = page.locator('[data-project="living-dc"] a.pill', { hasText: 'Post' });
  const homeUrl = page.url();

  await expect(page.locator('.video-lightbox-embed')).not.toHaveAttribute('src');
  await postPill.click();
  await expect(page.locator('#video-lightbox')).toHaveAttribute('data-open', '');
  await expect(page.locator('#reader-overlay')).not.toHaveAttribute('data-open', '');
  expect(page.url()).toBe(homeUrl);

  const embed = page.locator('.video-lightbox-embed');
  await expect(embed).toHaveAttribute('src', LIVING_DC_LINKEDIN_EMBED);
  await expect(embed).toHaveAttribute('title', 'Embedded post');
  await expect(embed).toHaveAttribute('allowfullscreen', '');

  await page.keyboard.press('Escape');
  await expect(page.locator('#video-lightbox')).not.toHaveAttribute('data-open', '');
  await expect(embed).not.toHaveAttribute('src');
  await expect(postPill).toBeFocused();

  await postPill.click();
  await expect(embed).toHaveAttribute('src', LIVING_DC_LINKEDIN_EMBED);
  await page.locator('.video-lightbox-close').click();
  await expect(page.locator('#video-lightbox')).not.toHaveAttribute('data-open', '');
  await expect(embed).not.toHaveAttribute('src');

  await postPill.click();
  await expect(embed).toHaveAttribute('src', LIVING_DC_LINKEDIN_EMBED);
  await page.locator('#video-lightbox').click({ position: { x: 8, y: 8 } });
  await expect(page.locator('#video-lightbox')).not.toHaveAttribute('data-open', '');
  await expect(embed).not.toHaveAttribute('src');
  await expect(postPill).toBeFocused();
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
  expect(desktopHeights.length).toBe(4);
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

  await page.getByRole('button', { name: 'Talk to the agent', exact: true }).click();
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
  await expect(page.locator('.bubble-agent', { hasText: 'Heard: tell me about How Close' })).toBeVisible();
});

test('mute, end call and the footer stay on screen with a long history', async ({ page }) => {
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
  // fills 15%-85% of the frame's height.
  const scene = await boxOf(page.locator('.desk-scene'));
  const above = scene.y + 0.15 * scene.height - (nav.y + nav.height);
  const below = sheet.y - (scene.y + 0.85 * scene.height);
  expect(Math.abs(above - below)).toBeLessThan(2);
  expect(above).toBeGreaterThan(20);
  // The subject (chair back to desk edge, 35%-86% of the frame's width) is
  // centred left to right; the shadow to its left doesn't count.
  const leftGap = scene.x + 0.35 * scene.width;
  const rightGap = 390 - (scene.x + 0.86 * scene.width);
  expect(Math.abs(leftGap - rightGap)).toBeLessThan(2);

  await page.goto('/?view=resume');
  await expect(page.locator('#resume-overlay')).toHaveAttribute('data-open', '');
  // The home icon in the pill stays on screen over the résumé, and Download
  // PDF sits at the top of the card, below the pill.
  const home = await boxOf(page.getByRole('button', { name: 'Home' }));
  const download = await boxOf(page.locator('#resume-overlay [data-action="download"]'));
  expect(download.y).toBeGreaterThan(home.y + home.height);
  expect(download.y).toBeLessThan(200);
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
