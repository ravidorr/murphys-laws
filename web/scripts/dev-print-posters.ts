import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';

const here = path.dirname(fileURLToPath(import.meta.url));
const PRINT_URL = /^\/posters\/print\/([a-z0-9-]+\.(?:png|svg))(?:\?.*)?$/;
/** Where each kind of print file lives in `posters-output/`, and what it is served as. */
const PRINT_FILES: Record<string, { folder: string; contentType: string }> = {
  '.png': { folder: 'png', contentType: 'image/png' },
  '.svg': { folder: 'svg-outlined', contentType: 'image/svg+xml' }
};

/** Answers a request for a print poster (a PNG or an SVG) from `posters-output/`; false when the request is for something else. */
export function servePrintPoster(request: Pick<IncomingMessage, 'url'>, response: ServerResponse, sourceDirectory: string): boolean {
  const file = PRINT_URL.exec(request.url ?? '')?.[1];
  if (!file) return false;
  const kind = PRINT_FILES[path.extname(file)] as (typeof PRINT_FILES)[string];
  const source = path.join(sourceDirectory, kind.folder, file);
  if (!fs.existsSync(source)) {
    response.statusCode = 404;
    response.end();
    return true;
  }
  response.setHeader('Content-Type', kind.contentType);
  fs.createReadStream(source).pipe(response);
  return true;
}

/** The build copies the print posters (about 110 MB of PNG) into dist; the development server serves them from where they are. */
export function printPostersPlugin(sourceDirectory: string = path.resolve(here, '..', '..', 'posters-output')): Plugin {
  return {
    name: 'print-posters-dev',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        if (!servePrintPoster(request, response, sourceDirectory)) next();
      });
    }
  };
}
