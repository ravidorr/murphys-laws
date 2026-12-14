import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

/** Copies the print-size PNGs of the posters into `dist/posters/print/`: they are about 100 MB, so they stay out of `public/`. */
export function copyPrintPosters(
  sourceDirectory: string = path.resolve(here, '..', '..', 'posters-output', 'png'),
  distDirectory: string = path.resolve(here, '..', 'dist')
): string[] {
  const target = path.join(distDirectory, 'posters', 'print');
  fs.mkdirSync(target, { recursive: true });
  return fs.readdirSync(sourceDirectory)
    .filter((file) => file.endsWith('.png'))
    .map((file) => {
      fs.copyFileSync(path.join(sourceDirectory, file), path.join(target, file));
      return file;
    });
}

/* v8 ignore next 3 */
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  console.log(`Copied ${copyPrintPosters().length} print posters to dist/posters/print/`);
}
