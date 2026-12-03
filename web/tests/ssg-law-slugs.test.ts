import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildLawSlugIndex, buildSitemapXml, buildStaticLawDetailContent, findIdLawReferences, generateLawPage, rewriteLawLinks } from '../scripts/ssg.ts';

const template = `<!doctype html><html><head>
<title>Home</title>
<meta name="description" content="Home description">
<link rel="canonical" href="https://murphys-laws.com/">
<meta property="og:type" content="website">
<meta property="og:url" content="https://murphys-laws.com/">
<meta property="og:title" content="Home">
<meta property="og:description" content="Home description">
<meta property="og:image" content="https://murphys-laws.com/social/home.png">
<meta property="twitter:url" content="https://murphys-laws.com/">
<meta property="twitter:title" content="Home">
<meta property="twitter:description" content="Home description">
<meta property="twitter:image" content="https://murphys-laws.com/social/home.png">
</head><body><main class="flex-1 container page"><p>Loading</p></main></body></html>`;

const law = { id: 2375, slug: 'greys-law', title: "Grey's Law", text: 'Any sufficiently advanced incompetence is indistinguishable from malice.' };

describe('law pages at their slug', () => {
  it('canonicalises the page, its social URLs and its structured data to /law/<slug>', () => {
    const html = generateLawPage(law, template);
    expect(html).toContain('<link rel="canonical" href="https://murphys-laws.com/law/greys-law">');
    expect(html).toContain('<meta property="og:url" content="https://murphys-laws.com/law/greys-law">');
    expect(html).toMatch(/"url":\s*"https:\/\/murphys-laws\.com\/law\/greys-law"/);
    expect(html).not.toContain('murphys-laws.com/law/2375');
    // The image and the oEmbed discovery link are keyed by the id, which keeps answering
    expect(html).toContain('/api/v1/og/law/2375.png');
  });

  it('keeps the id address for a law that has no slug', () => {
    expect(generateLawPage({ ...law, slug: null }, template)).toContain('<link rel="canonical" href="https://murphys-laws.com/law/2375">');
  });

  it('links a corollary page to its parent by the parent\'s slug', () => {
    const html = buildStaticLawDetailContent(law, [], { corollaries: [], parent: { id: 10, slug: 'the-parent', title: 'The Parent', text: 'Parent text.' } } as never);
    expect(html).toContain('<a class="breadcrumb-link" href="/law/the-parent">The Parent</a></li>');
    expect(html).toContain('<a class="parent-banner" href="/law/the-parent"');
  });

  it('lists a law in the sitemap at its slug, and one without a slug at its id', () => {
    const xml = buildSitemapXml({
      baseUrl: 'https://murphys-laws.com',
      laws: [law, { id: 7, slug: null, text: 'Seven.' }],
      categories: [],
      contentPages: [],
      contentMetadata: {},
      staticRoutePaths: []
    });
    expect(xml).toContain('<loc>https://murphys-laws.com/law/greys-law</loc>');
    expect(xml).toContain('<loc>https://murphys-laws.com/law/7</loc>');
    expect(xml).not.toContain('/law/2375');
  });
});

describe('buildLawSlugIndex', () => {
  it('maps each law that has a slug and skips the ones that have none', () => {
    expect([...buildLawSlugIndex([law, { id: 7, slug: null }, { id: 8 }, { id: 9, slug: '  ' }])]).toEqual([[2375, 'greys-law']]);
  });

  it('stops on a slug that is not URL-safe, because it becomes a directory name', () => {
    expect(() => buildLawSlugIndex([{ id: 1, slug: '../etc' }])).toThrow('not a valid URL slug');
    expect(() => buildLawSlugIndex([{ id: 1, slug: 'Upper' }])).toThrow('not a valid URL slug');
  });

  it('stops on a slug two laws share', () => {
    expect(() => buildLawSlugIndex([{ id: 1, slug: 'same' }, { id: 2, slug: 'same' }])).toThrow('Laws 1 and 2 share the slug "same"');
  });
});

describe('rewriteLawLinks', () => {
  const slugs = new Map([[2406, 'cranes-law']]);

  it('points a relative and an absolute link at the slug, and leaves everything else as written', () => {
    const html = '<a href="/law/2406">a</a><a href="https://murphys-laws.com/law/2406">b</a><a href="/law/999">c</a><a href="/law/2406/x">d</a><a href="/embed/law/2406">e</a><a href="https://other.example/law/2406">f</a>';
    expect(rewriteLawLinks(html, slugs)).toBe('<a href="/law/cranes-law">a</a><a href="https://murphys-laws.com/law/cranes-law">b</a><a href="/law/999">c</a><a href="/law/2406/x">d</a><a href="/embed/law/2406">e</a><a href="https://other.example/law/2406">f</a>');
  });
});

describe('rewriteLawLinks and findIdLawReferences agree on the forms a link takes', () => {
  const slugs = new Map([[2406, 'cranes-law']]);
  let dir = '';

  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
    dir = '';
  });

  it.each([
    ['a trailing slash', '<a href="/law/2406/">x</a>', '<a href="/law/cranes-law">x</a>'],
    ['a query string', '<a href="/law/2406?a=1">x</a>', '<a href="/law/cranes-law?a=1">x</a>'],
    ['a fragment', '<a href="/law/2406#notes">x</a>', '<a href="/law/cranes-law#notes">x</a>'],
    ['a sub-path, which is not a law page', '<a href="/law/2406/x">x</a>', '<a href="/law/2406/x">x</a>']
  ])('%s', async (_name, html, rewritten) => {
    expect(rewriteLawLinks(html, slugs)).toBe(rewritten);
    dir = await mkdtemp(join(tmpdir(), 'ssg-law-forms-'));
    await writeFile(join(dir, 'index.html'), rewriteLawLinks(html, slugs));
    expect(await findIdLawReferences(dir, slugs)).toEqual([]);
  });

  it('sees an id in pretty-printed structured data, the way the build writes it', async () => {
    dir = await mkdtemp(join(tmpdir(), 'ssg-law-forms-'));
    await writeFile(join(dir, 'index.html'), '<script type="application/ld+json">{\n  "url": "https://murphys-laws.com/law/2406",\n  "@id": "https://murphys-laws.com/law/2406"\n}</script>');
    expect(await findIdLawReferences(dir, slugs)).toHaveLength(2);
  });
});

describe('findIdLawReferences', () => {
  let dir = '';

  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
    dir = '';
  });

  async function write(name: string, text: string) {
    await mkdir(join(dir, ...name.split('/').slice(0, -1)), { recursive: true });
    await writeFile(join(dir, name), text);
  }

  it('finds a link, a canonical, a structured-data url and a sitemap entry that name a law with a slug by its id', async () => {
    dir = await mkdtemp(join(tmpdir(), 'ssg-law-ids-'));
    await write('about/index.html', '<a href="/law/2375">x</a>');
    await write('law/x/index.html', '<link rel="canonical" href="https://murphys-laws.com/law/2375"><meta property="og:url" content="https://murphys-laws.com/law/2375?a=1">');
    await write('law/y/index.html', '<script>{"url":"https://murphys-laws.com/law/2375","@id":"https://murphys-laws.com/law/2375"}</script>');
    await write('sitemap.xml', '<loc>https://murphys-laws.com/law/2375</loc>');
    const failures = await findIdLawReferences(dir, new Map([[2375, 'greys-law']]));
    expect(failures).toHaveLength(6);
    expect(failures[0]).toContain('/law/2375, whose address is /law/greys-law');
  });

  it('passes slug addresses, the id of a law with no slug, and the keys that stay on ids', async () => {
    dir = await mkdtemp(join(tmpdir(), 'ssg-law-ids-'));
    await write('index.html', [
      '<a href="/law/greys-law">x</a>', '<a href="/law/7">no slug</a>',
      '<iframe src="https://murphys-laws.com/embed/law/2375"></iframe>',
      '<meta property="og:image" content="https://murphys-laws.com/api/v1/og/law/2375.png">',
      '<link rel="alternate" href="https://murphys-laws.com/api/v1/oembed?url=https%3A%2F%2Fmurphys-laws.com%2Flaw%2F2375">'
    ].join(''));
    await write('notes.txt', 'href="/law/2375"');
    expect(await findIdLawReferences(dir, new Map([[2375, 'greys-law']]))).toEqual([]);
  });
});
