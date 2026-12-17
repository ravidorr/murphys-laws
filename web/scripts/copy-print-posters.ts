import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import catalog from '../src/data/poster-catalog.json';
import { OUTLINED_DIRECTORY_NAME } from './outline-poster-svgs.ts';

const here = path.dirname(fileURLToPath(import.meta.url));

/**
 * Copies the print PNGs of the posters (about 110 MB, so they stay out of `public/`) and their outlined SVGs into
 * `dist/posters/print/`, and fails unless every poster in the catalog has both files and every preview is in `dist`: a page
 * that links to a missing file must not ship. Returns the names of the files copied.
 */
export function copyPrintPosters(
  sourceDirectory: string = path.resolve(here, '..', '..', 'posters-output'),
  distDirectory: string = path.resolve(here, '..', 'dist'),
  slugs: readonly string[] = catalog.map((poster) => poster.slug)
): string[] {
  const listFiles = (folder: string, extension: string): string[] => {
    const directory = path.join(sourceDirectory, folder);
    return fs.existsSync(directory) ? fs.readdirSync(directory).filter((file) => file.endsWith(extension)) : [];
  };
  const pngs = listFiles('png', '.png');
  const svgs = listFiles(OUTLINED_DIRECTORY_NAME, '.svg');
  const missing = slugs.filter((slug) => !pngs.includes(`${slug}.png`));
  const missingSvgs = slugs.filter((slug) => !svgs.includes(`${slug}.svg`));
  const missingPreviews = slugs.filter((slug) => !fs.existsSync(path.join(distDirectory, 'posters', 'preview', `${slug}.webp`)));
  if (missing.length > 0 || missingSvgs.length > 0 || missingPreviews.length > 0) {
    throw new Error(`Poster files are missing. Print PNGs in ${path.join(sourceDirectory, 'png')}: ${missing.join(', ') || 'none missing'}. Outlined SVGs in ${path.join(sourceDirectory, OUTLINED_DIRECTORY_NAME)}: ${missingSvgs.join(', ') || 'none missing'}. Previews in dist/posters/preview: ${missingPreviews.join(', ') || 'none missing'}. Run npm run posters in web/.`);
  }
  const target = path.join(distDirectory, 'posters', 'print');
  fs.mkdirSync(target, { recursive: true });
  for (const file of pngs) fs.copyFileSync(path.join(sourceDirectory, 'png', file), path.join(target, file));
  for (const file of svgs) fs.copyFileSync(path.join(sourceDirectory, OUTLINED_DIRECTORY_NAME, file), path.join(target, file));
  return [...pngs, ...svgs];
}

/* v8 ignore next 3 */
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  console.log(`Copied ${copyPrintPosters().length} print posters to dist/posters/print/`);
}
