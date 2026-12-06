import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { serializeFrontMatter, type TranslationFrontMatter } from '../../shared/i18n/front-matter.ts';
import type { Locale } from '../../shared/i18n/locales.ts';
import { hashSourceText } from '../../shared/i18n/source-hash.ts';
import { checkTranslations, resolveTranslations, type EnglishPage, type TranslationFile, type TranslationRecord } from '../../shared/i18n/translations.ts';
import { buildLinkTargets, buildLocaleManifest, applyHreflang, applyLocaleHead, checkLocaleOutput, buildSuggestCatalog, checkManifestEverywhere, checkSuggestCatalog, injectJsonScript, planLocalePages } from '../scripts/locale-pages.ts';
import { CONTENT_FIGURE_TEXT } from '../scripts/content-figure-text.ts';
import { CONTENT_PAGES, applyPageMetadata, buildSitemapXml, readLocaleChrome, renderLocaleHub, renderTranslatedPage } from '../scripts/ssg.ts';
import { HUB_GROUPS } from '../../shared/i18n/hub-groups.ts';
import { createTranslator } from '../../shared/i18n/chrome.ts';
import { chromeSourceHashes } from '../../shared/i18n/chrome-files.ts';
import { renderHreflangLinks } from '../../shared/i18n/alternates.ts';

const SITE = 'https://murphys-laws.com';
const template = `<!doctype html>
<html lang="en">
<head>
  <title>T</title>
  <meta name="description" content="d">
  <meta name="robots" content="index, follow">
  <link rel="canonical" href="${SITE}/">
  <link rel="alternate" hreflang="en" href="${SITE}/">
  <link rel="alternate" hreflang="x-default" href="${SITE}/">
  <meta property="og:type" content="website">
  <meta property="og:url" content="${SITE}/">
  <meta property="og:title" content="t">
  <meta property="og:description" content="d">
  <meta property="og:image" content="i">
  <meta property="twitter:url" content="${SITE}/">
  <meta property="twitter:title" content="t">
  <meta property="twitter:description" content="d">
  <meta property="twitter:image" content="i">
</head>
<body><main></main></body>
</html>`;

const shell = template.replace('<main></main>', '<main id="main-content" class="flex-1 container page"></main>');

// Fixture locales that are not in the real list: the whole pipeline has to work from the list it is given.
const xx: Locale = { code: 'xx', nativeName: 'Xxish', htmlLang: 'xx-Latn', ogLocale: 'xx_XX', hreflang: 'xx-Latn', status: 'live' };
const yy: Locale = { code: 'yy', nativeName: 'Yyish', htmlLang: 'yy', ogLocale: 'yy_YY', hreflang: 'yy', status: 'draft' };
const english: EnglishPage[] = [
  { slug: 'about', file: 'about.md', raw: '# About\n\nText.\n' },
  { slug: 'examples/tech', file: 'examples-tech.md', raw: '# Tech\n\nText.\n' }
];

function translation(locale: Locale, page: EnglishPage, reviewedBy = 'Reviewer'): TranslationFile {
  const data: TranslationFrontMatter = {
    locale: locale.code, slug: page.slug, source_file: page.file, source_hash: hashSourceText(page.raw), source_version: '1',
    translated_by: 'Agency', reviewed_by: reviewedBy, reviewed_on: reviewedBy === 'pending' ? '' : '2026-12-01', title: 'Titulo', description: 'Desc',
    ...(locale.status === 'live' ? { native_reviewed_by: 'Native', native_reviewed_on: '2026-12-02' } : {})
  };
  return { dir: locale.code, fileName: page.file, raw: `${serializeFrontMatter(data)}# Hola\n` };
}

describe('head helpers', () => {
  it('replaces the template pair with a cluster, or removes every alternate', () => {
    const cluster = [{ hreflang: 'en', href: `${SITE}/about` }, { hreflang: 'xx-Latn', href: `${SITE}/xx/about` }, { hreflang: 'x-default', href: `${SITE}/about` }];
    const withCluster = applyHreflang(template, cluster);
    expect(withCluster.match(/hreflang=/g)).toHaveLength(3);
    expect(withCluster).toContain(renderHreflangLinks(cluster));
    expect(applyHreflang(template, null)).not.toContain('hreflang');
    expect(applyHreflang(template, null)).toContain('<link rel="canonical"');
  });

  it('sets html lang and og:locale', () => {
    const html = applyLocaleHead(template, xx);
    expect(html).toContain('<html lang="xx-Latn">');
    expect(html).toContain(`<meta property="og:locale" content="xx_XX">\n  <meta property="og:url"`);
  });
});

describe('planLocalePages', () => {
  it('puts only indexable translations in the cluster and in the sitemap entries', () => {
    const records = resolveTranslations([translation(xx, english[0]!), translation(xx, english[1]!, 'pending'), translation(yy, english[0]!)], {
      locales: [xx, yy], english
    });
    const plan = planLocalePages(SITE, english.map((p) => p.slug), records);
    expect(plan.alternatesBySlug.get('about')!.map((a) => a.hreflang)).toEqual(['en', 'xx-Latn', 'x-default']);
    expect(plan.alternatesBySlug.get('examples/tech')!.map((a) => a.hreflang)).toEqual(['en', 'x-default']);
    expect(plan.translationEntries).toEqual([
      { locale: xx, slug: 'about', lastmod: '2026-12-01', alternates: plan.alternatesBySlug.get('about') },
      { locale: xx, slug: '', alternates: [] }
    ]);
    expect(plan.pages.map((p) => `${p.path}:${p.indexable}`)).toEqual([
      '/about:true', '/xx/about:true', '/yy/about:false', '/examples/tech:true', '/xx/examples/tech:false', '/xx:true', '/yy:false'
    ]);
    expect(plan.hubs.map((hub) => `${hub.locale.code}:${hub.indexable}:${hub.records.length}`)).toEqual(['xx:true:2', 'yy:false:1']);
    expect(plan.pages.find((p) => p.path === '/yy/about')!.alternates).toEqual([]);
  });

  it('gives an indexable translation without review date no lastmod', () => {
    const file = translation(xx, english[0]!);
    const records = resolveTranslations([{ ...file, raw: file.raw.replace('reviewed_on: 2026-12-01', 'reviewed_on:') }], { locales: [xx], english });
    expect(planLocalePages(SITE, ['about'], records).translationEntries[0]!.lastmod).toBeUndefined();
  });
});

const contentPages = english.map((p) => ({ slug: p.slug, file: p.file, title: p.slug, description: p.slug }));

describe('a fixture locale goes through the whole pipeline', () => {
  let dist: string;
  beforeEach(async () => { dist = await fs.mkdtemp(path.join(os.tmpdir(), 'dist-')); });
  afterEach(async () => { await fs.rm(dist, { recursive: true, force: true }); });

  async function build(files: TranslationFile[], locales: Locale[]): Promise<{ failures: string[]; sitemap: string; problems: string[] }> {
    const context = { locales, english, today: '2026-12-02' };
    const records = resolveTranslations(files, context);
    const plan = planLocalePages(SITE, english.map((p) => p.slug), records);
    const write = async (route: string, html: string): Promise<void> => {
      await fs.mkdir(path.join(dist, route), { recursive: true });
      await fs.writeFile(path.join(dist, route, 'index.html'), html);
    };
    await write('', template);
    for (const page of english) {
      const url = `/${page.slug}`;
      await write(page.slug, applyHreflang(applyPageMetadata(template, { title: 'E', description: 'e', canonicalPath: url }), plan.alternatesBySlug.get(page.slug)!));
    }
    for (const record of records) {
      const indexable = record.state === 'indexable';
      let html = applyPageMetadata(template, { title: 'T', description: 'd', canonicalPath: `/${record.locale.code}/${record.slug}`, robots: indexable ? undefined : 'noindex' });
      html = applyHreflang(applyLocaleHead(html, record.locale), indexable ? plan.alternatesBySlug.get(record.slug)! : null);
      await write(`${record.locale.code}/${record.slug}`, html);
    }
    const chrome = { t: createTranslator({}), strings: {} };
    for (const hub of plan.hubs) await write(hub.locale.code, await renderLocaleHub({ template: shell, hub, chrome }));
    const manifest = buildLocaleManifest(records);
    const sitemap = buildSitemapXml({
      baseUrl: SITE, laws: [], categories: [], contentMetadata: {}, staticRoutePaths: [],
      contentPages,
      alternatesBySlug: plan.alternatesBySlug, translationEntries: plan.translationEntries
    });
    return {
      failures: await checkLocaleOutput({ distDir: dist, siteUrl: SITE, pages: plan.pages, sitemapXml: sitemap, locales, manifest }),
      sitemap,
      problems: checkTranslations(files, context).map((p) => p.message)
    };
  }

  it('builds consistent output for a live locale and a draft one', async () => {
    const files = [translation(xx, english[0]!), translation(xx, english[1]!, 'pending'), translation(yy, english[0]!)];
    const { failures, sitemap, problems } = await build(files, [xx, yy]);
    expect(problems).toEqual([]);
    expect(failures).toEqual([]);
    expect(sitemap).toContain('<loc>https://murphys-laws.com/xx/about</loc>');
    expect(sitemap).not.toContain('/yy/');
    // The hub is in the sitemap without a trailing slash and, having no English counterpart, without alternates
    const hubEntry = /<url>\s*<loc>https:\/\/murphys-laws\.com\/xx<\/loc>[^]*?<\/url>/.exec(sitemap)![0];
    expect(hubEntry).not.toContain('xhtml:link');
    expect(sitemap).not.toContain('/xx/examples/tech');
    const draftHtml = await fs.readFile(path.join(dist, 'yy/about/index.html'), 'utf-8');
    expect(draftHtml).toContain('<meta name="robots" content="noindex">');
    expect(draftHtml).toContain('<html lang="yy">');
    expect(draftHtml).not.toContain('hreflang');
    const liveHtml = await fs.readFile(path.join(dist, 'xx/about/index.html'), 'utf-8');
    expect(liveHtml).toContain('<link rel="canonical" href="https://murphys-laws.com/xx/about">');
    expect(liveHtml).toContain('<meta property="og:url" content="https://murphys-laws.com/xx/about">');
    expect(liveHtml).toContain('<meta property="twitter:url" content="https://murphys-laws.com/xx/about">');
    expect(liveHtml).toContain('hreflang="xx-Latn"');
  });

  it('keeps the en and x-default pair on an English page that has no translation', async () => {
    const { failures } = await build([translation(xx, english[0]!)], [xx]);
    expect(failures).toEqual([]);
    const html = await fs.readFile(path.join(dist, 'examples/tech/index.html'), 'utf-8');
    expect(html.match(/hreflang="/g)).toHaveLength(2);
  });

  it('flags every kind of inconsistency', async () => {
    const files = [translation(xx, english[0]!)];
    const context = { locales: [xx], english, today: '2026-12-02' };
    const plan = planLocalePages(SITE, ['about'], resolveTranslations(files, context));
    const sitemap = buildSitemapXml({
      baseUrl: SITE, laws: [], categories: [], contentMetadata: {}, staticRoutePaths: [],
      contentPages: [{ slug: 'about', file: 'about.md', title: 'a', description: 'a' }],
      alternatesBySlug: plan.alternatesBySlug, translationEntries: plan.translationEntries
    });
    const failures = (extra: string): Promise<string[]> => checkLocaleOutput({ distDir: dist, siteUrl: SITE, pages: plan.pages, sitemapXml: sitemap + extra, locales: [xx] });

    // Nothing written yet: pages, hreflang targets and sitemap entries are all missing from dist
    const missing = await failures('');
    expect(missing).toContain('/about: page is not in dist');
    expect(missing).toContain('/xx/about: page is not in dist');
    expect(missing).toContain('sitemap: /xx/about is not in dist');
    expect(missing).toContain('sitemap: alternate https://murphys-laws.com/xx/about is not in dist');

    // A translation that is noindex but planned as indexable, with a wrong canonical, language and cluster
    await fs.mkdir(path.join(dist, 'about'), { recursive: true });
    await fs.mkdir(path.join(dist, 'xx/about'), { recursive: true });
    await fs.writeFile(path.join(dist, 'about/index.html'), applyHreflang(template, [{ hreflang: 'en', href: `${SITE}/about` }]));
    await fs.writeFile(path.join(dist, 'xx/about/index.html'), `<html lang="en"><meta name="robots" content="noindex"><link rel="canonical" href="${SITE}/about">`);
    const wrong = await failures('');
    expect(wrong).toContain('/xx/about: noindex state does not match the plan');
    expect(wrong).toContain('/xx/about: not its own canonical');
    expect(wrong).toContain('/xx/about: <html lang> is not xx-Latn');
    expect(wrong).toContain('/xx/about: hreflang links differ from its cluster (not reciprocal)');
    expect(wrong).toContain('/about: hreflang links differ from its cluster (not reciprocal)');
    expect(wrong).toContain('sitemap: /xx/about is noindex');

    // A noindex page that carries alternates, and a sitemap entry that the plan does not know
    const draft = { ...plan.pages[1]!, indexable: false, alternates: [] };
    await fs.writeFile(path.join(dist, 'xx/about/index.html'), `<html lang="xx-Latn"><meta name="robots" content="noindex"><link rel="canonical" href="${SITE}/xx/about"><link rel="alternate" hreflang="en" href="${SITE}/about">`);
    const drafted = await checkLocaleOutput({ distDir: dist, siteUrl: SITE, pages: [plan.pages[0]!, draft], sitemapXml: `${sitemap}<loc>${SITE}/xx/ghost</loc>`, locales: [xx] });
    expect(drafted).toContain('/xx/about: a noindex page must carry no hreflang alternates');
    expect(drafted).toContain('sitemap: /xx/ghost is not in dist');
    expect(drafted).toContain('sitemap: /xx/about is not an indexable page of the plan');

    // An indexable translation that the sitemap leaves out
    const missingFromSitemap = await checkLocaleOutput({ distDir: dist, siteUrl: SITE, pages: plan.pages, sitemapXml: '<urlset></urlset>', locales: [xx] });
    expect(missingFromSitemap).toContain('/xx/about: indexable translation is missing from the sitemap');
  });
});

describe('checkManifestEverywhere', () => {
  it('requires the manifest exactly once in every generated page, and skips the static offline page', async () => {
    const dist = await fs.mkdtemp(path.join(os.tmpdir(), 'dist-'));
    try {
      const entry = { locales: [], pages: {} };
      expect(await checkManifestEverywhere(dist, null)).toEqual([]);
      const page = (name: string, html: string): Promise<void> => fs.mkdir(path.dirname(path.join(dist, name)), { recursive: true }).then(() => fs.writeFile(path.join(dist, name), html));
      const withData = '<head><script type="application/json" id="locale-pages">{}</script></head>';
      await page('index.html', withData);
      await page('law/1/index.html', withData);
      await page('404.html', '<head></head>');
      await page('browse/index.html', withData + withData);
      await page('offline.html', '<head></head>');
      await page('law/1/notes.txt', 'ignored');
      expect((await checkManifestEverywhere(dist, entry)).sort()).toEqual([
        '404.html: carries the language switcher data 0 times, expected once',
        `${path.join('browse', 'index.html')}: carries the language switcher data 2 times, expected once`
      ]);
    } finally {
      await fs.rm(dist, { recursive: true, force: true });
    }
  });
});

const FIVE = { 'suggest.message_page': 'a', 'suggest.message_hub': 'b', 'suggest.action': 'c', 'suggest.dismiss': 'd', 'suggest.region_label': 'e' };
const SUGGEST_MANIFEST = { locales: [{ code: 'de', nativeName: 'Deutsch', htmlLang: 'de', hreflang: 'de' }, { code: 'fr', nativeName: 'Français', htmlLang: 'fr', hreflang: 'fr' }], pages: {} };

describe('buildSuggestCatalog', () => {
  it('is null without a manifest or without a qualifying locale', () => {
    expect(buildSuggestCatalog(null, () => FIVE)).toBeNull();
    expect(buildSuggestCatalog(SUGGEST_MANIFEST, () => undefined)).toBeNull();
  });

  it('keeps exactly the five keys of the locales that have them all, non-empty', () => {
    const catalog = buildSuggestCatalog(SUGGEST_MANIFEST, (code) => (code === 'de' ? { ...FIVE, other: 'x' } : { ...FIVE, 'suggest.action': '' }));
    expect(catalog).toEqual({ de: FIVE });
  });
});

describe('checkSuggestCatalog', () => {
  it('passes with no manifest, and when every locale has its five strings', async () => {
    const dist = await fs.mkdtemp(path.join(os.tmpdir(), 'dist-'));
    try {
      expect(await checkSuggestCatalog(dist, null)).toEqual([]);
      await fs.writeFile(path.join(dist, 'locale-suggest.json'), JSON.stringify({ de: FIVE, fr: FIVE }));
      expect(await checkSuggestCatalog(dist, SUGGEST_MANIFEST)).toEqual([]);
    } finally {
      await fs.rm(dist, { recursive: true, force: true });
    }
  });

  it('fails for a missing file, invalid JSON, a missing locale and a missing or empty string', async () => {
    const dist = await fs.mkdtemp(path.join(os.tmpdir(), 'dist-'));
    try {
      expect(await checkSuggestCatalog(dist, SUGGEST_MANIFEST)).toEqual(['locale-suggest.json: missing, so no visitor would be offered a language']);
      await fs.writeFile(path.join(dist, 'locale-suggest.json'), 'not json');
      expect((await checkSuggestCatalog(dist, SUGGEST_MANIFEST))[0]).toMatch(/^locale-suggest\.json: not valid JSON/);
      await fs.writeFile(path.join(dist, 'locale-suggest.json'), JSON.stringify({ de: { ...FIVE, 'suggest.dismiss': '' } }));
      expect(await checkSuggestCatalog(dist, SUGGEST_MANIFEST)).toEqual([
        'locale-suggest.json: de lacks suggest.dismiss',
        'locale-suggest.json: fr lacks suggest.message_page, suggest.message_hub, suggest.action, suggest.dismiss, suggest.region_label'
      ]);
    } finally {
      await fs.rm(dist, { recursive: true, force: true });
    }
  });
});

describe('checkLocaleOutput read errors', () => {
  it('rethrows a read error that is not a missing file', async () => {
    const dist = await fs.mkdtemp(path.join(os.tmpdir(), 'dist-'));
    await fs.writeFile(path.join(dist, 'about'), 'a file where a directory should be');
    const plan = planLocalePages(SITE, ['about'], []);
    await expect(checkLocaleOutput({ distDir: dist, siteUrl: SITE, pages: plan.pages, sitemapXml: '', locales: [xx] })).rejects.toThrow();
    await fs.rm(dist, { recursive: true, force: true });
  });
});

describe('renderTranslatedPage', () => {
  const page = { slug: 'about', file: 'about.md', title: 'About', description: 'About' };
  const record = (reviewedBy: string, locale: Locale = xx): TranslationRecord => resolveTranslations([translation(locale, english[0]!, reviewedBy)], { locales: [xx, yy], english })[0]!;
  const alternates = [{ hreflang: 'en', href: `${SITE}/about` }, { hreflang: 'xx-Latn', href: `${SITE}/xx/about` }, { hreflang: 'x-default', href: `${SITE}/about` }];

  it('renders an indexable page with its language, canonical, cluster and translated card', async () => {
    const html = await renderTranslatedPage({ template: shell, record: record('Reviewer'), page, archiveSize: 1234, alternates });
    expect(html).toContain('<html lang="xx-Latn">');
    expect(html).toContain('<meta property="og:locale" content="xx_XX">');
    expect(html).toContain(`<link rel="canonical" href="${SITE}/xx/about">`);
    expect(html).toContain('<meta name="robots" content="index, follow">');
    expect(html.match(/hreflang="/g)).toHaveLength(3);
    expect(html).toContain('<title>Titulo - Murphy&#039;s Law Archive</title>');
    expect(html).toContain('Hola');
    expect(html).toContain('data-locale-page="xx"');
    expect(html).toMatch(/"inLanguage":\s*"xx-Latn"/);
    expect(html).toMatch(/"dateModified":\s*"2026-12-01"/);
  });

  it('shows the origin story photo on a translated page, with the translation of its alt text and caption', async () => {
    const origin = { slug: 'origin-story', file: 'origin-story.md', title: 'Origin', description: 'Origin' };
    const zh = { ...xx, code: 'zh', htmlLang: 'zh-Hans', hreflang: 'zh-Hans' };
    const withBody = { ...record('Reviewer'), locale: zh, body: '# Titulo\n\nHola' };
    const html = await renderTranslatedPage({ template: shell, record: withBody, page: origin, archiveSize: 1, alternates });
    expect(html.match(/<figure class="content-figure">/g)).toHaveLength(1);
    expect(html).toContain('src="/img/sledtrk.jpg"');
    expect(html).toContain(CONTENT_FIGURE_TEXT['origin-story']!['zh']!.caption);
    expect(html).toContain(`alt="${CONTENT_FIGURE_TEXT['origin-story']!['zh']!.alt}"`);
    expect(html.indexOf('<figure')).toBeGreaterThan(html.indexOf('<div class="card-body">'));
  });

  it('falls back to the English alt text for a language with no translation of it, and adds no photo to other pages', async () => {
    const origin = { slug: 'origin-story', file: 'origin-story.md', title: 'Origin', description: 'Origin' };
    const html = await renderTranslatedPage({ template: shell, record: { ...record('Reviewer'), body: '# Titulo\n\nHola' }, page: origin, archiveSize: 1, alternates });
    expect(html).toContain('Black-and-white photo of a helmeted test subject');
    const about = await renderTranslatedPage({ template: shell, record: record('Reviewer'), page, archiveSize: 1, alternates });
    expect(about).not.toContain('<figure');
  });

  it('replaces every spelling of the archive size placeholder and fails when the shell has no main', async () => {
    const twice = { ...record('Reviewer'), body: '{{ARCHIVE_SIZE}} y {{ ARCHIVE_SIZE }}' };
    const html = await renderTranslatedPage({ template: shell, record: twice, page, archiveSize: 5, alternates });
    expect(html).not.toContain('ARCHIVE_SIZE');
    await expect(renderTranslatedPage({ template, record: record('Reviewer'), page, archiveSize: 5, alternates })).rejects.toThrow('no <main> to fill');
  });

  it('points links to pages the locale has at the locale, and every other link at the English page', async () => {
    const withLinks = { ...record('Reviewer'), body: `Ver [la guia](/examples/tech), [el origen](${SITE}/origin-story), [inicio](/) y [explorar](/browse).\n\n\`\`\`\nGET ${SITE}/examples/tech\n\`\`\`\n` };
    const html = await renderTranslatedPage({ template: shell, record: withLinks, page, archiveSize: 1, alternates, translatedSlugs: new Set(['about', 'examples/tech']) });
    expect(html).toContain('<a href="/xx/examples/tech">la guia</a>');
    expect(html).toContain(`<a href="${SITE}/origin-story">el origen</a>`);
    expect(html).toContain('<a href="/">inicio</a>');
    expect(html).toContain('<a href="/browse">explorar</a>');
    expect(html).toContain(`GET ${SITE}/examples/tech`);
    const unchanged = await renderTranslatedPage({ template: shell, record: withLinks, page, archiveSize: 1, alternates });
    expect(unchanged).toContain('<a href="/examples/tech">la guia</a>');
  });

  it('renders a noindex page without alternates, formats the archive size for the locale and honours fullTitle', async () => {
    const draftRecord = { ...record('pending'), body: '# Hola\n\n{{ARCHIVE_SIZE}} leyes\n' };
    const html = await renderTranslatedPage({ template: shell, record: draftRecord, page: { ...page, fullTitle: true }, archiveSize: 1234, alternates });
    expect(html).toContain('<meta name="robots" content="noindex">');
    expect(html).not.toContain('hreflang="');
    expect(html).toContain('<title>Titulo</title>');
    expect(html).toContain(`${(1234).toLocaleString('xx-Latn')} leyes`);
    expect(html).not.toContain('{{ARCHIVE_SIZE}}');
  });
});

describe('the pages a translated page links to in its own language', () => {
  const records = resolveTranslations([translation(xx, english[0]!), translation(xx, english[1]!, 'pending'), translation(yy, english[0]!)], { locales: [xx, yy], english });
  const targets = buildLinkTargets(records);
  const of = (code: string, slug: string) => records.find((r) => r.locale.code === code && r.slug === slug)!;

  it('gives an indexable page only the indexable pages of its locale', () => {
    expect(targets(of('xx', 'about'))).toEqual(new Set(['about']));
    expect(targets(of('yy', 'about'))).toEqual(new Set(['about']));
  });

  it('gives a noindex page every built page of its locale', () => {
    expect(of('xx', 'examples/tech').state).toBe('noindex');
    expect(targets(of('xx', 'examples/tech'))).toEqual(new Set(['about', 'examples/tech']));
  });
});

describe('the language switcher data', () => {
  const live = (...codes: string[]) => resolveTranslations(codes.flatMap((code) => [translation(code === 'xx' ? xx : yy, english[0]!), translation(code === 'xx' ? xx : yy, english[1]!, 'pending')]), { locales: [xx, yy], english });

  it('lists live locales with their pages, and the hub under the empty slug', () => {
    expect(buildLocaleManifest(live('xx'))).toEqual({
      locales: [{ code: 'xx', nativeName: 'Xxish', htmlLang: 'xx-Latn', hreflang: 'xx-Latn' }],
      pages: { '': ['xx'], about: ['xx'] }
    });
  });

  it('lists a page only when it is indexable, so the switcher never links to a noindex page', () => {
    // "examples/tech" is built for xx but its review is pending: it stays at its own URL, noindex, and is not offered
    expect(buildLocaleManifest(live('xx'))!.pages['examples/tech']).toBeUndefined();
    const onlyPending = resolveTranslations([translation(xx, english[1]!, 'pending')], { locales: [xx], english });
    expect(onlyPending[0]!.state).toBe('noindex');
    expect(buildLocaleManifest(onlyPending)).toBeNull();
  });

  it('never lists a draft locale, and is null when no live locale has a page', () => {
    expect(buildLocaleManifest(live('xx', 'yy'))!.locales.map((locale) => locale.code)).toEqual(['xx']);
    expect(buildLocaleManifest(live('xx', 'yy'))!.pages['about']).toEqual(['xx']);
    expect(buildLocaleManifest(live('yy'))).toBeNull();
    expect(buildLocaleManifest([])).toBeNull();
  });

  it('puts JSON in the head with every < escaped', () => {
    const html = injectJsonScript('<head>\n</head>', 'locale-pages', { a: '</script><b>' });
    expect(html).toBe('<head>\n  <script type="application/json" id="locale-pages">{"a":"\\u003c/script>\\u003cb>"}</script>\n</head>');
  });

  it('refuses a template without a head to put data in', () => {
    expect(() => injectJsonScript('<body></body>', 'locale-pages', {})).toThrow('no </head>');
  });

  it('is checked against dist: a draft locale and a missing target are failures', async () => {
    const dist = await fs.mkdtemp(path.join(os.tmpdir(), 'dist-'));
    try {
      await fs.mkdir(path.join(dist, 'xx/about'), { recursive: true });
      await fs.writeFile(path.join(dist, 'xx/about/index.html'), 'x');
      const entry = { code: 'xx', nativeName: 'X', htmlLang: 'xx', hreflang: 'xx' };
      const manifest = { locales: [entry], pages: { about: ['xx', 'yy', 'zz'], other: [] } };
      const failures = await checkLocaleOutput({ distDir: dist, siteUrl: SITE, pages: [], sitemapXml: '', locales: [xx, yy], manifest });
      expect(failures).toEqual(['switcher: "yy" is not a live locale', 'switcher: "zz" is not a live locale', 'switcher: /about is not in dist']);
      // A page of a locale the manifest does not list, and a path the switcher would drop at runtime
      await fs.mkdir(path.join(dist, 'about'), { recursive: true });
      await fs.writeFile(path.join(dist, 'about/index.html'), 'x');
      const bad = { locales: [], pages: { about: ['xx'], 'a b': ['xx'] } };
      expect(await checkLocaleOutput({ distDir: dist, siteUrl: SITE, pages: [], sitemapXml: '', locales: [xx], manifest: bad })).toEqual([
        'switcher: "xx" has pages but no entry in the manifest\'s locales',
        'switcher: "xx" has pages but no entry in the manifest\'s locales',
        'switcher: /xx/a b is not a same-site path',
        'switcher: /xx/a b is not in dist',
        'switcher: /a b is not a same-site path',
        'switcher: /a b is not in dist'
      ]);
    } finally {
      await fs.rm(dist, { recursive: true, force: true });
    }
  });
});

describe('interface strings in the build', () => {
  const record = (slug: string, reviewedBy = 'Reviewer'): TranslationRecord => {
    const file = english.find((p) => p.slug === slug) ?? { slug, file: `${slug}.md`, raw: '# X\n\nT\n' };
    return resolveTranslations([translation(xx, file, reviewedBy)], { locales: [xx], english: [file] })[0]!;
  };
  const chrome = (strings: Record<string, string>) => ({ t: createTranslator({ 'seo.page_title': '{title} - Site', 'notice.laws_in_english': 'Laws are English', 'notice.legal_english': 'English is legal', 'hub.heading': 'Hub', 'hub.description': 'Hub desc', 'hub.intro': 'Intro', 'hub.group_guides': 'Guides', 'hub.group_collections': 'Collections', 'nav.examples': 'Examples', 'footer.about': 'About', 'hub.browse_english': 'Browse (English)' }, strings), strings });
  const page = { slug: 'about', file: 'about.md', title: 'About', description: 'About' };
  const alternates = [{ hreflang: 'en', href: `${SITE}/about` }, { hreflang: 'x-default', href: `${SITE}/about` }];

  it('takes the title suffix and the notice from the locale, with English as the fallback', async () => {
    const translated = await renderTranslatedPage({ template: shell, record: record('about'), page, archiveSize: 1, alternates, chrome: chrome({ 'seo.page_title': '{title} | Sitio', 'notice.laws_in_english': 'Las leyes están en inglés' }) });
    expect(translated).toContain('<title>Titulo | Sitio</title>');
    expect(translated).toContain('<p class="small">Las leyes están en inglés</p>');
    expect(translated).toContain('<script type="application/json" id="chrome-strings">');
    const fallback = await renderTranslatedPage({ template: shell, record: record('about'), page, archiveSize: 1, alternates, chrome: chrome({}) });
    expect(fallback).toContain('<title>Titulo - Site</title>');
    expect(fallback).toContain('Laws are English');
    expect(fallback).not.toContain('chrome-strings');
  });

  it('adds the legal-text notice to the privacy policy and the terms only', async () => {
    const legal = await renderTranslatedPage({ template: shell, record: record('privacy'), page: { ...page, slug: 'privacy' }, archiveSize: 1, alternates, chrome: chrome({}) });
    expect(legal).toContain('English is legal');
    const other = await renderTranslatedPage({ template: shell, record: record('about'), page, archiveSize: 1, alternates, chrome: chrome({}) });
    expect(other).not.toContain('English is legal');
  });

  it('renders a hub that lists the built pages, marks the English link and carries no cluster', async () => {
    const records = resolveTranslations([translation(xx, english[0]!), translation(xx, english[1]!, 'pending')], { locales: [xx], english });
    const [hub] = planLocalePages(SITE, english.map((p) => p.slug), records).hubs;
    const html = await renderLocaleHub({ template: shell, hub: hub!, chrome: chrome({ 'hub.heading': 'Hub <b>' }) });
    expect(html).toContain('<h1>Hub &lt;b&gt;</h1>');
    expect(html).toContain('<title>Hub &lt;b&gt; - Site</title>');
    expect(html).toContain('<meta name="robots" content="index, follow">');
    expect(html).toContain(`<link rel="canonical" href="${SITE}/xx">`);
    expect(html).toContain('<html lang="xx-Latn"');
    expect(html).toContain('data-locale-page="xx"');
    expect(html).toContain('<h3 class="category-card-title">Titulo</h3>');
    expect(html).toContain('<section aria-labelledby="locale-hub-examples"><h2 id="locale-hub-examples" class="locale-hub-heading">Examples</h2>');
    expect(html).toContain('<section aria-labelledby="locale-hub-about"><h2 id="locale-hub-about" class="locale-hub-heading">About</h2><ul class="locale-hub-links"><li><a href="/xx/about">Titulo</a></li></ul>');
    expect(html).not.toContain('locale-hub-guides');
    expect(html).not.toContain('<li><a href="/xx/about" class="card');
    expect(html).toContain('<li><a href="/xx/examples/tech" class="card card--category category-card category-card--rich">');
    expect(html).toContain('<a href="/" hreflang="en" class="btn outline">Browse (English)</a>');
    // The intro is said once: the hub carries no second small notice
    expect(html).not.toContain('class="small"');
    expect(html).not.toContain('card--content');
    expect(html).not.toContain('hreflang="xx');
    await expect(renderLocaleHub({ template, hub: hub!, chrome: chrome({}) })).rejects.toThrow('no <main> to fill');
  });

  it('arranges the pages in the groups, whatever the order of the records, with the English link after the last group of articles', async () => {
    const records = resolveTranslations([translation(xx, english[0]!), translation(xx, english[1]!)], { locales: [xx], english });
    const [hub] = planLocalePages(SITE, english.map((p) => p.slug), records).hubs;
    const reversed = { ...hub!, records: [...hub!.records].reverse() };
    const html = await renderLocaleHub({ template: shell, hub: reversed, chrome: chrome({}) });
    const order = [...html.matchAll(/<li><a href="(\/xx\/[^"]+)"/g)].map((match) => match[1]);
    expect(order).toEqual(['/xx/examples/tech', '/xx/about']);
    expect(html.indexOf('locale-hub-examples')).toBeLessThan(html.indexOf('class="btn outline"'));
    expect(html.indexOf('class="btn outline"')).toBeLessThan(html.indexOf('locale-hub-about'));
  });

  it('lists every page of the groups once, in the order of HUB_GROUPS, and leaves out a group with no page', async () => {
    const records = resolveTranslations([translation(xx, english[0]!)], { locales: [xx], english });
    const [hub] = planLocalePages(SITE, ['about'], records).hubs;
    const slugs = HUB_GROUPS.flatMap((group) => group.slugs);
    const make = (list: string[]) => ({ ...hub!, records: [...list].reverse().map((slug) => ({ ...hub!.records[0]!, slug })) });
    const full = await renderLocaleHub({ template: shell, hub: make(slugs), chrome: chrome({}) });
    expect([...full.matchAll(/<li><a href="\/xx\/([^"]+)"/g)].map((match) => match[1])).toEqual(slugs);
    expect([...full.matchAll(/<h2 id="locale-hub-[a-z]+" class="locale-hub-heading">([^<]+)</g)].map((match) => match[1])).toEqual(['Guides', 'Examples', 'Collections', 'About']);
    expect([...full.matchAll(/<h2 id="locale-hub-([a-z]+)"/g)].map((match) => match[1])).toEqual(['guides', 'examples', 'collections', 'about']);
    expect([...full.matchAll(/<h3 /g)]).toHaveLength(slugs.length - HUB_GROUPS.find((group) => group.id === 'about')!.slugs.length);
    const partial = await renderLocaleHub({ template: shell, hub: make(['privacy', 'cranes-law']), chrome: chrome({}) });
    expect([...partial.matchAll(/<h2 id="locale-hub-([a-z]+)"/g)].map((match) => match[1])).toEqual(['guides', 'about']);
    expect(partial).toContain('class="btn outline"');
    const escaped = await renderLocaleHub({ template: shell, hub: { ...hub!, records: [{ ...hub!.records[0]!, slug: 'terms', data: { title: 'T <b>x</b>' } }] }, chrome: chrome({}) });
    expect(escaped).toContain('<li><a href="/xx/terms">T &lt;b&gt;x&lt;/b&gt;</a></li>');
    const onlySite = await renderLocaleHub({ template: shell, hub: make(['terms']), chrome: chrome({}) });
    expect(onlySite.indexOf('class="btn outline"')).toBeLessThan(onlySite.indexOf('locale-hub-about'));
  });

  it('refuses a translated page that no group lists, so it cannot be left off a hub silently', async () => {
    const records = resolveTranslations([translation(xx, english[0]!)], { locales: [xx], english });
    const [hub] = planLocalePages(SITE, ['about'], records).hubs;
    const stray = { ...hub!, records: [{ ...hub!.records[0]!, slug: 'brand-new-page' }] };
    await expect(renderLocaleHub({ template: shell, hub: stray, chrome: chrome({}) })).rejects.toThrow('no group for: brand-new-page');
  });

  it('shows the description of a page on its tile, escaped, and leaves the line out when a page has none', async () => {
    const records = resolveTranslations([translation(xx, english[0]!), translation(xx, english[1]!)], { locales: [xx], english });
    const [hub] = planLocalePages(SITE, english.map((p) => p.slug), records).hubs;
    const [about, tech] = [hub!.records.find((r) => r.slug === 'about')!, hub!.records.find((r) => r.slug === 'examples/tech')!];
    const records2: TranslationRecord[] = [{ ...about, data: { ...about.data, description: 'Not shown on a link' } }, { ...tech, data: { ...tech.data, description: 'Una <i>desc</i>' } }];
    const withoutDescription: TranslationRecord[] = [{ ...tech, data: { title: 'Titulo' } }];
    const withData = { ...hub!, records: records2 };
    const html = await renderLocaleHub({ template: shell, hub: withData, chrome: chrome({}) });
    expect(html).toContain('<p class="category-card-description">Una &lt;i&gt;desc&lt;/i&gt;</p>');
    expect(html.match(/category-card-description/g)).toHaveLength(1);
    expect(html).not.toContain('Not shown on a link');
    expect(await renderLocaleHub({ template: shell, hub: { ...hub!, records: withoutDescription }, chrome: chrome({}) })).not.toContain('category-card-description');
  });

  it('escapes every interface string of a hub and a translated page, and the inlined strings can not close their script', async () => {
    const payload = '</script><b>"\'&';
    const keys = ['seo.page_title', 'notice.laws_in_english', 'notice.legal_english', 'hub.heading', 'hub.description', 'hub.intro', 'hub.group_guides', 'hub.group_collections', 'nav.examples', 'footer.about', 'hub.browse_english'];
    const strings = Object.fromEntries(keys.map((key) => [key, key === 'seo.page_title' ? `${payload} {title}` : payload]));
    const records = resolveTranslations([translation(xx, english[0]!)], { locales: [xx], english });
    const [hub] = planLocalePages(SITE, english.map((p) => p.slug), records).hubs;
    const privacy = record('privacy');
    const pages = [
      await renderLocaleHub({ template: shell, hub: hub!, chrome: chrome(strings) }),
      await renderTranslatedPage({ template: shell, record: privacy, page: { ...page, slug: 'privacy' }, archiveSize: 1, alternates, chrome: chrome(strings) })
    ];
    for (const html of pages) {
      expect(html).not.toContain('<b>');
      expect(html).not.toContain(payload);
      const inlined = /<script type="application\/json" id="chrome-strings">([^]*?)<\/script>/.exec(html)![1]!;
      expect(JSON.parse(inlined)).toEqual(strings);
      expect(html.match(/<\/script>/g)!.length).toBe((html.match(/<script\b/g) ?? []).length);
    }
  });

  it('keeps a hub noindex until one of its pages is indexable', async () => {
    const records = resolveTranslations([translation(xx, english[0]!, 'pending')], { locales: [xx], english });
    const [hub] = planLocalePages(SITE, ['about'], records).hubs;
    expect(await renderLocaleHub({ template: shell, hub: hub!, chrome: chrome({}) })).toContain('<meta name="robots" content="noindex">');
  });

  it('reads the strings a locale may use: current keys only, English where the file is missing or broken', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'chrome-'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const english = { a: 'One', b: 'Two' };
      await fs.writeFile(path.join(root, 'chrome.en.json'), JSON.stringify(english));
      for (const code of ['xx', 'yy']) await fs.mkdir(path.join(root, code));
      await fs.writeFile(path.join(root, 'xx/chrome.json'), JSON.stringify({ a: 'Uno', b: 'Dos' }));
      await fs.writeFile(path.join(root, 'xx/chrome.sources.json'), JSON.stringify({ ...chromeSourceHashes(english), b: 'old' }));
      await fs.writeFile(path.join(root, 'yy/chrome.json'), '{');
      const read = readLocaleChrome(root, [xx, yy, { ...xx, code: 'zz' }], {});
      expect(read.byLocale.get('xx')!.strings).toEqual({ a: 'Uno' });
      expect(read.byLocale.get('xx')!.t('b')).toBe('Two');
      expect(read.byLocale.get('yy')!.strings).toEqual({});
      expect(read.byLocale.get('zz')!.t('a')).toBe('One');
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('yy/chrome.json'));
      expect(warn).toHaveBeenCalledWith('Warning: xx/chrome.json: 0 missing, 1 stale, 0 extra string(s); those keys use English');
      // A live locale with a broken file fails the build instead of shipping English
      expect(() => readLocaleChrome(root, [{ ...yy, status: 'live' }], {})).toThrow('yy/chrome.json');
      expect(readLocaleChrome(root, [xx], { 'xx/chrome.json': '2026-12-01' }).byLocale.get('xx')!.strings).toEqual({ a: 'Uno', b: 'Dos' });
      await fs.rm(path.join(root, 'chrome.en.json'));
      expect(() => readLocaleChrome(root, [xx], {})).toThrow('chrome.en.json is missing');
    } finally {
      warn.mockRestore();
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});

describe('the groups of a language hub', () => {
  it('lists every content page exactly once and no page that does not exist', () => {
    const listed = HUB_GROUPS.flatMap((group) => group.slugs);
    expect([...listed].sort()).toEqual(CONTENT_PAGES.map((page) => page.slug).sort());
    expect(new Set(listed).size).toBe(listed.length);
  });
});
