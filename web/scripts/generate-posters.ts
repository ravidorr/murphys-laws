import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { OWN_POSTERS, renderPosterSvg } from '../src/utils/posters.ts';

/** Writes one SVG per poster in `OWN_POSTERS` into `web/public/posters/`: run it after changing a poster. */
export function generatePosters(outputDirectory: string): string[] {
  fs.mkdirSync(outputDirectory, { recursive: true });
  return OWN_POSTERS.map((poster) => {
    const file = path.join(outputDirectory, `${poster.slug}.svg`);
    fs.writeFileSync(file, renderPosterSvg(poster));
    return file;
  });
}

/* v8 ignore next 3 */
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  generatePosters(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'posters')).forEach((file) => console.log(`Wrote ${file}`));
}
