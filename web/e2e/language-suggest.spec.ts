// Playwright's local runner loads this package through CommonJS despite this package being ESM.
import { createRequire } from 'node:module';
import type * as Playwright from '@playwright/test';

const require = createRequire(import.meta.url);
const { expect, test }: typeof Playwright = require('@playwright/test');

// No locale is live in the dev server's pages and the strings file is written by the build, so this test adds both:
// a `locale-pages` manifest to the documents the server sends and /locale-suggest.json (the way the build does for
// live locales; no flag is changed). A normal browser is imitated: Playwright's default user agent and
// navigator.webdriver would, correctly, keep the card away.
const MANIFEST = {
  locales: [
    { code: 'de', nativeName: 'Deutsch', htmlLang: 'de', hreflang: 'de' },
    { code: 'zh', nativeName: '简体中文', htmlLang: 'zh-Hans', hreflang: 'zh-Hans' }
  ],
  pages: { '': ['de', 'zh'], examples: ['de'] }
};
const STRINGS = {
  de: {
    'suggest.message_page': 'Diese Seite ist auch auf Deutsch verfügbar.',
    'suggest.message_hub': 'Es gibt Artikel auf Deutsch. Die Gesetze bleiben englisch.',
    'suggest.action': 'Auf Deutsch lesen',
    'suggest.dismiss': 'Hinweis schließen',
    'suggest.region_label': 'Sprachvorschlag'
  },
  zh: {
    'suggest.message_page': '这个页面也有简体中文版。',
    'suggest.message_hub': '有简体中文文章，不过定律本身还是英文。',
    'suggest.action': '阅读简体中文版',
    'suggest.dismiss': '关闭提示',
    'suggest.region_label': '语言建议'
  }
};
const WITH_MANIFEST = ['/', '/examples', '/browse'];
const CHROME_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

test.use({ locale: 'de-DE', userAgent: CHROME_UA });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => false, configurable: true });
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
  await page.route((url) => url.pathname === '/locale-suggest.json', (route) => route.fulfill({ json: STRINGS }));
});

const card = (page: Playwright.Page) => page.getByRole('region', { name: 'Sprachvorschlag' });

test('a German browser on an English page is offered the same page in German, without a redirect', async ({ page }) => {
  await page.goto('/examples');
  await expect(card(page)).toBeVisible({ timeout: 8000 });
  await expect(card(page).getByRole('status')).toHaveText('Diese Seite ist auch auf Deutsch verfügbar.');
  const link = card(page).getByRole('link', { name: 'Auf Deutsch lesen' });
  await expect(link).toHaveAttribute('href', '/de/examples');
  await expect(link).toHaveAttribute('hreflang', 'de');
  expect(new URL(page.url()).pathname).toBe('/examples');
  // It does not take focus
  expect(await card(page).evaluate((element) => element.contains(document.activeElement))).toBe(false);
});

test('a page without a German version leads to the German hub and says so', async ({ page }) => {
  await page.goto('/browse');
  await expect(card(page)).toBeVisible({ timeout: 8000 });
  await expect(card(page).getByRole('status')).toHaveText('Es gibt Artikel auf Deutsch. Die Gesetze bleiben englisch.');
  await expect(card(page).getByRole('link', { name: 'Auf Deutsch lesen' })).toHaveAttribute('href', '/de');
});

test('Escape closes the card and hands focus to the page', async ({ page }) => {
  await page.goto('/examples');
  await expect(card(page)).toBeVisible({ timeout: 8000 });
  await card(page).getByRole('link', { name: 'Auf Deutsch lesen' }).focus();
  await page.keyboard.press('Escape');
  await expect(card(page)).toHaveCount(0);
  expect(await page.evaluate(() => document.activeElement?.id)).toBe('main-content');
});

test('closing the card is remembered', async ({ page }) => {
  await page.goto('/examples');
  await expect(card(page)).toBeVisible({ timeout: 8000 });
  await card(page).getByRole('button', { name: 'Hinweis schließen' }).click();
  await expect(card(page)).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('murphys-law-locale-suggest-dismissed'))).toBe('de');

  await page.reload();
  await page.waitForTimeout(5000);
  await expect(card(page)).toHaveCount(0);
});

test('the card does not move the page: its slot has no height and the card floats over the page', async ({ page }) => {
  await page.goto('/examples');
  await expect(card(page)).toBeVisible({ timeout: 8000 });
  const measured = await page.evaluate(() => {
    const slot = document.querySelector('.language-suggest-slot')!.getBoundingClientRect();
    const cardStyle = getComputedStyle(document.querySelector('.language-suggest')!);
    return { slotHeight: slot.height, position: cardStyle.position };
  });
  expect(measured).toEqual({ slotHeight: 0, position: 'absolute' });
});

test('a visitor who already chose a language is not asked', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('murphys-law-locale', 'de'));
  await page.goto('/examples');
  await page.waitForTimeout(5000);
  await expect(card(page)).toHaveCount(0);
});

test('an automated browser is not asked', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => true });
  });
  await page.goto('/examples');
  await page.waitForTimeout(5000);
  await expect(card(page)).toHaveCount(0);
});

test.describe('Traditional Chinese', () => {
  test.use({ locale: 'zh-TW' });
  test('is not offered Simplified Chinese', async ({ page }) => {
    await page.goto('/examples');
    await page.waitForTimeout(5000);
    await expect(page.locator('.language-suggest')).toHaveCount(0);
  });
});

test.describe('English', () => {
  test.use({ locale: 'en-US' });
  test('is not asked', async ({ page }) => {
    await page.goto('/examples');
    await page.waitForTimeout(5000);
    await expect(page.locator('.language-suggest')).toHaveCount(0);
  });
});

test('another notice takes the screen from the card, and nothing is remembered', async ({ page }) => {
  await page.goto('/examples');
  await expect(card(page)).toBeVisible({ timeout: 8000 });
  await page.evaluate(async () => {
    const path = '/src/components/update-notification.ts';
    const { showUpdateAvailable } = await import(path) as typeof import('../src/components/update-notification.ts');
    showUpdateAvailable(() => undefined);
  });
  await expect(page.locator('.pwa-notification')).toBeVisible();
  await expect(card(page)).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('murphys-law-locale-suggest-dismissed'))).toBeNull();
});
