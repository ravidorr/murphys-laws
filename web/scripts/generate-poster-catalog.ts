import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { OUTLINED_DIRECTORY_NAME, writeOutlinedSvgs } from './outline-poster-svgs.ts';

export interface CatalogPoster {
  /** The print file name without extension, e.g. `bus-laws-print`: `/posters/print/<slug>.png`. */
  slug: string;
  kind: 'single' | 'collection';
  /** The archive category, e.g. `murphys-bus-laws`: `/category/<category>`. */
  category: string;
  /** The category name in title case, e.g. `Bus`. */
  name: string;
  /** The law on a single-law poster. */
  law?: string;
  /** The eight laws on a collection poster. */
  laws?: string[];
  /** The size of the print PNG in bytes. */
  bytes: number;
  /** The size of the outlined SVG in bytes: `/posters/print/<slug>.svg`. */
  svgBytes: number;
}

export const PREVIEW_WIDTH = 600;

const here = path.dirname(fileURLToPath(import.meta.url));
export const SOURCE_DIRECTORY = path.resolve(here, '..', '..', 'posters-output');
export const CATALOG_FILE = path.resolve(here, '..', 'src', 'data', 'poster-catalog.json');
export const PREVIEW_DIRECTORY = path.resolve(here, '..', 'public', 'posters', 'preview');

// The category files keep their old names; the site's category pages use these slugs (see tests/category-slug-docs.test.ts)
const CATEGORY_SLUGS: Record<string, string> = {
  'cars-4x4-laws': 'murphys-4x4-car-laws',
  'cars-open-road-laws': 'murphys-law-of-the-open-road',
  'computers-laws': 'murphys-computer-laws',
  'cowboy-action-shooting-laws': 'murphys-cowboy-action-shooting-cas-laws',
  'helicopters-war-laws': 'murphys-helicopters-warfare-laws'
};

const SMALL_WORDS = new Set(['by', 'of', 'the', 'and', 'on', 'in']);

function decodeXml(text: string): string {
  return text.replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

function nameFromSlug(base: string): string {
  return base.replace(/-laws$/, '').split('-').map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
}

/** `MURPHY'S 4X4 CAR LAWS poster (print)` becomes `4x4 Car`; `MURPHY'S LAWS ...` becomes `Original`. */
export function nameFromTitle(title: string, fallback = 'Original'): string {
  const core = decodeXml(title).replace(/^MURPHY'S\s+/, '').replace(/\s+(collection\s+)?poster \(print\)$/, '').replace(/\s*LAWS$/, '');
  if (core === '') return fallback;
  return core
    .toLowerCase()
    .split(' ')
    .map((word, index) => (index > 0 && SMALL_WORDS.has(word) ? word : word.charAt(0).toUpperCase() + word.slice(1)))
    .join(' ');
}

/** The law text of a single-law poster: the text of the `law` element, line by line. */
export function lawFromSvg(svg: string, file = 'the SVG'): string {
  const element = /<text id="law"[^>]*>(.*?)<\/text>/s.exec(svg);
  if (!element) throw new Error(`no law element in ${file}`);
  const lines = [...(element[1] as string).matchAll(/<tspan[^>]*>(.*?)<\/tspan>/gs)].map((match) => decodeXml(match[1] as string));
  return lines.join(' ');
}

export function buildCatalog(sourceDirectory: string = SOURCE_DIRECTORY): CatalogPoster[] {
  const collections = JSON.parse(fs.readFileSync(path.join(sourceDirectory, 'collection-laws-used.json'), 'utf-8')) as Record<string, string[]>;
  const posters: CatalogPoster[] = [];
  for (const file of fs.readdirSync(path.join(sourceDirectory, 'svg')).filter((name) => name.endsWith('-print.svg')).sort()) {
    const slug = file.replace(/\.svg$/, '');
    const isCollection = slug.endsWith('-collection-print');
    const base = slug.replace(/-(collection-)?print$/, '');
    const svg = fs.readFileSync(path.join(sourceDirectory, 'svg', file), 'utf-8');
    const title = /<title>(.*?)<\/title>/.exec(svg)?.[1] ?? '';
    const poster: CatalogPoster = { slug, kind: isCollection ? 'collection' : 'single', category: CATEGORY_SLUGS[base] ?? `murphys-${base}`, name: nameFromTitle(title, base === 'laws' ? 'Original' : nameFromSlug(base)), bytes: fs.statSync(path.join(sourceDirectory, 'png', `${slug}.png`)).size, svgBytes: fs.statSync(path.join(sourceDirectory, OUTLINED_DIRECTORY_NAME, file)).size };
    if (isCollection) {
      const laws = collections[base];
      if (!laws) throw new Error(`no laws listed for ${slug}`);
      if (laws.length !== 8) throw new Error(`${slug} lists ${laws.length} laws, not 8`);
      poster.laws = laws;
    } else {
      poster.law = lawFromSvg(svg, file);
    }
    posters.push(poster);
  }
  // The original laws come first, then the categories A to Z; a single-law poster before its collection
  const rank = (poster: CatalogPoster): number => (poster.name === 'Original' ? 0 : 1);
  return posters.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, 'en') || b.kind.localeCompare(a.kind));
}

/** Writes a 600 px wide preview of each poster, checks the print file is 2:3, and removes previews of posters no longer listed. */
export async function writePreviews(posters: readonly CatalogPoster[], sourceDirectory: string = SOURCE_DIRECTORY, outputDirectory: string = PREVIEW_DIRECTORY): Promise<void> {
  // Loaded here so the pure helpers above work (and their tests run) where the native sharp binary is missing
  const { default: sharp } = await import('sharp');
  fs.mkdirSync(outputDirectory, { recursive: true });
  for (const poster of posters) {
    const image = sharp(path.join(sourceDirectory, 'png', `${poster.slug}.png`));
    const { width = 0, height = 0 } = await image.metadata();
    if (width * 3 !== height * 2) throw new Error(`${poster.slug}.png is ${width} x ${height} px, not 2:3`);
    await image.resize({ width: PREVIEW_WIDTH }).webp({ quality: 80 }).toFile(path.join(outputDirectory, `${poster.slug}.webp`));
  }
  const wanted = new Set(posters.map((poster) => `${poster.slug}.webp`));
  for (const file of fs.readdirSync(outputDirectory)) if (!wanted.has(file)) fs.rmSync(path.join(outputDirectory, file));
}

/* v8 ignore next 9 */
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  // The outlined SVGs first: the catalog lists their sizes
  await writeOutlinedSvgs();
  const posters = buildCatalog();
  // The previews first: a failure while making them must not leave a catalog that lists posters without one
  await writePreviews(posters);
  fs.writeFileSync(CATALOG_FILE, `${JSON.stringify(posters, null, 2)}\n`);
  console.log(`Wrote ${posters.length} posters to ${CATALOG_FILE} and their previews to ${PREVIEW_DIRECTORY}`);
}
