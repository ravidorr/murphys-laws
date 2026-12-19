import fs from 'node:fs/promises';
import path from 'node:path';
import type { LawService } from './laws.service.ts';
import type { CategoryService } from './categories.service.ts';
import { buildLawSeo } from '../../../shared/modules/law-seo.ts';
import { oembedDiscoveryLink } from '../../../shared/modules/law-embed.ts';
import { lawRefValue, parseLawRef } from '../utils/law-slug.ts';
import { lawPath } from '../../../shared/modules/law-path.ts';
import { lawBreadcrumbTrail, renderLawBreadcrumb, renderLawCard, type LawTrailLaw } from '../../../shared/modules/law-card-markup.ts';
import { escapeHtml } from '../../../shared/modules/html-escape.ts';

const SITE_URL = 'https://murphys-laws.com';

function getDistPath(): string {
  if (process.env.WEB_DIST_PATH) {
    return path.resolve(process.env.WEB_DIST_PATH);
  }
  const cwd = process.cwd();
  if (cwd.endsWith('backend') || cwd.endsWith(path.sep + 'backend')) {
    return path.resolve(cwd, '..', 'web', 'dist');
  }
  return path.resolve(cwd, 'web', 'dist');
}

export interface HtmlInjectionServiceOptions {
  lawService: LawService;
  categoryService: CategoryService;
}

export class HtmlInjectionService {
  private lawService: LawService;
  private categoryService: CategoryService;
  private templateCache: string | null = null;

  constructor(options: HtmlInjectionServiceOptions) {
    this.lawService = options.lawService;
    this.categoryService = options.categoryService;
  }

  private async readTemplate(): Promise<string> {
    if (this.templateCache) return this.templateCache;
    const distPath = getDistPath();
    const indexPath = path.join(distPath, 'index.html');
    try {
      const html = await fs.readFile(indexPath, 'utf-8');
      this.templateCache = html;
      return html;
    } catch {
      throw new Error(`Could not read index.html from ${indexPath}`);
    }
  }

  /**
   * The law page for `/law/<id-or-slug>`, or what to do instead. A law that has its permanent slug lives at
   * `/law/<slug>` only: the id form, a differently cased slug and a trailing slash answer with the slug address
   * (the caller sends a 301, for ever), so one law is one URL. A law without a slug yet (one set to published directly in SQL
   * that the next migrate has not reached) is served at its id. null: no such published law.
   */
  async getLawPage(rawRef: string, trailingSlash = false): Promise<{ html: string } | { redirectTo: string } | null> {
    const ref = parseLawRef(rawRef);
    if (!ref) return null;
    const law = await this.lawService.getLaw(lawRefValue(ref));
    if (!law) return null;
    const path = lawPath(law);
    if (`/law/${rawRef}` !== path || trailingSlash) return { redirectTo: path };
    return { html: await this.renderLaw(law) };
  }

  private async renderLaw(law: NonNullable<Awaited<ReturnType<LawService['getLaw']>>>): Promise<string> {
    const template = await this.readTemplate();
    // Same title, description and headline as the static site build, so a law published after the
    // last build is not served with the generic "Murphy's Law" title
    const seo = buildLawSeo({
      id: law.id,
      title: law.title,
      text: law.text,
      category_name: typeof law.category_name === 'string' ? law.category_name : null
    });
    const description = seo.description;
    // The page's own address: /law/<slug>, or /law/<id> for a law that has no slug yet. No trailing slash: nginx redirects a slug path that has one, and getLawPage a law id that has one
    const lawUrl = `${SITE_URL}${lawPath(law)}`;
    const ogImageUrl = `${SITE_URL}/api/v1/og/law/${law.id}.png`;

    let html = template;
    const pageTitle = escapeHtml(seo.title);
    html = html.replace(/<title>.*?<\/title>/, `<title>${pageTitle}</title>`);
    html = html.replace(
      /<meta name="description" content=".*?">/,
      `<meta name="description" content="${escapeHtml(description)}">`
    );
    html = html.replace(
      /<link rel="canonical" href=".*?">/,
      `<link rel="canonical" href="${lawUrl}">`
    );
    html = html.replace(
      /<meta property="og:url" content=".*?">/,
      `<meta property="og:url" content="${lawUrl}">`
    );
    html = html.replace(
      /<meta property="og:title" content=".*?">/,
      `<meta property="og:title" content="${pageTitle}">`
    );
    html = html.replace(
      /<meta property="og:description"[\s\S]*?content="[\s\S]*?">/,
      `<meta property="og:description" content="${escapeHtml(description)}">`
    );
    html = html.replace(
      /<meta property="og:image" content=".*?">/,
      `<meta property="og:image" content="${ogImageUrl}">`
    );
    html = html.replace(
      /<meta property="twitter:url" content=".*?">/,
      `<meta property="twitter:url" content="${lawUrl}">`
    );
    html = html.replace(
      /<meta property="twitter:title" content=".*?">/,
      `<meta property="twitter:title" content="${pageTitle}">`
    );
    html = html.replace(
      /<meta property="twitter:description"[\s\S]*?content="[\s\S]*?">/,
      `<meta property="twitter:description" content="${escapeHtml(description)}">`
    );
    html = html.replace(
      /<meta property="twitter:image" content=".*?">/,
      `<meta property="twitter:image" content="${ogImageUrl}">`
    );

    const attributionName =
      law.attributions && Array.isArray(law.attributions) && law.attributions.length > 0
        ? (law.attributions[0] as { name?: string })?.name ?? null
        : null;

    // The same breadcrumb and card the static build writes (shared/modules/law-card-markup.ts), so a law added after
    // the last build has the same, early largest contentful paint as a prerendered one
    const parent = (law.corollary_of ?? null) as LawTrailLaw | null;
    const trail = lawBreadcrumbTrail(
      law,
      {
        slug: typeof law.category_slug === 'string' ? law.category_slug : null,
        name: typeof law.category_name === 'string' ? law.category_name : null,
      },
      parent
    );
    const staticContent = `
    <div class="container page law-detail pt-0">
      ${renderLawBreadcrumb(trail)}
      ${renderLawCard({
        id: law.id,
        title: law.title,
        text: law.text as string | null,
        attributionName,
        upvotes: Number(law.upvotes),
        downvotes: Number(law.downvotes),
      })}
    </div>
`;

    // A replacer function, so a `$&` or `$'` in a law's text is written as it is, not expanded.
    // `flex-1` only, as the static build and the app write it: the law's own wrapper above is the container, and a
    // second `container page` here shrink-wraps the page to its content in the flex column, so the card ran wider than
    // a phone's screen and was clipped.
    const lawMain = `<main id="main-content" class="flex-1" aria-label="Main content">${staticContent}</main>`;
    html = html.replace(/<main[^>]*>[\s\S]*?<\/main>/, () => lawMain);

    // Escape every < so law text can never close or open a tag inside the <script> block (stored XSS guard)
    const jsonLd = JSON.stringify({
      '@context': 'https://schema.org',
      '@type': ['Article', 'Quotation'],
      'headline': seo.headline,
      'text': law.text,
      'description': description,
      'url': lawUrl,
      'mainEntityOfPage': { '@type': 'WebPage', '@id': lawUrl },
      'image': ogImageUrl,
      'publisher': { '@type': 'Organization', 'name': "Murphy's Law Archive", 'url': SITE_URL },
      ...(law.created_at ? { 'datePublished': law.created_at } : {}),
      ...(attributionName ? { 'author': { '@type': 'Person', 'name': attributionName } } : {}),
      'speakable': {
        '@type': 'SpeakableSpecification',
        'cssSelector': ['.law-text', '.card-title', '.attribution'],
      },
    }).replaceAll('<', '\\u003c');
    html = html.replace('</head>', `<script type="application/ld+json">${jsonLd}</script>\n${oembedDiscoveryLink(law)}\n</head>`);

    return html;
  }

  async getCategoryHtml(slug: string): Promise<string | null> {
    const category = await this.categoryService.getCategoryBySlug(slug);
    if (!category) return null;

    const template = await this.readTemplate();
    const title = category.title ?? category.slug.replace(/-/g, ' ');
    const description =
      (category.description ?? '').toString().substring(0, 160) ||
      `Browse ${escapeHtml(title)} at Murphy's Law Archive.`;
    const categoryUrl = `${SITE_URL}/category/${category.slug}`;
    const lawCount = Number(category.law_count ?? 0);

    let html = template;
    const pageTitle = `${escapeHtml(title)} - Murphy's Law Archive`;
    html = html.replace(/<title>.*?<\/title>/, `<title>${pageTitle}</title>`);
    html = html.replace(
      /<meta name="description" content=".*?">/,
      `<meta name="description" content="${escapeHtml(description)}">`
    );
    html = html.replace(
      /<link rel="canonical" href=".*?">/,
      `<link rel="canonical" href="${categoryUrl}">`
    );

    const titleWords = title.split(' ');
    const accentTitle =
      titleWords.length > 1
        ? `<span class="accent-text">${escapeHtml(titleWords[0])}</span> ${escapeHtml(titleWords.slice(1).join(' '))}`
        : `<span class="accent-text">${escapeHtml(title)}</span>`;

    const descriptionText =
      lawCount > 0
        ? `This category contains ${lawCount} law${lawCount === 1 ? '' : 's'}. Browse the collection below.`
        : `Explore ${escapeHtml(title)}.`;

    const staticContent = `
      <div class="container page pt-0">
        <h1 class="text-center text-3xl md:text-5xl font-extrabold tracking-tight mb-4 text-primary">
          ${accentTitle}
        </h1>
        <p class="lead text-center mb-8 text-muted-fg max-w-2xl mx-auto">${descriptionText}</p>
        <p class="loading-message text-center">Loading laws...</p>
      </div>
`;

    html = html.replace(
      /<main[^>]*>[\s\S]*?<\/main>/,
      `<main id="main-content" class="flex-1 container page" aria-label="Main content">${staticContent}</main>`
    );

    return html;
  }
}
