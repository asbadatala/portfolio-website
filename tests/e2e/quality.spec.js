import { expect, test } from '@playwright/test';

import { contrastOffenders, hitOffenders, motionOffenders } from './audit.js';
import { installMocks, openHome } from './mock-api.js';

test('visible text meets 4.5:1 on the desk, the résumé and the grid', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 810 });
  await installMocks(page);
  await openHome(page);
  expect(await contrastOffenders(page)).toEqual([]);

  await page.goto('/?view=resume');
  await expect(page.locator('#resume-overlay')).toHaveAttribute('data-open', '');
  expect(await contrastOffenders(page)).toEqual([]);

  await page.goto('/?view=projects');
  await expect(page.locator('#projects-overlay')).toHaveAttribute('data-open', '');
  expect(await contrastOffenders(page)).toEqual([]);
});

test('hover and press use the 150ms motion token', async ({ page }) => {
  await installMocks(page);
  await openHome(page);
  const duration = await page.locator('.suggestion').first().evaluate((el) => getComputedStyle(el).transitionDuration);
  expect(duration.split(',')[0].trim()).toBe('0.15s');
});

test('reduced motion removes transitions and animations', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await installMocks(page);
  await openHome(page);
  const movers = await motionOffenders(page);
  const reader = movers.filter((item) => item.startsWith('#reader-overlay'));
  expect(movers.filter((item) => !item.startsWith('#reader-overlay'))).toEqual([]);
  expect(reader.length).toBeGreaterThan(0);
  for (const item of reader) expect(item).toMatch(/transition 0\.16s/);
  await expect(page.locator('.call-ring-outer')).toHaveCSS('animation-name', 'none');
  const duration = await page.locator('.suggestion').first().evaluate((el) => getComputedStyle(el).transitionDuration);
  for (const part of duration.split(',')) expect(parseFloat(part)).toBeLessThan(0.05);
});

test('hit areas are at least 44px, except the résumé’s inline links', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 810 });
  await installMocks(page);
  await page.goto('/?view=resume');
  await expect(page.locator('#resume-overlay')).toHaveAttribute('data-open', '');
  await expect(page.locator('#resume-overlay')).toHaveCSS('opacity', '1');
  await page.locator('#chat-input').click();
  await page.keyboard.type('/');
  await expect(page.locator('#slash-menu')).toBeVisible();

  const resume = await hitOffenders(page);
  expect(resume.filter((item) => !item.allowed)).toEqual([]);
  const links = resume.filter((item) => item.allowed);
  expect(links.length).toBeGreaterThan(0);
  for (const link of links) expect(Math.min(link.width, link.height)).toBeLessThan(44);

  await page.goto('/?view=projects');
  await expect(page.locator('#projects-overlay')).toHaveAttribute('data-open', '');
  await expect(page.locator('#projects-overlay')).toHaveCSS('opacity', '1');
  expect(await hitOffenders(page)).toEqual([]);
});

test('voice controls and the mobile sheet meet 44px', async ({ page }) => {
  test.setTimeout(45_000);
  const api = await installMocks(page);
  await page.setViewportSize({ width: 1440, height: 810 });
  await openHome(page);
  await page.getByRole('button', { name: 'Talk to the agent', exact: true }).click();
  await expect(page.locator('.voice-divider-label')).toContainText('Voice mode on');
  await expect.poll(() => api.stt !== null).toBe(true);
  expect(await hitOffenders(page)).toEqual([]);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.locator('#resume-name')).toHaveText('Ankit Badatala');
  expect((await hitOffenders(page)).filter((item) => !item.allowed)).toEqual([]);

  await page.locator('#chat-input').focus();
  await page.keyboard.type('/');
  await expect(page.locator('#slash-menu')).toBeVisible();
  expect((await hitOffenders(page)).filter((item) => !item.allowed)).toEqual([]);

  await page.goto('/?view=projects');
  await expect(page.locator('#projects-overlay')).toHaveAttribute('data-open', '');
  expect((await hitOffenders(page)).filter((item) => !item.allowed)).toEqual([]);
});
