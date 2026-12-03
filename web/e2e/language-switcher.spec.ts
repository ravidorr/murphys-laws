// Playwright's local runner loads this package through CommonJS despite this package being ESM.
import { createRequire } from 'node:module';
import type * as Playwright from '@playwright/test';

const require = createRequire(import.meta.url);
const { expect, test }: typeof Playwright = require('@playwright/test');

// No locale is live yet, so the dev server inlines no `locale-pages` manifest. This test adds one for a fixture
// locale ("xx", not in the real list) to the page the server sends, the way the build does for a live locale, and
// checks what the switcher does with it: it links to the real alternate URL, and nothing redirects, whatever the
// browser language and the remembered choice are.
const MANIFEST = {
  locales: [{ code: 'xx', nativeName: 'Xxish', htmlLang: 'xx-Latn', hreflang: 'xx-Latn' }],
  pages: { examples: ['xx'] }
};

test.use({ locale: 'xx-XX', extraHTTPHeaders: { 'Accept-Language': 'xx, es;q=0.9' } });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('murphys-law-locale', 'xx');
  });
  await page.route((url) => url.pathname === '/examples', async (route) => {
    if (route.request().resourceType() !== 'document') {
      await route.fallback();
      return;
    }
    const response = await route.fetch();
    const body = (await response.text()).replace('</head>', `<script type="application/json" id="locale-pages">${JSON.stringify(MANIFEST)}</script></head>`);
    await route.fulfill({ response, body });
  });
  await page.route((url) => url.pathname === '/xx/examples', (route) => route.fulfill({
    status: 200,
    contentType: 'text/html',
    body: '<!doctype html><html lang="xx-Latn"><head><meta charset="utf-8"><title>xx</title></head><body><main>Xx page</main></body></html>'
  }));
});

test('an English page is not redirected by the browser language or a remembered choice', async ({ page }) => {
  const response = await page.goto('/examples');
  expect(response!.status()).toBe(200);
  expect(response!.request().redirectedFrom()).toBeNull();
  await expect(page).toHaveURL(/\/examples$/);
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
});

test('the footer switcher links to the real alternate URL, with the current language marked', async ({ page }) => {
  await page.goto('/examples');
  const switcher = page.getByRole('navigation', { name: 'Language' });
  await expect(switcher).toBeVisible();
  const english = switcher.getByRole('link', { name: 'English' });
  const other = switcher.getByRole('link', { name: 'Xxish' });
  await expect(english).toHaveAttribute('href', '/examples');
  await expect(english).toHaveAttribute('aria-current', 'page');
  await expect(english).toHaveAttribute('lang', 'en');
  await expect(other).toHaveAttribute('href', '/xx/examples');
  await expect(other).toHaveAttribute('lang', 'xx-Latn');
  await expect(other).toHaveAttribute('hreflang', 'xx-Latn');
  await expect(other).not.toHaveAttribute('aria-current', /.*/);
});

test('following a language link by keyboard is one ordinary navigation to that URL, and the choice is remembered', async ({ page }) => {
  await page.goto('/examples');
  await page.getByRole('navigation', { name: 'Language' }).getByRole('link', { name: 'Xxish' }).focus();
  const [response] = await Promise.all([
    page.waitForResponse((candidate) => new URL(candidate.url()).pathname === '/xx/examples'),
    page.keyboard.press('Enter')
  ]);
  expect(response.status()).toBe(200);
  expect(response.request().redirectedFrom()).toBeNull();
  await expect(page).toHaveURL(/\/xx\/examples$/);
  await expect(page.locator('html')).toHaveAttribute('lang', 'xx-Latn');
  expect(await page.evaluate(() => localStorage.getItem('murphys-law-locale'))).toBe('xx');
});

test('a page without a translation shows no switcher', async ({ page }) => {
  await page.goto('/browse');
  await expect(page.getByRole('navigation', { name: 'Language' })).toHaveCount(0);
});
