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
  }
  await expect(page.locator('.desk-name')).toBeVisible();
  const resumeTab = nav.getByRole('button', { name: 'Résumé' });
  const projectsTab = nav.getByRole('button', { name: 'Projects' });

  await resumeTab.click();
  await expect(page.locator('#desk')).toHaveAttribute('data-overlay', 'document');
  await expect(resumeTab).toHaveAttribute('aria-current', 'page');
  await expect(projectsTab).not.toHaveAttribute('aria-current', 'page');
  await expect(nav).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#desk')).toHaveAttribute('data-overlay', 'none');
  await expect(resumeTab).not.toHaveAttribute('aria-current', 'page');
  await projectsTab.click();
  await expect(page.locator('#desk')).toHaveAttribute('data-overlay', 'projects');
  await expect(projectsTab).toHaveAttribute('aria-current', 'page');
  await expect(nav).toBeVisible();
  await expect(page.locator('#chat-messages')).not.toContainText('You clicked');

  // A post is part of its project, so Projects stays highlighted, and Ankit's name clears it.
  await page.locator('[data-project="portfolio"] a[data-kind="blog"]').click();
  await expect(page.locator('#desk')).toHaveAttribute('data-overlay', 'post');
  await expect(projectsTab).toHaveAttribute('aria-current', 'page');
  await nav.getByRole('button', { name: 'Ankit: home' }).click();
  await expect(page.locator('#desk')).toHaveAttribute('data-overlay', 'none');
  await expect(projectsTab).not.toHaveAttribute('aria-current', 'page');
  // The visitor watched all of that happen, so the chat has nothing to add.
  await expect(page.locator('.tool-step')).toHaveCount(0);

  await expect(page.locator('#chat-input')).toHaveAttribute('placeholder', 'Ask anything, or type / for commands');
  await expect(page.locator('.footer-text')).toHaveText('AI can make mistakes. Check the résumé for details.');
  const title = await page.locator('h1.sr-only').boundingBox();
  expect(title?.width ?? 0).toBeLessThanOrEqual(2);
  expect(title?.height ?? 0).toBeLessThanOrEqual(2);
  await expect(page.locator('.bubble-agent').first()).toContainText('Ankit’s AI agent');
  await expect(page.locator('.bubble-agent').first()).toContainText('Senior AI Engineer');
  await expect(page.locator('.bubble-agent').nth(1)).toContainText('Show his résumé');
  await expect(page.locator('.bubble-agent').nth(2)).toContainText('Press the green button');
});

test('typing, /resume, and the suggestion open the résumé with the same chip', async ({ page }) => {
  const api = await installMocks(page);

  async function expectResume() {
    await expect(page.locator('#desk')).toHaveAttribute('data-overlay', 'document');
    await expect(page.locator('#resume-overlay')).toHaveAttribute('data-open', '');
    await expect(page.locator('.tool-step')).toHaveAttribute('data-call', RESUME_CHIP);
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

test('agent open_link offers one clickable link per turn without a second tool chip', async ({ page }) => {
  await installMocks(page);
  await openHome(page);
  await page.locator('#chat-input').fill("Open Living DC's GitHub repo");
  await page.locator('#chat-send-btn').click();
  await expect(page.locator('.tool-step[data-call^=\'open_link("living-dc.code")\']')).toHaveCount(1);
  await expect(page.locator('.tool-step')).toHaveText('Found the link to the code');
  const link = page.locator('.bubble-link a[data-link-offer="living-dc.code"]');
  await expect(link).toHaveAttribute('href', 'https://github.com/asbadatala/living-dc');
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  const popup = page.waitForEvent('popup');
  await link.click();
  await (await popup).close();
  await expect(page.locator('.tool-step[data-call^=\'open_link("living-dc.code")\']')).toHaveCount(1);

  await page.locator('#chat-input').fill('Take me to his GitHub');
  await page.locator('#chat-send-btn').click();
  await expect(page.locator('.tool-step[data-call^=\'open_link("github")\']')).toHaveCount(1);
  await expect(page.locator('.bubble-link a[data-link-offer="github"]')).toHaveCount(1);
  await expect(page.locator('.tool-step').last()).toHaveText('Found the GitHub link');

  await page.locator('#chat-input').fill('Take me to his GitHub');
  await page.locator('#chat-send-btn').click();
  await expect(page.locator('.tool-step[data-call^=\'open_link("github")\']')).toHaveCount(2);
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
  await expect(page.locator('.desk-veil')).toHaveCSS('opacity', '1');
  await expect(page.locator('.desk-veil')).toHaveCSS('backdrop-filter', 'blur(16px)');
  await expect(page.getByRole('heading', { name: /Projects/ })).toBeVisible();

  const pills = overlay.locator('a.pill');
  expect(await pills.count()).toBeGreaterThan(0);
  for (const pill of await pills.all()) {
    await expect(pill).toHaveAttribute('href', /^(?:https:\/\/|\/)/);
    await expect(pill).toHaveText(/Visit|Demo|LinkedIn|Blog|Code/);
  }
  await expect(overlay.locator('.project-demo-chip')).toHaveCount(0);
  const portfolio = overlay.locator('[data-project="portfolio"]');
  await expect(portfolio.locator('a.pill')).toHaveText(['Visit ↗', 'Blog', 'Code ↗']);
  await expect(overlay.locator('[data-project="how-close"] a.pill')).toHaveText(['Visit ↗', 'Blog', 'Code ↗']);
  await expect(overlay.locator('[data-project="living-dc"] ul.project-pills a.pill')).toHaveText([
    'Visit ↗',
    'Demo',
    'LinkedIn',
    'Blog',
    'Code ↗',
  ]);
  await expect(overlay.locator('[data-project="portfolio"] a.pill', { hasText: 'LinkedIn' })).toHaveCount(0);
  await expect(overlay.locator('[data-project="how-close"] a.pill', { hasText: 'LinkedIn' })).toHaveCount(0);
  await expect(overlay.locator('[data-project="mobile-app"]')).toHaveCount(0);

  await page.getByRole('button', { name: 'Ankit: home' }).click();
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
      expect(pillGroup.labels).toEqual(['Visit ↗', 'Demo', 'LinkedIn', 'Blog', 'Code ↗']);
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

      const pillLabel = mode === 'demo' ? 'Demo' : 'LinkedIn';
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

  const postPill = page.locator('[data-project="living-dc"] a.pill', { hasText: 'LinkedIn' });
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

test('cards look alike until the pointer is on one, and the grid and résumé use a wide window', async ({ page }) => {
  await installMocks(page);
  const cream = 'rgb(246, 240, 229)';
  const green = 'rgb(66, 71, 51)';
  await page.setViewportSize({ width: 2542, height: 1231 });
  await page.goto('/?view=projects');
  const cards = page.locator('.project-card');
  await expect(cards.first()).toBeVisible();
  await page.mouse.move(1500, 1200);
  const count = await cards.count();
  for (let i = 0; i < count; i++) await expect(cards.nth(i)).toHaveCSS('background-color', cream);
  await cards.nth(1).hover();
  await expect(cards.nth(1)).toHaveCSS('background-color', green);
  await expect(cards.nth(1)).toHaveCSS('transition-duration', '0s');
  await expect(cards.first()).toHaveCSS('background-color', cream);

  // All the cards share one row that reaches across the stage.
  const first = await boxOf(cards.first());
  const last = await boxOf(cards.last());
  const panel = await boxOf(page.locator('#panel'));
  expect(last.y).toBe(first.y);
  expect(panel.x - (last.x + last.width)).toBeLessThan(80);

  await page.goto('/?view=resume');
  await expect(page.locator('.resume-section').first()).toBeVisible();
  const sheet = await boxOf(page.locator('.resume-sheet'));
  expect(sheet.width).toBeGreaterThan(1000);
  // One column, as on the PDF.
  const sections = page.locator('.resume-section');
  expect((await boxOf(sections.nth(1))).x).toBe((await boxOf(sections.first())).x);

  // On a phone it fills the width, with the same 12px on both sides.
  await page.setViewportSize({ width: 390, height: 844 });
  const phone = await boxOf(page.locator('.resume-sheet'));
  expect(phone.x).toBe(12);
  expect(phone.width).toBe(366);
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

  // No card is ever tighter than 350px beside the chat, and Living DC's links stay on one line.
  for (const [width, columns] of [[1280, 2], [1728, 3], [2560, 4]]) {
    await page.setViewportSize({ width, height: 900 });
    const boxes = await page.locator('.project-card').evaluateAll((cards) =>
      cards.map((card) => card.getBoundingClientRect()).map(({ width: w, y }) => ({ w, y })),
    );
    expect(Math.min(...boxes.map((box) => box.w)), `${width}px`).toBeGreaterThanOrEqual(350);
    expect(boxes.filter((box) => box.y === boxes[0].y).length, `${width}px`).toBe(columns);
    const rows = await page.locator('[data-project="living-dc"] .pill').evaluateAll((pills) =>
      new Set(pills.map((pill) => pill.getBoundingClientRect().y)).size,
    );
    expect(rows, `${width}px`).toBe(1);
  }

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

/** @param {import('@playwright/test').Page} page */
const loopPaused = (page) => page.locator('#desk-loop').evaluate((el) => /** @type {HTMLVideoElement} */ (el).paused);

test('he types on the bare desk and through a call, and stops for an overlay and reduced motion', async ({ page }) => {
  await installMocks(page);
  for (const [width, file] of /** @type {const} */ ([[1440, 'typing.mp4'], [390, 'typing-mobile.mp4']])) {
    await page.setViewportSize({ width, height: 844 });
    await openHome(page);
    const loop = page.locator('#desk-loop');
    await expect(loop).toHaveAttribute('src', `/objects/desk/${file}`);
    await expect.poll(() => loop.evaluate((el) => /** @type {HTMLVideoElement} */ (el).currentTime)).toBeGreaterThan(0);
    // The video sits exactly on the render in the still: all of it on a phone, the left 1920 of 2587 units on desktop.
    const [scene, video] = [await boxOf(page.locator('.desk-scene')), await boxOf(loop)];
    expect(video.x).toBeCloseTo(scene.x, 0);
    expect(video.height).toBeCloseTo(scene.height, 0);
    expect(video.width / video.height).toBeCloseTo(16 / 9, 2);
  }

  await page.setViewportSize({ width: 1440, height: 844 });
  await page.getByRole('button', { name: 'Projects', exact: true }).click();
  await expect.poll(() => loopPaused(page)).toBe(true);
  await page.keyboard.press('Escape');
  await expect.poll(() => loopPaused(page)).toBe(false);

  const time = () => page.locator('#desk-loop').evaluate((el) => /** @type {HTMLVideoElement} */ (el).currentTime);
  // Start of the 12 seconds, so it doesn't loop back while this measures it. Once it moves, the overlay's pause is over.
  await page.locator('#desk-loop').evaluate((el) => { /** @type {HTMLVideoElement} */ (el).currentTime = 0; });
  await expect.poll(async () => { const t = await time(); return t > 0.1 && t < 5; }).toBe(true);
  // A call never touches the loop: no pause and no new source.
  await page.locator('#desk-loop').evaluate((el) => {
    const w = /** @type {any} */ (window);
    w.interruptions = [];
    for (const type of ['pause', 'emptied']) el.addEventListener(type, () => w.interruptions.push(type));
  });
  await page.getByRole('button', { name: 'Use voice mode' }).click();
  await expect(page.locator('#call-bar')).toHaveAttribute('data-connected', '');
  const during = await time();
  await expect.poll(time).toBeGreaterThan(during + 0.5);
  await page.getByRole('button', { name: 'End call' }).click();
  await expect(page.locator('#talk-btn')).toBeVisible();
  const after = await time();
  await expect.poll(time).toBeGreaterThan(after);
  expect(await page.evaluate(() => /** @type {any} */ (window).interruptions)).toEqual([]);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(page.locator('#desk-loop')).toBeHidden();
  await expect.poll(() => loopPaused(page)).toBe(true);
});

test('voice keeps the thread, shows the divider, and transcribes into bubbles', async ({ page }) => {
  test.setTimeout(45_000);
  const api = await installMocks(page);
  await openHome(page);
  await ask(page, 'What has Ankit shipped?');
  await ask(page, 'And what is he doing now?');

  await page.getByRole('button', { name: 'Use voice mode' }).click();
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
  // The desk carries on as it was during a call; only the panel changes.
  await expect(page.locator('#call-bar')).toBeVisible();
  await expect(page.locator('#talk-btn')).toBeHidden();
  expect(await loopPaused(page)).toBe(false);
  await expect(page.locator('.bubble-agent', { hasText: 'Heard: tell me about How Close' })).toBeVisible();
});

test('the name shrinks into the nav as a page slides up, and grows back on the way home', async ({ page }) => {
  await installMocks(page);
  await openHome(page);
  const name = page.locator('.desk-name');
  const home = page.locator('.desk-nav-home');
  const overlay = page.locator('#resume-overlay');
  const full = await boxOf(name);

  /** Clicks, then holds every animation at `ms`. @param {string} selector @param {number} ms */
  const clickAndHold = (selector, ms) =>
    page.evaluate(
      ([sel, at]) => {
        /** @type {HTMLElement} */ (document.querySelector(String(sel))).click();
        void document.body.offsetHeight;
        for (const animation of document.getAnimations()) {
          animation.pause();
          animation.currentTime = Number(at);
        }
      },
      [selector, ms],
    );
  const release = () => page.evaluate(() => document.getAnimations().forEach((animation) => animation.play()));

  // Partway: the big name is on its way up, the small one waits, and the page is still below its place.
  await clickAndHold('[data-nav-action="open_document"]', 100);
  await expect(name).toBeVisible();
  const partway = await boxOf(name);
  expect(partway.width).toBeLessThan(full.width);
  expect(partway.y).toBeLessThan(full.y);
  await expect(home.locator('.desk-nav-label')).toHaveCSS('opacity', '0');
  expect((await boxOf(overlay)).y).toBeGreaterThan(200);

  // Going home from there turns around from where the name is, with no jump.
  await clickAndHold('[data-nav-action="close_overlay"]', 0);
  const turned = await boxOf(name);
  expect(turned.width).toBeCloseTo(partway.width, 0);
  expect(turned.y).toBeCloseTo(partway.y, 0);
  await release();
  await expect.poll(async () => (await boxOf(name)).width).toBeCloseTo(full.width, 0);
  await expect(home).toBeHidden();
  // The role sits under the name, and comes back once the name has.
  const role = page.locator('.desk-role');
  await expect(role).toHaveCSS('opacity', '1');
  await expect(role).toHaveText('Senior AI Engineer');
  expect((await boxOf(role)).y).toBeGreaterThan(full.y + 0.865 * full.height);

  // The big name ends exactly on the small one, which takes over.
  await clickAndHold('[data-nav-action="open_document"]', 599.9);
  const landed = await boxOf(name);
  const label = await boxOf(home.locator('.desk-nav-label'));
  expect(Math.abs(landed.x - label.x)).toBeLessThan(3);
  expect(Math.abs(landed.y + landed.height / 2 - (label.y + label.height / 2))).toBeLessThan(2);
  await release();
  await expect(name).toBeHidden();
  await expect(role).toHaveCSS('opacity', '0');
  await expect(home.locator('.desk-nav-label')).toHaveCSS('opacity', '1');
  await expect.poll(async () => (await boxOf(overlay)).y).toBe(60);

  // With reduced motion it simply switches.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await home.click();
  await expect(name).toBeVisible();
  expect((await boxOf(name)).width).toBeCloseTo(full.width, 0);
});

test('one button ends the message box: voice when it is empty, Send once there is text', async ({ page }) => {
  await installMocks(page);
  await openHome(page);
  const voiceBtn = page.getByRole('button', { name: 'Use voice mode' });
  const send = page.getByRole('button', { name: 'Send' });
  await expect(voiceBtn).toBeVisible();
  await expect(send).toBeHidden();
  await expect(voiceBtn.locator('.tip')).toBeHidden();
  await voiceBtn.hover();
  await expect(voiceBtn.locator('.tip')).toBeVisible();
  await expect(voiceBtn.locator('.tip')).toHaveText('Use voice mode');

  await page.locator('#chat-input').fill('Hello');
  await expect(send).toBeVisible();
  await expect(voiceBtn).toBeHidden();
  await page.locator('#chat-input').fill('');
  await expect(voiceBtn).toBeVisible();
  await expect(send).toBeHidden();
});

test('the call bar says Connecting behind the microphone popup, and Cancel leaves the mic off', async ({ page }) => {
  await installMocks(page);
  // Holds each microphone request open, as the browser's popup does, until the test answers it.
  await page.addInitScript(() => {
    const w = /** @type {any} */ (window);
    w.micAnswers = [];
    w.micStreams = [];
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      await new Promise((resolve) => w.micAnswers.push(resolve));
      const stream = await real(constraints);
      w.micStreams.push(stream);
      return stream;
    };
  });
  await openHome(page);
  const bar = page.locator('#call-bar');
  const voiceBtn = page.getByRole('button', { name: 'Use voice mode' });
  /** @param {number} call */
  const allow = async (call) => {
    await page.waitForFunction((n) => /** @type {any} */ (window).micAnswers.length > n, call);
    await page.evaluate((n) => /** @type {any} */ (window).micAnswers[n](), call);
    await page.waitForFunction((n) => /** @type {any} */ (window).micStreams.length > n, call);
  };
  const live = () =>
    page.evaluate(() =>
      /** @type {any} */ (window).micStreams.map((/** @type {MediaStream} */ s) => s.getTracks().some((t) => t.readyState === 'live')),
    );

  await voiceBtn.click();
  await expect(bar).toContainText('Connecting');
  await expect(page.locator('#mute-btn')).toBeHidden();
  await page.getByRole('button', { name: 'Cancel call' }).click();
  await expect(bar).toBeHidden();
  await expect(voiceBtn).toBeVisible();

  // Allow arrives after the cancel: the mic goes straight off, and no call or error appears.
  await allow(0);
  await expect.poll(live).toEqual([false]);
  await expect(bar).toBeHidden();
  await expect(page.locator('#notice')).toBeHidden();
  await expect(page.locator('.voice-divider-label')).toHaveCount(0);

  // The next call works, and ends back at the message box with the mic off.
  await voiceBtn.click();
  await allow(1);
  await expect(bar).toContainText('Listening');
  await expect(bar).toContainText('00:0');
  await page.getByRole('button', { name: 'Mute microphone' }).click();
  await expect(bar).toContainText('You’re muted');
  await page.getByRole('button', { name: 'End call' }).click();
  await expect(voiceBtn).toBeVisible();
  await expect.poll(live).toEqual([false, false]);
});

test('mute, end call and the footer stay on screen with a long history', async ({ page }) => {
  test.setTimeout(45_000);
  await page.setViewportSize({ width: 1280, height: 640 });
  const api = await installMocks(page);
  await openHome(page);
  const paragraph = 'Tell me about the work behind this portfolio, in as much detail as you can. ';
  for (let i = 0; i < 6; i++) await ask(page, `${paragraph}${i}`);

  await page.getByRole('button', { name: 'Use voice mode' }).click();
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

test('on a phone the message box stays under every page, and the chat makes way for what it opens', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 664 });
  await installMocks(page);
  await openHome(page);
  const panel = page.locator('#panel');
  const input = page.locator('#chat-input');
  const resume = page.locator('#resume-overlay');
  const grip = page.locator('#sheet-grip');
  await expect(page.locator('.desk-name')).toBeVisible();
  await expect(input).toHaveAttribute('placeholder', 'Ask anything');

  for (const [button, overlay] of [['Résumé', '#resume-overlay'], ['Projects', '#projects-overlay']]) {
    await page.locator('#desk-nav').getByRole('button', { name: button }).click();
    await expect(page.locator(overlay)).toHaveAttribute('data-open', '');
    await expect(panel).toHaveAttribute('data-sheet', 'collapsed');
    const bar = await boxOf(panel);
    await expect.poll(async () => {
      const box = await boxOf(page.locator(overlay));
      return Math.round(box.y + box.height);
    }).toBe(Math.round(bar.y));
    // A tap in the box reaches it, not the page.
    const hit = await input.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === el;
    });
    expect(hit).toBe(true);
  }
  await page.locator('#desk-nav').getByRole('button', { name: 'Ankit: home' }).click();
  await expect(page.locator('#desk')).toHaveAttribute('data-overlay', 'none');
  await page.waitForTimeout(300);

  // Asking for the résumé from the open chat brings it up, with the chat out of the way when the reply is done.
  await grip.click();
  await expect(panel).toHaveAttribute('data-sheet', 'full');
  await input.fill('open your résumé');
  await page.locator('#chat-send-btn').click();
  await expect(resume).toHaveAttribute('data-open', '');
  await expect(panel).toHaveAttribute('data-sheet', 'collapsed');
  await page.waitForTimeout(900);
  await expect(panel).toHaveAttribute('data-sheet', 'collapsed');
  await expect(resume).toHaveAttribute('data-open', '');

  // Up for a question, down again: the résumé is still there.
  await grip.click();
  await expect(panel).toHaveAttribute('data-sheet', 'full');
  await grip.click();
  await expect(panel).toHaveAttribute('data-sheet', 'collapsed');
  await page.waitForTimeout(600);
  await expect(resume).toHaveAttribute('data-open', '');

  // Asking again for the page that is already open still shows it.
  await grip.click();
  await expect(panel).toHaveAttribute('data-sheet', 'full');
  await input.fill('/resume');
  await page.locator('#chat-send-btn').click();
  await expect(panel).toHaveAttribute('data-sheet', 'collapsed');
  await page.waitForTimeout(600);
  await expect(resume).toHaveAttribute('data-open', '');

  // Back lowers the chat first, and leaves the page alone.
  await grip.click();
  await expect(panel).toHaveAttribute('data-sheet', 'full');
  await page.goBack();
  await expect(panel).toHaveAttribute('data-sheet', 'collapsed');
  await expect(resume).toHaveAttribute('data-open', '');

  // Résumé, then projects, then home: the chat no longer brings the résumé back.
  await page.locator('#desk-nav').getByRole('button', { name: 'Projects' }).click();
  await expect(page.locator('#projects-overlay')).toHaveAttribute('data-open', '');
  await page.locator('#desk-nav').getByRole('button', { name: 'Ankit: home' }).click();
  await expect(page.locator('#desk')).toHaveAttribute('data-overlay', 'none');
  await page.waitForTimeout(400);
  await grip.click();
  await expect(panel).toHaveAttribute('data-sheet', 'full');
  await grip.click();
  await expect(panel).toHaveAttribute('data-sheet', 'collapsed');
  await page.waitForTimeout(600);
  await expect(page.locator('#desk')).toHaveAttribute('data-overlay', 'none');
  expect(new URL(page.url()).search).toBe('');

  // The same from a shared link.
  await page.goto('/?view=resume');
  await expect(resume).toHaveAttribute('data-open', '');
  await grip.click();
  await expect(panel).toHaveAttribute('data-sheet', 'full');
  await grip.click();
  await page.waitForTimeout(900);
  await expect(resume).toHaveAttribute('data-open', '');

  await input.fill('/');
  await expect(page.locator('#slash-menu')).toBeVisible();
  await expect(page.locator('#slash-hint')).toBeHidden();
});

test('below 1024px the chat is a bottom sheet and pages open above it', async ({ page }) => {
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
  // The name, the role and the desk are one group, centred between the pill and the chat bar. The desk itself
  // fills 15%-88% of the frame's height, and the name's letters 72% of its font size.
  const scene = await boxOf(page.locator('.desk-scene'));
  const name = await boxOf(page.locator('.desk-name'));
  const letters = { top: name.y + 0.145 * name.height, bottom: name.y + 0.865 * name.height };
  const above = letters.top - (nav.y + nav.height);
  const below = sheet.y - (scene.y + 0.881 * scene.height);
  expect(Math.abs(above - below)).toBeLessThan(3);
  expect(above).toBeGreaterThan(20);
  const role = await boxOf(page.locator('.desk-role'));
  await expect(page.locator('.desk-role')).toHaveText('Senior AI Engineer');
  expect(role.y - letters.bottom).toBeCloseTo(14, 0);
  expect(scene.y + 0.147 * scene.height - (role.y + role.height)).toBeCloseTo(28, 0);
  expect(name.x + name.width / 2).toBeCloseTo(195, 0);
  expect((0.77 - 0.381) * scene.width).toBeLessThan(390 * 0.7);
  // The subject (chair back to desk edge, 38%-77% of the frame's width) is
  // centred left to right; the shadow to its left doesn't count.
  const leftGap = scene.x + 0.381 * scene.width;
  const rightGap = 390 - (scene.x + 0.77 * scene.width);
  expect(Math.abs(leftGap - rightGap)).toBeLessThan(2);

  await page.goto('/?view=resume');
  await expect(page.locator('#resume-overlay')).toHaveAttribute('data-open', '');
  // Once it has finished sliding up.
  await expect.poll(async () => (await boxOf(page.locator('#resume-overlay'))).y).toBe(0);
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
  expect(resume?.height ?? 0).toBeCloseTo(sheet.y, 0);

  await page.goto('/?view=projects');
  await expect(page.locator('#projects-overlay')).toHaveAttribute('data-open', '');
  const grid = await page.locator('#projects-overlay').boundingBox();
  expect(grid?.width ?? 0).toBeGreaterThan(380);
  expect(grid?.height ?? 0).toBeCloseTo(sheet.y, 0);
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
  await expect(page.locator('.tool-step')).toHaveAttribute('data-call', RESUME_CHIP);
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
  // Email and phone only; LinkedIn and GitHub are in the nav.
  await expect(header).toHaveCount(2);
  await expect(page.locator('.resume-links')).not.toContainText(/linkedin|github|vercel/i);
  await expect(page.locator('.resume-body')).toContainText('specialization in Machine Learning');
  await expect(page.locator('.resume-body')).not.toContainText('Intern');

  const heading = page.locator('.resume-label-link', { hasText: 'Projects' });
  await expect(heading).toHaveAttribute('href', '/?view=projects');
  await heading.click();
  await expect(page.locator('#projects-overlay')).toHaveAttribute('data-open', '');
});

test('loading the site plays no closing slide, and opening a page still slides', async ({ page }) => {
  await installMocks(page);
  // A stylesheet that lands after the HTML is what let the hidden pages show and slide away.
  await page.route('**/css/home.css', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 400));
    await route.continue();
  });
  await page.addInitScript(() => {
    const seen = /** @type {string[]} */ ([]);
    Object.assign(window, { seen });
    document.addEventListener('transitionrun', (e) => {
      const { id, className } = /** @type {HTMLElement} */ (e.target);
      seen.push(`${id || className} ${e.propertyName}`);
    });
  });
  const seen = () => page.evaluate(() => /** @type {any} */ (window).seen);
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-ready', '');
  await page.waitForTimeout(300);
  expect(await seen()).toEqual([]);

  await page.locator('[data-nav-action="open_document"]').first().click();
  await expect(page.locator('#resume-overlay')).toHaveAttribute('data-open', '');
  // The browser reports the slide a frame after the page opens.
  await expect.poll(seen).toContain('resume-overlay transform');
});
