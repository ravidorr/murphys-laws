import { createRequire } from 'node:module';
import type * as Playwright from '@playwright/test';

const require = createRequire(import.meta.url);
const { expect, test }: typeof Playwright = require('@playwright/test');

// The Markdown pages are a chunk loaded on first use (see definePreload in src/router.ts)

test('a Markdown page opened from another page renders, and Back and Forward still work', async ({ page }) => {
  await page.goto('/browse');
  await expect(page.getByRole('heading', { level: 1, name: /Browse.*All.*Murphy's Laws/i })).toBeVisible();

  await page.locator('footer a[href="/about"]').click();
  await expect(page).toHaveURL(/\/about$/);
  await expect(page.locator('.content-page h1')).toBeVisible();

  await page.goBack();
  await expect(page).toHaveURL(/\/browse/);
  await expect(page.getByRole('heading', { level: 1, name: /Browse.*All.*Murphy's Laws/i })).toBeVisible();

  await page.goForward();
  await expect(page).toHaveURL(/\/about$/);
  await expect(page.locator('.content-page h1')).toBeVisible();
});

test('a chunk that fails to load during in-app navigation falls back to loading the page from the server', async ({ page }) => {
  // The dev server serves src/views/content-pages.ts, a build serves assets/content-pages-<hash>.js
  await page.route(/content-pages(-[\w-]+)?\.(ts|js)/, (route) => route.abort());
  await page.goto('/browse');
  await expect(page.getByRole('heading', { level: 1, name: /Browse.*All.*Murphy's Laws/i })).toBeVisible();

  await page.locator('footer a[href="/about"]').click();
  // The full page load that follows is the first render, which cannot get the chunk either: it says so
  await expect(page).toHaveURL(/\/about$/);
  await expect(page.locator('.error-boundary-banner')).toBeVisible();
});
