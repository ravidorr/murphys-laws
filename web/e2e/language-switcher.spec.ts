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
  pages: { '': ['xx'], examples: ['xx'] }
};
// Pages that get the manifest (the dev server sends none, since no locale is live); /browse has no translation
const WITH_MANIFEST = ['/', '/examples', '/browse'];

test.use({ locale: 'xx-XX', extraHTTPHeaders: { 'Accept-Language': 'xx, es;q=0.9' } });

test.beforeEach(async ({ page }) => {
  // An earlier choice, once per browser session (an init script runs on every document, so it must not reset what a click stores)
  await page.addInitScript(() => {
    if (sessionStorage.getItem('seeded') === null) {
      sessionStorage.setItem('seeded', '1');
      localStorage.setItem('murphys-law-locale', 'other');
    }
  });
  await page.route((url) => WITH_MANIFEST.includes(url.pathname), async (route) => {
    if (route.request().resourceType() !== 'document') {
      await route.fallback();
      return;
    }
    const response = await route.fetch();
    const body = (await response.text()).replace('</head>', `<script type="application/json" id="locale-pages">${JSON.stringify(MANIFEST)}</script></head>`);
    await route.fulfill({ response, body });
  });
  await page.route((url) => url.pathname === '/xx/examples' || url.pathname === '/xx', (route) => route.fulfill({
    status: 200,
    contentType: 'text/html',
    body: '<!doctype html><html lang="xx-Latn"><head><meta charset="utf-8"><title>xx</title></head><body><main>Xx page</main></body></html>'
  }));
});

for (const pathname of WITH_MANIFEST) {
  test(`${pathname} is not redirected by the browser language or a remembered choice`, async ({ page }) => {
    const response = await page.goto(pathname);
    expect(response!.status()).toBe(200);
    expect(response!.request().redirectedFrom()).toBeNull();
    // The app has mounted and everything has settled: only then can a late client-side redirect show
    await expect(page.locator('footer')).toBeVisible();
    await page.waitForLoadState('networkidle');
    expect(new URL(page.url()).pathname).toBe(pathname);
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  });
}

test('a language hub is served as it is, with no redirect', async ({ page }) => {
  const response = await page.goto('/xx');
  expect(response!.status()).toBe(200);
  expect(response!.request().redirectedFrom()).toBeNull();
  await page.waitForLoadState('networkidle');
  expect(new URL(page.url()).pathname).toBe('/xx');
  await expect(page.locator('html')).toHaveAttribute('lang', 'xx-Latn');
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
  // It was "other" before the click, so this can only come from the click
  expect(await page.evaluate(() => localStorage.getItem('murphys-law-locale'))).toBe('xx');
});

test('the earlier choice is only a convenience: it is there and nothing used it', async ({ page }) => {
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  expect(await page.evaluate(() => localStorage.getItem('murphys-law-locale'))).toBe('other');
  expect(new URL(page.url()).pathname).toBe('/');
});

test('a page without a translation shows no switcher', async ({ page }) => {
  await page.goto('/browse');
  await expect(page.locator('footer')).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Language' })).toHaveCount(0);
});
