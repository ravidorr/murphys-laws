// Playwright's local runner loads this package through CommonJS despite this package being ESM.
import { createRequire } from 'node:module';
import type * as Playwright from '@playwright/test';

const require = createRequire(import.meta.url);
const { expect, test }: typeof Playwright = require('@playwright/test');

// No locale is live yet, so the dev server inlines no `locale-pages` manifest. This test adds one, with all eight
// languages live, to the pages the server sends (the way the build does for live locales; no flag is changed), and
// checks the language menu of the header: it opens, lists English and the eight languages as real links, and each
// link goes to the same page in that language, or to that language's hub when the page has no translation there.
const MANIFEST = {
  locales: [
    { code: 'zh', nativeName: '简体中文', htmlLang: 'zh-Hans', hreflang: 'zh-Hans' },
    { code: 'es', nativeName: 'Español', htmlLang: 'es', hreflang: 'es' },
    { code: 'id', nativeName: 'Bahasa Indonesia', htmlLang: 'id', hreflang: 'id' },
    { code: 'pt', nativeName: 'Português', htmlLang: 'pt', hreflang: 'pt' },
    { code: 'fr', nativeName: 'Français', htmlLang: 'fr', hreflang: 'fr' },
    { code: 'ja', nativeName: '日本語', htmlLang: 'ja', hreflang: 'ja' },
    { code: 'ru', nativeName: 'Русский', htmlLang: 'ru', hreflang: 'ru' },
    { code: 'de', nativeName: 'Deutsch', htmlLang: 'de', hreflang: 'de' }
  ],
  pages: { '': ['zh', 'es', 'id', 'pt', 'fr', 'ja', 'ru', 'de'], examples: ['de'] }
};
const WITH_MANIFEST = ['/', '/examples', '/browse'];

test.beforeEach(async ({ page }) => {
  await page.route((url) => WITH_MANIFEST.includes(url.pathname), async (route) => {
    if (route.request().resourceType() !== 'document') {
      await route.fallback();
      return;
    }
    const response = await route.fetch();
    const body = (await response.text()).replace('</head>', `<script type="application/json" id="locale-pages">${JSON.stringify(MANIFEST)}</script></head>`);
    await route.fulfill({ response, body });
  });
  await page.route((url) => url.pathname === '/de/examples' || url.pathname === '/de', (route) => route.fulfill({
    status: 200,
    contentType: 'text/html',
    body: '<!doctype html><html lang="de"><head><meta charset="utf-8"><title>de</title></head><body><main>De page</main></body></html>'
  }));
});

test('the menu sits between the download button and the theme toggle', async ({ page }) => {
  await page.goto('/examples');
  // The Markdown pages load as their own chunk, so the header can arrive just after the load event
  await page.locator('.header-utility-actions').waitFor();
  const ids = await page.locator('.header-utility-actions > *').evaluateAll((elements) => elements.map((element) => element.id || element.className.split(' ')[0]));
  expect(ids).toEqual(['export-menu-container', 'locale-menu-container', 'theme-toggle']);
});

test('the theme toggle keeps its own resting style next to the language button', async ({ page }) => {
  await page.goto('/examples');
  const rest = await page.locator('#theme-toggle').evaluate((element) => {
    const style = getComputedStyle(element);
    const icon = getComputedStyle(element.querySelector('.icon')!);
    return { transform: style.transform, outline: style.outlineStyle, iconFill: icon.fill };
  });
  expect(rest.transform).toBe('none');
  expect(rest.outline).not.toBe('solid');
  expect(rest.iconFill).toBe('none');
  const sizes = await page.locator('#theme-toggle, #locale-toggle').evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().width));
  expect(sizes[0]).toBe(sizes[1]);
});

test('opens on click and lists English and the eight languages as links', async ({ page }) => {
  await page.goto('/examples');
  const toggle = page.getByRole('button', { name: 'Language: English' });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('#locale-panel')).toBeHidden();
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  const links = page.locator('#locale-panel a');
  await expect(links).toHaveText(['English', '简体中文', 'Español', 'Bahasa Indonesia', 'Português', 'Français', '日本語', 'Русский', 'Deutsch']);
  await expect(page.locator('#locale-panel a[aria-current="page"]')).toHaveText('English');
  // Targets are at least 44px (the design contract, web/DESIGN.md)
  for (const box of await links.evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().height))) {
    expect(box).toBeGreaterThanOrEqual(44);
  }
});

test('a link goes to the same page in that language, or to its hub when the page is not translated there', async ({ page }) => {
  await page.goto('/examples');
  await page.getByRole('button', { name: 'Language: English' }).click();
  await expect(page.locator('#locale-panel').getByRole('link', { name: 'Deutsch' })).toHaveAttribute('href', '/de/examples');
  await expect(page.locator('#locale-panel').getByRole('link', { name: 'Español' })).toHaveAttribute('href', '/es');
  await page.goto('/browse');
  await page.getByRole('button', { name: 'Language: English' }).click();
  await expect(page.locator('#locale-panel').getByRole('link', { name: 'Deutsch' })).toHaveAttribute('href', '/de');
  await expect(page.locator('#locale-panel').getByRole('link', { name: 'English' })).toHaveAttribute('href', '/browse');
});

test('works by keyboard: Enter opens, Tab walks the links, Escape closes and returns focus, a link navigates', async ({ page }) => {
  await page.goto('/examples');
  const toggle = page.getByRole('button', { name: 'Language: English' });
  await toggle.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#locale-panel')).toBeVisible();
  await expect(toggle).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.locator('#locale-panel').getByRole('link', { name: 'English' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('#locale-panel')).toBeHidden();
  await expect(toggle).toBeFocused();

  await page.keyboard.press('ArrowDown');
  await page.locator('#locale-panel').getByRole('link', { name: 'Deutsch' }).focus();
  const [response] = await Promise.all([
    page.waitForResponse((candidate) => new URL(candidate.url()).pathname === '/de/examples'),
    page.keyboard.press('Enter')
  ]);
  expect(response.status()).toBe(200);
  expect(response.request().redirectedFrom()).toBeNull();
  await expect(page).toHaveURL(/\/de\/examples$/);
  expect(await page.evaluate(() => localStorage.getItem('murphys-law-locale'))).toBe('de');
});

test('the tooltip does not cover the open panel', async ({ page }) => {
  await page.goto('/examples');
  const toggle = page.getByRole('button', { name: 'Language: English' });
  await toggle.focus();
  // Worst case, always: the tooltip has finished fading in when the panel opens, so it must go at once, not fade out over the panel
  await expect.poll(() => toggle.evaluate((element) => getComputedStyle(element, '::after').opacity)).toBe('1');
  await page.keyboard.press('Enter');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  const hidden = await toggle.evaluate((element) => ['::before', '::after'].every((pseudo) => getComputedStyle(element, pseudo).visibility === 'hidden' || getComputedStyle(element, pseudo).opacity === '0'));
  expect(hidden).toBe(true);
});

test('Tab past the last link closes the menu', async ({ page }) => {
  await page.goto('/examples');
  await page.getByRole('button', { name: 'Language: English' }).click();
  await page.locator('#locale-panel a').last().focus();
  await page.keyboard.press('Tab');
  await expect(page.locator('#locale-panel')).toBeHidden();
});

test('only one header popup is open at a time', async ({ page }) => {
  await page.goto('/examples');
  await page.getByRole('button', { name: 'Language: English' }).click();
  await expect(page.locator('#locale-panel')).toBeVisible();
  await page.locator('#nav-menu-toggle').click();
  await expect(page.locator('#locale-panel')).toBeHidden();
  await expect(page.locator('#nav-dropdown')).toHaveClass(/open/);
  await page.getByRole('button', { name: 'Language: English' }).click();
  await expect(page.locator('#nav-dropdown')).not.toHaveClass(/open/);
});

test('has no menu on a page of a build with no live language', async ({ page }) => {
  await page.goto('/contact');
  await expect(page.locator('#locale-toggle')).toHaveCount(0);
});

test('stays inside a phone viewport', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 700 });
  await page.goto('/examples');
  await page.getByRole('button', { name: 'Language: English' }).click();
  const box = await page.locator('#locale-panel').boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(375);
});
