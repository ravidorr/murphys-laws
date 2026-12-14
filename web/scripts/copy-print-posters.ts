import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import catalog from '../src/data/poster-catalog.json';

const here = path.dirname(fileURLToPath(import.meta.url));

/**
 * Copies the print-size PNGs of the posters into `dist/posters/print/` (they are about 110 MB, so they stay out of
 * `public/`) and fails unless every poster in the catalog has its file and every preview is in `dist`: a page that
 * links to a missing file must not ship.
 */
export function copyPrintPosters(
  sourceDirectory: string = path.resolve(here, '..', '..', 'posters-output', 'png'),
  distDirectory: string = path.resolve(here, '..', 'dist'),
  slugs: readonly string[] = catalog.map((poster) => poster.slug)
): string[] {
  const files = fs.existsSync(sourceDirectory) ? fs.readdirSync(sourceDirectory).filter((file) => file.endsWith('.png')) : [];
  const missing = slugs.filter((slug) => !files.includes(`${slug}.png`));
  const missingPreviews = slugs.filter((slug) => !fs.existsSync(path.join(distDirectory, 'posters', 'preview', `${slug}.webp`)));
  if (missing.length > 0 || missingPreviews.length > 0) {
    throw new Error(`Poster files are missing. Print PNGs in ${sourceDirectory}: ${missing.join(', ') || 'none missing'}. Previews in dist/posters/preview: ${missingPreviews.join(', ') || 'none missing'}. Run npm run posters in web/.`);
  }
  const target = path.join(distDirectory, 'posters', 'print');
  fs.mkdirSync(target, { recursive: true });
  for (const file of files) fs.copyFileSync(path.join(sourceDirectory, file), path.join(target, file));
  return files;
}

/* v8 ignore next 3 */
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  console.log(`Copied ${copyPrintPosters().length} print posters to dist/posters/print/`);
}
