// Playwright's local runner loads this package through CommonJS despite this package being ESM.
import { createRequire } from 'node:module';
import type * as Playwright from '@playwright/test';

const require = createRequire(import.meta.url);
const { expect, test }: typeof Playwright = require('@playwright/test');

// The "Update Available" toast needs a new service worker version, so this shows it by calling the component, as
// pwa.spec.ts does. It checks the dark design (it was a white card on the dark theme) and that two notices
// never share the screen.
async function showToast(page: Playwright.Page): Promise<void> {
  await page.evaluate(async () => {
    const path = '/src/components/update-notification.ts';
    const { showUpdateAvailable } = await import(path) as typeof import('../src/components/update-notification.ts');
    showUpdateAvailable(() => undefined);
  });
}

function luminance(rgb: string): number {
  const [r, g, b] = (rgb.match(/\d+(\.\d+)?/g) ?? ['0', '0', '0']).slice(0, 3).map((value) => {
    const channel = Number(value) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

for (const scheme of ['light', 'dark'] as const) {
  test(`the update toast is readable in the ${scheme} theme`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto('/');
    await showToast(page);
    const toast = page.locator('.pwa-notification');
    await expect(toast).toBeVisible();
    await expect(toast.getByText('Update Available')).toBeVisible();
    const colors = await page.evaluate(() => {
      const root = document.querySelector('.pwa-notification')!;
      const style = (selector: string) => getComputedStyle(root.querySelector(selector)!);
      return {
        background: getComputedStyle(root).backgroundColor,
        title: style('.pwa-notification-title').color,
        message: style('.pwa-notification-message').color,
        later: style('[data-action="dismiss"]').color,
        icon: style('.pwa-notification-icon').color
      };
    });
    expect(contrast(colors.title, colors.background)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(colors.message, colors.background)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(colors.later, colors.background)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(colors.icon, colors.background)).toBeGreaterThanOrEqual(3);
    if (scheme === 'dark') expect(luminance(colors.background)).toBeLessThan(0.05);
    else expect(luminance(colors.background)).toBeGreaterThan(0.9);
  });
}

test('the toast fits a 320px screen and Later removes it and leaves focus on the page', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/');
  await showToast(page);
  const toast = page.locator('.pwa-notification');
  await expect(toast).toBeVisible();
  const box = (await toast.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(320);
  await toast.getByRole('button', { name: 'Later' }).focus();
  await page.keyboard.press('Enter');
  await expect(toast).toHaveCount(0);
  expect(await page.evaluate(() => document.activeElement?.id)).toBe('main-content');
});

test('a higher notice takes the screen from the toast, so two never show at once', async ({ page }) => {
  await page.goto('/');
  await showToast(page);
  await page.evaluate(async () => {
    const path = '/src/utils/notices.ts';
    const { requestNotice } = await import(path) as typeof import('../src/utils/notices.ts');
    (window as unknown as { result: string }).result = requestNotice('install', { grant: () => undefined });
  });
  expect(await page.evaluate(() => (window as unknown as { result: string }).result)).toBe('granted');
  await expect(page.locator('.pwa-notification')).toHaveCount(0);
  // The toast keeps its place in line: it comes back after the install prompt is gone and the quiet gap has passed
  await page.evaluate(async () => {
    const path = '/src/utils/notices.ts';
    const { releaseNotice } = await import(path) as typeof import('../src/utils/notices.ts');
    releaseNotice('install');
  });
  await expect(page.locator('.pwa-notification')).toHaveCount(0);
  await expect(page.locator('.pwa-notification')).toBeVisible({ timeout: 8000 });
});
