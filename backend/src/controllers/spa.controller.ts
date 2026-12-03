import type { IncomingMessage, ServerResponse } from 'node:http';
import type { HtmlInjectionService } from '../services/html-injection.service.ts';

export class SpaController {
  private htmlInjection: HtmlInjectionService;

  constructor(htmlInjection: HtmlInjectionService) {
    this.htmlInjection = htmlInjection;
  }

  async serveLaw(req: IncomingMessage, res: ServerResponse, lawId: string): Promise<void> {
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      const page = await this.htmlInjection.getLawPage(lawId, url.pathname.length > 1 && url.pathname.endsWith('/'));
      if (page && 'redirectTo' in page) {
        // Permanent: /law/<id> is answered with the slug address for ever, query string kept (utm_*, ref)
        res.writeHead(301, {
          Location: `${page.redirectTo}${url.search}`,
          'Cache-Control': 'public, max-age=86400',
        });
        res.end();
        return;
      }
      const html = page?.html;
      if (!html) {
        res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<!DOCTYPE html><html><body><h1>Not Found</h1><p>Law not found.</p></body></html>');
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'public, max-age=60',
      });
      res.end(html);
    } catch (err) {
      console.error('SPA law HTML injection error:', err);
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Internal Server Error');
    }
  }

  async serveCategory(req: IncomingMessage, res: ServerResponse, slug: string): Promise<void> {
    try {
      const html = await this.htmlInjection.getCategoryHtml(slug);
      if (!html) {
        res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<!DOCTYPE html><html><body><h1>Not Found</h1><p>Category not found.</p></body></html>');
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'public, max-age=60',
      });
      res.end(html);
    } catch (err) {
      console.error('SPA category HTML injection error:', err);
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Internal Server Error');
    }
  }
}
