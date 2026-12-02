import { notFound } from '../utils/http-helpers.ts';
import { parseLawRef } from '../utils/law-slug.ts';

/**
 * Controller for generating Open Graph images
 */
export class OgImageController {
  ogImageService: any;
  lawService: { getLawIdBySlug(slug: string): Promise<number | undefined> };

  constructor(ogImageService: any, lawService: { getLawIdBySlug(slug: string): Promise<number | undefined> }) {
    this.ogImageService = ogImageService;
    this.lawService = lawService;
  }

  /**
   * Generate and return an OG image for a specific law
   * GET /api/v1/og/law/:id.png, where :id is a law id or a law slug
   */
  async getLawImage(req: any, res: any, id: number | string) {
    const ref = parseLawRef(id);
    if (!ref) {
      return this.sendError(res, 400, 'Invalid law ID');
    }

    try {
      // The image is cached by id, so a slug is resolved first (an id is checked by the image service itself)
      let lawId: number;
      if ('id' in ref) {
        lawId = ref.id;
      } else {
        const bySlug = await this.lawService.getLawIdBySlug(ref.slug);
        if (bySlug === undefined) return notFound(res, req);
        lawId = bySlug;
      }
      const imageBuffer = await this.ogImageService.generateLawImage(lawId);

      if (!imageBuffer) {
        return notFound(res, req);
      }

      // Set response headers for PNG image
      res.writeHead(200, {
        'Content-Type': 'image/png',
        'Content-Length': imageBuffer.length,
        'Cache-Control': 'public, max-age=86400', // Cache for 1 day
        'X-Content-Type-Options': 'nosniff',
      });

      res.end(imageBuffer);
    } catch (error) {
      console.error('OG image generation error:', error);
      return this.sendError(res, 500, 'Failed to generate image');
    }
  }

  /**
   * Send an error response
   */
  sendError(res: any, statusCode: number, message: string) {
    res.writeHead(statusCode, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: message }));
  }
}
