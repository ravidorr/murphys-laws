import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { serializeFrontMatter, type TranslationFrontMatter } from '../../shared/i18n/front-matter.ts';
import type { Locale } from '../../shared/i18n/locales.ts';
import { hashSourceText } from '../../shared/i18n/source-hash.ts';
import { checkTranslations, resolveTranslations, type EnglishPage, type TranslationFile, type TranslationRecord } from '../../shared/i18n/translations.ts';
import { applyHreflang, applyLocaleHead, checkLocaleOutput, planLocalePages } from '../scripts/locale-pages.ts';
import { applyPageMetadata, buildSitemapXml, renderTranslatedPage } from '../scripts/ssg.ts';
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
    translated_by: 'Agency', reviewed_by: reviewedBy, reviewed_on: reviewedBy === 'pending' ? '' : '2026-12-01', title: 'Titulo', description: 'Desc'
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
    expect(plan.translationEntries).toEqual([{ locale: xx, slug: 'about', lastmod: '2026-12-01', alternates: plan.alternatesBySlug.get('about') }]);
    expect(plan.pages.map((p) => `${p.path}:${p.indexable}`)).toEqual([
      '/about:true', '/xx/about:true', '/yy/about:false', '/examples/tech:true', '/xx/examples/tech:false'
    ]);
    expect(plan.pages.find((p) => p.path === '/yy/about')!.alternates).toEqual([]);
  });

  it('gives an indexable translation without review date no lastmod', () => {
    const file = translation(xx, english[0]!);
    const records = resolveTranslations([{ ...file, raw: file.raw.replace('reviewed_on: 2026-12-01', 'reviewed_on:') }], { locales: [xx], english });
    expect(planLocalePages(SITE, ['about'], records).translationEntries[0]!.lastmod).toBeUndefined();
  });
});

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
    const sitemap = buildSitemapXml({
      baseUrl: SITE, laws: [], categories: [], contentMetadata: {}, staticRoutePaths: [],
      contentPages: english.map((p) => ({ slug: p.slug, file: p.file, title: p.slug, description: p.slug })),
      alternatesBySlug: plan.alternatesBySlug, translationEntries: plan.translationEntries
    });
    return {
      failures: await checkLocaleOutput({ distDir: dist, siteUrl: SITE, pages: plan.pages, sitemapXml: sitemap, locales }),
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
  const shell = template.replace('<main></main>', '<main id="main-content" class="flex-1 container page"></main>');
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

  it('replaces every spelling of the archive size placeholder and fails when the shell has no main', async () => {
    const twice = { ...record('Reviewer'), body: '{{ARCHIVE_SIZE}} y {{ ARCHIVE_SIZE }}' };
    const html = await renderTranslatedPage({ template: shell, record: twice, page, archiveSize: 5, alternates });
    expect(html).not.toContain('ARCHIVE_SIZE');
    await expect(renderTranslatedPage({ template, record: record('Reviewer'), page, archiveSize: 5, alternates })).rejects.toThrow('no <main> to fill');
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
