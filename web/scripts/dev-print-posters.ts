import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';

const here = path.dirname(fileURLToPath(import.meta.url));
const PRINT_URL = /^\/posters\/print\/([a-z0-9-]+\.png)(?:\?.*)?$/;

/** Answers a request for a print poster from the source folder; false when the request is for something else. */
export function servePrintPoster(request: Pick<IncomingMessage, 'url'>, response: ServerResponse, sourceDirectory: string): boolean {
  const file = PRINT_URL.exec(request.url ?? '')?.[1];
  if (!file) return false;
  const source = path.join(sourceDirectory, file);
  if (!fs.existsSync(source)) {
    response.statusCode = 404;
    response.end();
    return true;
  }
  response.setHeader('Content-Type', 'image/png');
  fs.createReadStream(source).pipe(response);
  return true;
}

/** The build copies the print posters (about 110 MB) into dist; the development server serves them from where they are. */
export function printPostersPlugin(sourceDirectory: string = path.resolve(here, '..', '..', 'posters-output', 'png')): Plugin {
  return {
    name: 'print-posters-dev',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        if (!servePrintPoster(request, response, sourceDirectory)) next();
      });
    }
  };
}
