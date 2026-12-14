import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { OWN_POSTERS, POSTER_VARIANTS, posterPath, renderPosterSvg } from '../src/utils/posters.ts';

/** Writes one SVG per poster and variant in `OWN_POSTERS` into `web/public/posters/`: run it after changing a poster. */
export function generatePosters(outputDirectory: string): string[] {
  fs.mkdirSync(outputDirectory, { recursive: true });
  return OWN_POSTERS.flatMap((poster) => POSTER_VARIANTS.map((variant) => {
    const file = path.join(outputDirectory, path.basename(posterPath(poster, variant)));
    fs.writeFileSync(file, renderPosterSvg(poster, variant));
    return file;
  }));
}

/* v8 ignore next 3 */
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  generatePosters(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'posters')).forEach((file) => console.log(`Wrote ${file}`));
}
