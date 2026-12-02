import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { ApiError, type MurphysLawsClient } from 'murphys-laws-sdk';
import { formatLaw } from '../format.js';

export function registerGetLaw(server: McpServer, api: MurphysLawsClient): void {
  server.tool(
    'get_law',
    "Get a specific Murphy's Law by its ID or its slug (for example greys-law), including its corollaries (or the law it is a corollary of). Use this to look up a law found in search results.",
    {
      law_id: z.number().int().positive().optional().describe('The ID of the law to retrieve'),
      slug: z
        .string()
        .max(80)
        .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/i, 'A slug is lowercase words joined by hyphens, such as greys-law')
        .optional()
        .describe('The slug of the law to retrieve, used instead of law_id'),
    },
    async ({ law_id, slug }) => {
      if ((law_id === undefined) === (slug === undefined)) {
        return {
          content: [{ type: 'text' as const, text: 'Give either law_id or slug, not both and not neither.' }],
          isError: true,
        };
      }
      const label = law_id !== undefined ? `Law #${law_id}` : `Law "${slug}"`;
      try {
        const law = await api.getLaw(law_id ?? slug!.toLowerCase());

        return {
          content: [{ type: 'text' as const, text: formatLaw(law) }],
        };
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) {
          return {
            content: [{ type: 'text' as const, text: `${label} not found.` }],
            isError: true,
          };
        }
        throw err;
      }
    },
  );
}
