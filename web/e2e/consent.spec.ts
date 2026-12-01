// Playwright's local runner loads this package through CommonJS despite this package being ESM.
import { createRequire } from 'node:module';
import type * as Playwright from '@playwright/test';

const require = createRequire(import.meta.url);
const { expect, test }: typeof Playwright = require('@playwright/test');

// The consent bar and the tracking services run only on the production site (murphys-laws.com), so on the
// dev server this checks the other half of the rule: nothing tracks and nothing asks. The production
// behaviour (nothing before a choice, accept, reject, withdraw) is covered by the unit tests in
// tests/consent*.test.ts and was checked in a browser against a production build.
const TRACKERS = /googletagmanager|google-analytics|googlesyndication|doubleclick|cdn\.pendo\.io|sentry\.io/;

test('no tracker is requested and no consent bar shows off the production host', async ({ page }) => {
  const requested: string[] = [];
  page.on('request', (request) => {
    if (TRACKERS.test(request.url())) requested.push(request.url());
  });

  await page.goto('/privacy');
  await expect(page.getByRole('heading', { name: /Privacy/ }).first()).toBeVisible();
  await page.waitForTimeout(1000);

  expect(requested).toEqual([]);
  await expect(page.locator('#consent-bar')).toHaveCount(0);
  await expect(page.locator('footer').getByRole('link', { name: 'Privacy choices' })).toHaveAttribute('href', '/privacy');
});
