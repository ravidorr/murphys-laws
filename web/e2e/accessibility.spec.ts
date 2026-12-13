import { createRequire } from 'node:module';
import type AxeBuilderType from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import type * as Playwright from '@playwright/test';

const require = createRequire(import.meta.url);
const { expect, test }: typeof Playwright = require('@playwright/test');
const AxeBuilder: typeof AxeBuilderType = require('@axe-core/playwright').default;

// WCAG AA accessibility tests using axe-core
// These tests verify automated accessibility compliance across key pages

async function waitForGlobalStyles(page: Page): Promise<void> {
  // Wait until the external stylesheet is applied so Axe does not scan
  // browser-default button styles during navigation.
  await page.waitForFunction(() => {
    const button = document.querySelector('form[aria-label="Site Search"] button[type="submit"]');
    if (!button) return false;

    const style = window.getComputedStyle(button);
    return style.backgroundColor === 'rgb(13, 94, 161)' && style.color === 'rgb(255, 255, 255)';
  });
}

test.describe('Accessibility - WCAG AA Compliance', () => {
  test('home page has no critical accessibility violations', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByText("Murphy's Law of the Day")).toBeVisible({ timeout: 10000 });
    await waitForGlobalStyles(page);

    const accessibilityScanResults = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();

    // Filter out minor issues and focus on serious/critical
    const seriousViolations = accessibilityScanResults.violations.filter(
      v => v.impact === 'critical' || v.impact === 'serious'
    );

    expect(seriousViolations).toEqual([]);
  });

  test('browse page has no critical accessibility violations', async ({ page }) => {
    await page.goto('/browse');
    await expect(page.getByRole('heading', { level: 1, name: /Browse.*All.*Murphy's Laws/i })).toBeVisible({ timeout: 10000 });
    await waitForGlobalStyles(page);

    const accessibilityScanResults = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();

    const seriousViolations = accessibilityScanResults.violations.filter(
      v => v.impact === 'critical' || v.impact === 'serious'
    );

    expect(seriousViolations).toEqual([]);
  });

  test('calculator page has no critical accessibility violations', async ({ page }) => {
    await page.goto('/calculator/sods-law');
    await expect(page.getByRole('heading', { level: 1, name: "Sod's Law Calculator" })).toBeVisible({ timeout: 10000 });
    await waitForGlobalStyles(page);

    const accessibilityScanResults = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();

    const seriousViolations = accessibilityScanResults.violations.filter(
      v => v.impact === 'critical' || v.impact === 'serious'
    );

    expect(seriousViolations).toEqual([]);
  });

  test('skip link is visible on focus', async ({ page }) => {
    await page.goto('/');
    const skipLink = page.locator('.skip-link');
    await skipLink.focus();
    await expect(skipLink).toBeFocused();
    await expect(skipLink).toBeVisible();
    await expect(skipLink).toHaveText('Skip to main content');
  });

  test('keyboard navigation works for law cards', async ({ page }) => {
    await page.goto('/browse');
    await expect(page.locator('.law-card-mini').first()).toBeVisible({ timeout: 10000 });

    const firstLawCard = page.locator('.law-card-mini').first();
    await firstLawCard.focus();
    await expect(firstLawCard).toBeFocused();

    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/law\/[a-z0-9]+(-[a-z0-9]+)*$/);
  });

  test('focus moves to main content on route change', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByText("Murphy's Law of the Day")).toBeVisible({ timeout: 10000 });

    await page.locator('[data-home-zone="archive-search"] a[data-nav="browse"]').click();
    await expect(page).toHaveURL(/\/browse/);

    const mainContent = page.locator('main');
    await expect(mainContent).toHaveAttribute('tabindex', '-1');
  });

  // The "ready for offline" toast appears on the first visit, while an audit is reading the page. Its entrance used to
  // fade from opacity 0, and axe measures text at its current opacity (a contrast of 1.17 in dark mode), so the audit
  // is run right after the toast is added, while it is still sliding in.
  for (const colorScheme of ['light', 'dark'] as const) {
    test(`the offline-ready toast keeps its colour contrast while it slides in (${colorScheme})`, async ({ page }) => {
      await page.setViewportSize({ width: 375, height: 812 });
      await page.emulateMedia({ colorScheme });
      await page.goto('/examples');
      await expect(page.locator('main h1')).toBeVisible({ timeout: 10000 });
      await waitForGlobalStyles(page);
      await page.evaluate(() => {
        const toast = document.createElement('div');
        toast.className = 'pwa-notification';
        toast.setAttribute('role', 'status');
        toast.innerHTML = '<div class="pwa-notification-content"><div class="pwa-notification-text">'
          + '<strong class="pwa-notification-title">Ready for Offline</strong>'
          + '<p class="pwa-notification-message">App is now available offline.</p></div></div>'
          + '<div class="pwa-notification-actions"><button class="pwa-notification-btn pwa-notification-btn-secondary" data-action="dismiss">Got it</button></div>';
        document.body.append(toast);
      });

      // Hold the entrance animation at its first frame, so the audit does not depend on timing: a fade from opacity 0
      // would be measured at opacity 0 here every time
      await page.evaluate(() => {
        for (const animation of document.getAnimations()) {
          animation.pause();
          animation.currentTime = 0;
        }
      });

      const results = await new AxeBuilder({ page }).include('.pwa-notification').withRules(['color-contrast']).analyze();

      expect(results.violations).toEqual([]);
    });
  }

  const auditedRoutes = [
    '/',
    '/browse',
    '/categories',
    '/category/murphys-computer-laws',
    '/law/2',
    '/examples',
    '/books',
    '/posters',
    '/murphys-law-vs-sods-law',
    '/submit',
    '/favorites',
    '/calculator/sods-law',
    '/calculator/buttered-toast',
  ];

  // A phone and a desktop, in both colour schemes. WCAG 2.2 AA adds the 24px target size (2.5.8) to the 2.1 rules,
  // and "label in name" (2.5.3, axe's label-content-name-mismatch) is off in axe by default. Lighthouse reports all
  // of them on a phone, so they are checked at every impact level, not only serious and critical.
  const viewports = {
    mobile: { width: 375, height: 812 },
    desktop: { width: 1280, height: 800 },
  } as const;

  for (const [viewportName, viewport] of Object.entries(viewports)) {
    for (const colorScheme of ['light', 'dark'] as const) {
      for (const route of auditedRoutes) {
        test(`${route} passes axe at ${viewportName} width in ${colorScheme} reduced-motion mode`, async ({ page }) => {
          await page.setViewportSize(viewport);
          await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
          await page.goto(route);
          await expect(page.locator('main h1')).toBeVisible({ timeout: 10000 });
          if (route === '/categories') {
            // The heading is in the page before the categories load; audit the cards, not the loading message
            await expect(page.locator('.category-cluster .category-card').first()).toBeVisible({ timeout: 10000 });
          }
          await waitForGlobalStyles(page);

          const standards = await new AxeBuilder({ page })
            .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
            .analyze();
          const labelInName = await new AxeBuilder({ page })
            .withRules(['label-content-name-mismatch'])
            .analyze();

          expect([...standards.violations, ...labelInName.violations]).toEqual([]);
        });
      }
    }
  }
});
