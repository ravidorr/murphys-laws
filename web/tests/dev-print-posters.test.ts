import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import type { ServerResponse } from 'node:http';
import { printPostersPlugin, servePrintPoster } from '../scripts/dev-print-posters.ts';

function fakeResponse(): { response: ServerResponse; headers: Record<string, string>; body: Promise<string> } {
  const stream = new PassThrough() as unknown as ServerResponse;
  const headers: Record<string, string> = {};
  stream.setHeader = ((name: string, value: string) => { headers[name] = value; return stream; }) as ServerResponse['setHeader'];
  const chunks: Buffer[] = [];
  (stream as unknown as PassThrough).on('data', (chunk: Buffer) => chunks.push(chunk));
  const body = new Promise<string>((resolve) => (stream as unknown as PassThrough).on('end', () => resolve(Buffer.concat(chunks).toString())));
  return { response: stream, headers, body };
}

describe('serving the print posters in development', () => {
  it('streams a print poster as a PNG or an outlined SVG, answers 404 for a missing one and ignores other URLs', async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'dev-print-'));
    try {
      fs.mkdirSync(path.join(directory, 'png'));
      fs.mkdirSync(path.join(directory, 'svg-outlined'));
      fs.writeFileSync(path.join(directory, 'png', 'a-print.png'), 'png-bytes');
      fs.writeFileSync(path.join(directory, 'svg-outlined', 'a-print.svg'), 'svg-bytes');
      const found = fakeResponse();
      expect(servePrintPoster({ url: '/posters/print/a-print.png?x=1' }, found.response, directory)).toBe(true);
      expect(found.headers['Content-Type']).toBe('image/png');
      expect(await found.body).toBe('png-bytes');
      const svg = fakeResponse();
      expect(servePrintPoster({ url: '/posters/print/a-print.svg' }, svg.response, directory)).toBe(true);
      expect(svg.headers['Content-Type']).toBe('image/svg+xml');
      expect(await svg.body).toBe('svg-bytes');
      const missing = fakeResponse();
      expect(servePrintPoster({ url: '/posters/print/b-print.png' }, missing.response, directory)).toBe(true);
      expect(missing.response.statusCode).toBe(404);
      expect(servePrintPoster({ url: '/posters/print/../secret.png' }, fakeResponse().response, directory)).toBe(false);
      expect(servePrintPoster({ url: '/posters/print/a-print.webp' }, fakeResponse().response, directory)).toBe(false);
      expect(servePrintPoster({ url: '/about' }, fakeResponse().response, directory)).toBe(false);
      expect(servePrintPoster({}, fakeResponse().response, directory)).toBe(false);
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  it('adds its middleware to the development server and passes other requests on', () => {
    const plugin = printPostersPlugin('/nowhere');
    let middleware: ((request: { url?: string }, response: ServerResponse, next: () => void) => void) | undefined;
    (plugin.configureServer as (server: unknown) => void)({ middlewares: { use: (handler: typeof middleware) => { middleware = handler; } } });
    let passed = false;
    middleware?.({ url: '/about' }, fakeResponse().response, () => { passed = true; });
    expect(passed).toBe(true);
    const response = fakeResponse();
    middleware?.({ url: '/posters/print/a-print.png' }, response.response, () => { passed = false; });
    expect(passed).toBe(true);
    expect(response.response.statusCode).toBe(404);
  });
});
