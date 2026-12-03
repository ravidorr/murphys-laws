// Playwright's local runner loads this package through CommonJS despite this package being ESM.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type * as Playwright from '@playwright/test';

const require = createRequire(import.meta.url);
const { expect, test }: typeof Playwright = require('@playwright/test');

/**
 * Largest-contentful-paint guard for a prerendered law page (/law/<slug>).
 *
 * The page arrives with the law in its HTML. The app then asks the API for the law and renders its own card. If that
 * card's quote were a new element, larger than the prerendered one, Chrome would report it as a later largest
 * contentful paint, at the moment the bundle and the API answer arrive (3.7 s to 4.6 s on a phone, issue #453).
 * The prerendered card must be laid out like the app's (same width, same height down to the content under it) and the
 * app must keep the quote element, so the last LCP entry is the early paint, whichever element it is (the quote on a
 * phone, a wider paragraph under it on a desktop). jsdom cannot see paint timing, so this runs in a browser against the production build (web/dist):
 * run `npm run build:web` first. Without a build it is skipped locally and fails in CI.
 */

const DIST = path.resolve(process.cwd(), 'dist');
const lawsDir = path.join(DIST, 'law');
const hasBuild = fs.existsSync(path.join(DIST, 'index.html')) && fs.existsSync(lawsDir);

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
};

const VIEWPORTS = [
  { width: 360, height: 740 },
  { width: 412, height: 823 },
  { width: 1350, height: 900 },
];

function serveDist(): Promise<http.Server> {
  const server = http.createServer((req, res) => {
    const urlPath = decodeURIComponent((req.url ?? '/').split('?')[0]!);
    let file = path.join(DIST, path.normalize(urlPath));
    // Like nginx's try_files $uri/index.html
    if (file.startsWith(DIST) && fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    if (!file.startsWith(DIST) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

function plain(escaped: string): string {
  return escaped.replace(/&#0?39;|&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

/** The first law page of the build that has a quote: its address (the folder is the slug), id and text, read from the prerendered HTML */
function prerenderedLaw(): { slug: string; id: string; title: string; text: string; context: string; categorySlug?: string; categoryName?: string } {
  for (const slug of fs.readdirSync(lawsDir)) {
    const file = path.join(lawsDir, slug, 'index.html');
    if (!fs.existsSync(file)) continue;
    const html = fs.readFileSync(file, 'utf8');
    const match = /<blockquote class="law-text lod-quote-large">([^<]+)<\/blockquote>/.exec(html);
    const heading = /<h1 class="card-title section-title">([\s\S]*?)<\/h1>/.exec(html);
    const contextMatch = /<p class="law-context-text">([^<]*)<\/p>/.exec(html);
    const categoryMatch = /<a class="breadcrumb-link" href="\/category\/([^"]+)">([^<]*)<\/a>/.exec(html);
    const idMatch = /data-id="(\d+)"/.exec(html);
    if (match && heading && idMatch && contextMatch) {
      return { slug, id: idMatch[1]!, title: plain(heading[1]!.split('<span class="accent-text">').join('').split('</span>').join('')), text: plain(match[1]!), context: plain(contextMatch[1]!), categorySlug: categoryMatch?.[1], categoryName: categoryMatch ? plain(categoryMatch[2]!) : undefined };
    }
  }
  throw new Error('No prerendered law page with a quote in web/dist/law');
}

test.describe('prerendered law page LCP', () => {
  test.skip(!hasBuild && !process.env.CI, 'needs the production build: run npm run build:web');

  let server: http.Server;
  let origin: string;

  test.beforeAll(async () => {
    expect(hasBuild, 'web/dist/law is missing: run npm run build:web before the e2e suite').toBe(true);
    server = await serveDist();
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  test.afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  for (const viewport of VIEWPORTS) {
    test(`the last LCP entry comes from the prerendered page and the app keeps its quote: ${viewport.width}x${viewport.height}`, async ({ browser }) => {
      const { slug, id, title, text, context: categoryContext, categorySlug, categoryName } = prerenderedLaw();
      const context = await browser.newContext({ viewport });
      const page = await context.newPage();
      await page.route('**/api/**', (route) => {
        const url = route.request().url();
        const isLaw = new RegExp(`/api/v1/laws/${slug}(\\?|$)`).test(url);
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(isLaw ? { id: Number(id), slug, title, text, category_context: categoryContext, category_slug: categorySlug, category_name: categoryName, upvotes: 1, downvotes: 0, attributions: [] } : { data: [], total: 0 }),
        });
      });
      // The app bundle arrives late, as on a phone, so the prerendered page is on screen first
      await page.route('**/assets/index-*.js', async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 800));
        await route.continue();
      });
      await page.addInitScript(() => {
        const w = window as unknown as { __lcp: Array<{ time: number; el: Element | null }>; __appAt: number; __early: Element | null };
        w.__lcp = [];
        w.__appAt = 0;
        w.__early = null;
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) w.__lcp.push({ time: entry.startTime, el: (entry as unknown as { element: Element | null }).element });
        }).observe({ type: 'largest-contentful-paint', buffered: true });
        // The app takes over when its own card container holds a quote
        new MutationObserver(() => {
          if (!w.__early) w.__early = document.querySelector('blockquote.lod-quote-large');
          if (!w.__appAt && document.querySelector('[data-law-card-container] blockquote[data-law-text]')) w.__appAt = performance.now();
        }).observe(document, { childList: true, subtree: true });
      });
      await page.goto(`${origin}/law/${slug}`, { waitUntil: 'load' });
      await expect(page.locator('[data-law-card-container] blockquote[data-law-text]')).toBeVisible();
      await page.waitForTimeout(500);

      const result = await page.evaluate(() => {
        const w = window as unknown as { __lcp: Array<{ time: number; el: Element | null }>; __appAt: number; __early: Element | null };
        const last = w.__lcp[w.__lcp.length - 1];
        return {
          appAt: w.__appAt,
          entries: w.__lcp.length,
          lastTime: last?.time ?? 0,
          appKeptEarlyQuote: w.__early === document.querySelector('[data-law-card-container] blockquote[data-law-text]'),
        };
      });
      await context.close();

      expect(result.appAt, 'the app took over the page').toBeGreaterThan(0);
      expect(result.appKeptEarlyQuote, 'the app keeps the prerendered quote element').toBe(true);
      expect(result.entries).toBeGreaterThan(0);
      expect(result.lastTime, 'the last LCP entry must come from the early paint, before the app rendered').toBeLessThan(result.appAt);
    });
  }
});
