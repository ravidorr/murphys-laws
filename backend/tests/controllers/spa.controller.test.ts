import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { SpaController } from '../../src/controllers/spa.controller.ts';

describe('SpaController', () => {
  let mockHtmlInjection: { getLawPage: ReturnType<typeof vi.fn>; getCategoryHtml: ReturnType<typeof vi.fn> };
  let controller: SpaController;
  let mockReq: IncomingMessage;
  let mockRes: ServerResponse;

  beforeEach(() => {
    mockHtmlInjection = {
      getLawPage: vi.fn(),
      getCategoryHtml: vi.fn(),
    };
    controller = new SpaController(mockHtmlInjection as never);
    mockReq = { url: '/law/1' } as IncomingMessage;
    mockRes = {
      writeHead: vi.fn(),
      end: vi.fn(),
    } as unknown as ServerResponse;
  });

  describe('serveLaw', () => {
    it('returns 200 with HTML when getLawPage returns content', async () => {
      const html = '<!DOCTYPE html><html><body>Law content</body></html>';
      mockHtmlInjection.getLawPage.mockResolvedValue({ html });

      await controller.serveLaw(mockReq, mockRes, '1');

      expect(mockHtmlInjection.getLawPage).toHaveBeenCalledWith('1', false);
      expect(mockRes.writeHead).toHaveBeenCalledWith(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'public, max-age=60',
      });
      expect(mockRes.end).toHaveBeenCalledWith(html);
    });

    it('answers a permanent redirect to the slug address and keeps the query string', async () => {
      mockHtmlInjection.getLawPage.mockResolvedValue({ redirectTo: '/law/greys-law' });
      mockReq = { url: '/law/2375?utm_source=mail&ref=x' } as IncomingMessage;

      await controller.serveLaw(mockReq, mockRes, '2375');

      expect(mockRes.writeHead).toHaveBeenCalledWith(301, {
        Location: '/law/greys-law?utm_source=mail&ref=x',
        'Cache-Control': 'public, max-age=86400',
      });
      expect(mockRes.end).toHaveBeenCalledWith();
    });

    it('tells the service when the address had a trailing slash, and redirects without a query when there is none', async () => {
      mockHtmlInjection.getLawPage.mockResolvedValue({ redirectTo: '/law/greys-law' });
      mockReq = { url: '/law/greys-law/' } as IncomingMessage;

      await controller.serveLaw(mockReq, mockRes, 'greys-law');

      expect(mockHtmlInjection.getLawPage).toHaveBeenCalledWith('greys-law', true);
      expect(mockRes.writeHead).toHaveBeenCalledWith(301, expect.objectContaining({ Location: '/law/greys-law' }));
    });

    it('keeps the query string when the slug address also had a trailing slash', async () => {
      mockHtmlInjection.getLawPage.mockResolvedValue({ redirectTo: '/law/greys-law' });
      mockReq = { url: '/law/greys-law/?a=1' } as IncomingMessage;

      await controller.serveLaw(mockReq, mockRes, 'greys-law');

      expect(mockHtmlInjection.getLawPage).toHaveBeenCalledWith('greys-law', true);
      expect(mockRes.writeHead).toHaveBeenCalledWith(301, expect.objectContaining({ Location: '/law/greys-law?a=1' }));
    });

    it('treats a missing request url as the root', async () => {
      mockHtmlInjection.getLawPage.mockResolvedValue(null);
      mockReq = {} as IncomingMessage;

      await controller.serveLaw(mockReq, mockRes, '999');

      expect(mockHtmlInjection.getLawPage).toHaveBeenCalledWith('999', false);
      expect(mockRes.writeHead).toHaveBeenCalledWith(404, expect.anything());
    });

    it('returns 404 when getLawPage returns null', async () => {
      mockHtmlInjection.getLawPage.mockResolvedValue(null);

      await controller.serveLaw(mockReq, mockRes, '999');

      expect(mockRes.writeHead).toHaveBeenCalledWith(404, { 'Content-Type': 'text/html; charset=utf-8' });
      expect(mockRes.end).toHaveBeenCalledWith(
        expect.stringContaining('Not Found')
      );
    });

    it('returns 500 when getLawPage throws', async () => {
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      mockHtmlInjection.getLawPage.mockRejectedValue(new Error('read failed'));

      await controller.serveLaw(mockReq, mockRes, '1');

      expect(mockRes.writeHead).toHaveBeenCalledWith(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      expect(mockRes.end).toHaveBeenCalledWith('Internal Server Error');
      consoleSpy.mockRestore();
    });
  });

  describe('serveCategory', () => {
    it('returns 200 with HTML when getCategoryHtml returns content', async () => {
      const html = '<!DOCTYPE html><html><body>Category content</body></html>';
      mockHtmlInjection.getCategoryHtml.mockResolvedValue(html);

      await controller.serveCategory(mockReq, mockRes, 'murphys-computers-laws');

      expect(mockHtmlInjection.getCategoryHtml).toHaveBeenCalledWith('murphys-computers-laws');
      expect(mockRes.writeHead).toHaveBeenCalledWith(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'public, max-age=60',
      });
      expect(mockRes.end).toHaveBeenCalledWith(html);
    });

    it('returns 404 when getCategoryHtml returns null', async () => {
      mockHtmlInjection.getCategoryHtml.mockResolvedValue(null);

      await controller.serveCategory(mockReq, mockRes, 'nonexistent-slug');

      expect(mockRes.writeHead).toHaveBeenCalledWith(404, { 'Content-Type': 'text/html; charset=utf-8' });
      expect(mockRes.end).toHaveBeenCalledWith(
        expect.stringContaining('Not Found')
      );
    });

    it('returns 500 when getCategoryHtml throws', async () => {
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      mockHtmlInjection.getCategoryHtml.mockRejectedValue(new Error('read failed'));

      await controller.serveCategory(mockReq, mockRes, 'tech');

      expect(mockRes.writeHead).toHaveBeenCalledWith(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      expect(mockRes.end).toHaveBeenCalledWith('Internal Server Error');
      consoleSpy.mockRestore();
    });
  });
});
