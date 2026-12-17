import { createRequire } from 'node:module';
import type * as Playwright from '@playwright/test';

const require = createRequire(import.meta.url);
const { expect, test }: typeof Playwright = require('@playwright/test');

const parent = {
  id: 901,
  title: 'The Start-Stop Synchronicity',
  text: 'A red traffic light will turn green one second after the engine switches itself off.',
  upvotes: 3,
  downvotes: 0,
  category_slug: 'cars',
  category_name: 'Cars',
  attributions: [],
  corollaries: [
    { id: 902, title: 'The Ignition Corollary', text: 'The restart always feels twice as long with a horn behind you.', upvotes: 4, downvotes: 1 },
    { id: 903, title: 'Corollary', text: 'The light stays green just long enough to miss it.', upvotes: 0, downvotes: 0 }
  ],
  corollary_of: null
};

const child = {
  id: 902,
  title: 'The Ignition Corollary',
  text: 'The restart always feels twice as long with a horn behind you.',
  upvotes: 4,
  downvotes: 1,
  category_slug: 'cars',
  category_name: 'Cars',
  attributions: [],
  corollaries: [],
  corollary_of: { id: 901, title: parent.title, text: parent.text }
};

test.beforeEach(async ({ page }) => {
  await page.route(/\/api\/v1\/laws\/(901|902)(\?.*)?$/, async (route) => {
    const id = new URL(route.request().url()).pathname.split('/').pop();
    await route.fulfill({ json: id === '901' ? parent : child });
  });
  await page.route(/\/api\/v1\/laws\/\d+\/related/, (route) => route.fulfill({ json: { data: [], law_id: 0 } }));
});

test('a law page lists its corollaries above related laws and opens one', async ({ page }) => {
  await page.goto('/law/901');

  const section = page.locator('section.corollary-list');
  await expect(section.getByRole('heading', { level: 2, name: 'Corollaries' })).toBeVisible();
  await expect(section.getByText('2 consequences of this law')).toBeVisible();
  await expect(section.getByRole('link', { name: 'The Ignition Corollary' })).toBeVisible();
  // "Corollary" alone says nothing, so the card is named from its text
  await expect(section.getByRole('link', { name: 'The light stays green just long enough to miss it' })).toBeVisible();

  await section.getByRole('link', { name: 'The Ignition Corollary' }).click();
  await expect(page).toHaveURL(/\/law\/902$/);
  const banner = page.getByRole('link', { name: /Corollary of The Start-Stop Synchronicity/ });
  await expect(banner).toBeVisible();
  await expect(page.locator('section.corollary-list')).toHaveCount(0);
  await expect(page.locator('#law-breadcrumb').getByRole('link', { name: 'The Start-Stop Synchronicity' })).toBeVisible();

  await banner.click();
  await expect(page).toHaveURL(/\/law\/901$/);
  await expect(page.locator('section.corollary-list')).toBeVisible();
});

test('the "Corollary of" banner sits between the law card and the related laws', async ({ page }) => {
  await page.goto('/law/902');

  const card = page.locator('[data-law-card-root]');
  const banner = page.locator('a.parent-banner');
  // Related laws now follow the law card, so the banner sits between the card and that section
  const related = page.locator('[data-related-laws]');
  await expect(banner).toBeVisible();
  await expect(related).toBeVisible();

  const [cardBox, bannerBox, relatedBox] = await Promise.all([card.boundingBox(), banner.boundingBox(), related.boundingBox()]);
  expect(cardBox).not.toBeNull();
  expect(bannerBox).not.toBeNull();
  expect(relatedBox).not.toBeNull();
  // The banner takes the 3rem the cards and the Corollaries list leave between sections, on both sides
  const gapAboveBanner = bannerBox!.y - (cardBox!.y + cardBox!.height);
  const gapBelowBanner = relatedBox!.y - (bannerBox!.y + bannerBox!.height);
  expect(gapAboveBanner).toBeCloseTo(48, 0);
  expect(gapBelowBanner).toBeCloseTo(48, 0);
});

test('a corollary vote counts on the card and leaves the parent alone', async ({ page }) => {
  await page.route(/\/api\/v1\/laws\/902\/vote/, (route) => route.fulfill({ json: { upvotes: 5, downvotes: 1 } }));
  await page.goto('/law/901');

  await page.getByRole('button', { name: 'Upvote corollary: The Ignition Corollary' }).click();
  await expect(page.locator('.corollary-card[data-law-id="902"] [data-vote="up"] .count-num')).toHaveText('5');
  await expect(page.locator('[data-law-card-root] [data-upvote-count]')).toHaveText('3');
});

test('the corollaries list fits a phone screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/law/901');

  await expect(page.locator('section.corollary-list')).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(overflow).toBe(false);
});

test('adds a corollary to a published law from the law page', async ({ page }) => {
  let sent: Record<string, unknown> | null = null;
  await page.route(/\/api\/v1\/laws$/, async (route) => {
    sent = route.request().postDataJSON();
    await route.fulfill({ status: 201, json: { id: 77, parent_id: 901, status: 'in_review' } });
  });
  await page.goto('/law/901');

  const list = page.locator('section.corollary-list');
  await list.getByRole('button', { name: 'Add a corollary' }).click();
  const form = list.getByRole('form', { name: 'Add a corollary to this law' });
  await expect(form).toBeVisible();
  await expect(form.getByRole('button', { name: 'Submit corollary' })).toBeDisabled();

  await form.locator('#add-corollary-text').fill('The restart takes twice as long when someone is honking behind you.');
  await form.locator('#add-corollary-terms').check();
  await form.getByRole('button', { name: 'Submit corollary' }).click();

  await expect(list.getByText('We received your corollary')).toBeVisible();
  expect(sent).toMatchObject({ parent_id: 901, text: 'The restart takes twice as long when someone is honking behind you.' });
});

test.describe('submitting a law with corollaries', () => {
  const lawText = 'A red light turns green right after you stop watching it.';
  const first = 'The engine restarts slowly when someone behind you is honking.';
  const second = 'The green lasts just long enough for you to miss it.';

  test.beforeEach(async ({ page }) => {
    await page.route(/\/api\/v1\/categories(\?.*)?$/, (route) => route.fulfill({ json: { data: [] } }));
    await page.route(/\/api\/v1\/laws\/duplicates/, (route) => route.fulfill({ json: { data: [], text: '', limit: 5 } }));
  });

  test('adds two corollaries, labels the button after them and sends them with the law', async ({ page }) => {
    let sent: Record<string, unknown> | null = null;
    await page.route(/\/api\/v1\/laws$/, async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      sent = route.request().postDataJSON();
      return route.fulfill({
        status: 201,
        json: { id: 9001, title: null, text: lawText, status: 'in_review', corollaries: [{ id: 9002, title: 'The Ignition Corollary', text: first }, { id: 9003, title: null, text: second }], message: 'ok' }
      });
    });
    await page.goto('/submit');

    await page.getByLabel(/Law Text/).fill(lawText);
    await page.getByRole('button', { name: '+ Add a corollary' }).click();
    await page.getByLabel('Name (optional)').first().fill('The Ignition Corollary');
    await page.getByLabel('Text', { exact: true }).first().fill(first);
    await page.getByRole('button', { name: '+ Add a corollary' }).click();
    await page.getByLabel('Text', { exact: true }).nth(1).fill(second);
    await page.getByLabel(/I release this law/).check();

    await expect(page.getByText('2 of 5 added')).toBeVisible();
    const submit = page.locator('#submit-btn');
    await expect(submit).toHaveText('Submit law with 2 corollaries');
    await submit.click();

    await expect(page.locator('.submit-message')).toContainText('Your law and its 2 corollaries have been submitted');
    expect(sent).toMatchObject({
      text: lawText,
      corollaries: [{ title: 'The Ignition Corollary', text: first }, { text: second }]
    });
  });

  test('moves bullets typed into the law text into boxes, and the form fits a phone screen', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/submit');

    await page.getByLabel(/Law Text/).fill(`${lawText}\n\n• The Ignition Corollary: ${first}\n• The Green-Light Corollary: ${second}`);
    await expect(page.getByText('Looks like your text includes 2 corollaries.')).toBeVisible();
    await page.getByRole('button', { name: 'Move them into the boxes' }).click();

    await expect(page.getByText(/2 of 5 added/)).toBeVisible();
    await expect(page.getByLabel(/Law Text/)).toHaveValue(lawText);
    await expect(page.getByLabel('Text', { exact: true }).first()).toHaveValue(first);
    // The page's hidden spam-trap field is wider than a phone, so measure the corollaries group itself
    const overflow = await page.evaluate(() => {
      const right = document.querySelector('[data-corollaries]')!.getBoundingClientRect().right;
      return right > window.innerWidth;
    });
    expect(overflow).toBe(false);
  });
});
