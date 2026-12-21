/** A law is named by its numeric id (permanent) or by its slug (lowercase words joined by hyphens, never all digits). */
const LAW_REF_SCHEMA = {
  oneOf: [
    { type: 'integer', minimum: 1, example: 2375 },
    { type: 'string', pattern: '^(?![0-9]+$)[a-z0-9]+(-[a-z0-9]+)*$', maxLength: 80, example: 'greys-law' },
  ],
};

export const OPENAPI_SPEC = {
  openapi: '3.0.3',
  info: {
    title: "Murphy's Law Archive API",
    description:
      "A public REST API for browsing thousands of Murphy's Laws, corollaries, and variations organized into thematic categories. No authentication required for read operations.",
    version: '1.0.0',
    contact: {
      url: 'https://murphys-laws.com/contact',
    },
    license: {
      name: 'CC0 1.0',
      url: 'https://creativecommons.org/publicdomain/zero/1.0/',
    },
    'x-llms-txt': 'https://murphys-laws.com/llms.txt',
  },
  servers: [
    {
      url: 'https://murphys-laws.com',
      description: 'Production',
    },
  ],
  paths: {
    '/api/v1/openapi.json': {
      get: {
        operationId: 'getOpenApiSpec',
        summary: 'Get the OpenAPI document',
        description: 'Returns the generated OpenAPI 3.0 document for this public API.',
        responses: {
          '200': {
            description: 'OpenAPI document',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['openapi', 'info', 'paths'],
                  properties: {
                    openapi: { type: 'string' },
                    info: { type: 'object' },
                    paths: { type: 'object' },
                  },
                },
              },
            },
          },
        },
      },
    },
    '/api/v1/laws': {
      post: {
        operationId: 'submitLaw',
        summary: 'Submit a new law',
        description: 'Submit a new law for community review, optionally with up to 5 corollaries that follow from it. The corollaries are created in review next to the law, credited by name only, and are reviewed and published together with it. Rate limited to 3 submissions per minute per IP (one submission, however many corollaries). The body is limited to 32 KB. With `parent_id`, the body is one corollary for a law that is already published instead: it starts in review, takes the law\'s categories, keeps the name and email given on the corollary itself, and is published only when a moderator approves it. The law may have at most 5 corollaries in review or published (rejected ones do not count), and the text may not repeat the law or one of them.',
        'x-ratelimit-limit': 3,
        'x-ratelimit-window': '1m',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['text'],
                properties: {
                  text: { type: 'string', minLength: 10, maxLength: 1000 },
                  title: { type: 'string' },
                  author: { type: 'string' },
                  email: { type: 'string', format: 'email' },
                  category_id: { type: 'integer', description: 'Not allowed together with parent_id.' },
                  parent_id: {
                    type: 'integer',
                    minimum: 1,
                    description: 'Id of a published law. When set, `text` is the text of a corollary of that law and `title` is its optional name (up to 200 characters). Not allowed together with `category_id` or `corollaries`. An unknown law and an unpublished law both answer 404.',
                  },
                  corollaries: {
                    type: 'array',
                    maxItems: 5,
                    description: 'Optional corollaries of this law. Each is a law of its own once published; they share the law\'s category. No two may repeat each other or the law text.',
                    items: {
                      type: 'object',
                      required: ['text'],
                      properties: {
                        title: { type: 'string', maxLength: 200, nullable: true },
                        text: { type: 'string', minLength: 10, maxLength: 1000 },
                      },
                    },
                  },
                },
              },
            },
          },
        },
        responses: {
          '201': {
            description: 'Law submitted successfully and pending review',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['id', 'title', 'text', 'status', 'corollaries', 'message'],
                  properties: {
                    id: { type: 'integer' },
                    parent_id: { type: 'integer', description: 'Only when the body had parent_id: the law the corollary was submitted for.' },
                    title: { type: 'string', nullable: true },
                    text: { type: 'string' },
                    status: { type: 'string', enum: ['in_review'] },
                    corollaries: {
                      type: 'array',
                      description: 'The corollaries that were created with the law, in the order submitted. Empty when none were.',
                      items: {
                        type: 'object',
                        required: ['id', 'title', 'text'],
                        properties: {
                          id: { type: 'integer' },
                          title: { type: 'string', nullable: true },
                          text: { type: 'string' },
                        },
                      },
                    },
                    message: { type: 'string' },
                  },
                },
              },
            },
          },
          '400': { description: 'Validation error', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
          '404': { description: 'parent_id names no published law', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
          '413': { description: 'Request body larger than 32 KB', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
          '429': { description: 'Rate limit exceeded', content: { 'application/json': { schema: { $ref: '#/components/schemas/RateLimitErrorResponse' } } } },
        },
      },
      get: {
        operationId: 'listLaws',
        summary: 'List laws',
        description: 'Returns a paginated, filterable, sortable list of published laws.',
        parameters: [
          {
            name: 'limit',
            in: 'query',
            description: 'Number of results per page (1–25)',
            schema: { type: 'integer', minimum: 1, maximum: 25, default: 25 },
          },
          {
            name: 'offset',
            in: 'query',
            description: 'Zero-based offset for pagination',
            schema: { type: 'integer', minimum: 0, default: 0 },
          },
          {
            name: 'q',
            in: 'query',
            description: 'Full-text search query',
            schema: { type: 'string' },
          },
          {
            name: 'category_slug',
            in: 'query',
            description: 'Filter by category slug (e.g. "murphys-technology-laws")',
            schema: { type: 'string' },
          },
          {
            name: 'category_id',
            in: 'query',
            description: 'Filter by numeric category ID',
            schema: { type: 'integer' },
          },
          {
            name: 'attribution',
            in: 'query',
            description: 'Partial match on attribution name',
            schema: { type: 'string' },
          },
          {
            name: 'sort',
            in: 'query',
            description: 'Sort field. Searches default to relevance; unfiltered lists default to score.',
            schema: {
              type: 'string',
              enum: ['relevance', 'score', 'upvotes', 'created_at', 'last_voted_at'],
              default: 'score',
            },
          },
          {
            name: 'order',
            in: 'query',
            description: 'Sort direction',
            schema: { type: 'string', enum: ['asc', 'desc'], default: 'desc' },
          },
          {
            name: 'exclude_corollaries',
            in: 'query',
            description: 'Exclude corollary laws whose parent law is published (1 or true)',
            schema: { type: 'string', enum: ['1', 'true'] },
          },
        ],
        responses: {
          '200': {
            description: 'Paginated list of laws',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/LawList' },
              },
            },
          },
        },
      },
    },
    '/api/v1/laws/{id}/source-suggestions': {
      post: {
        operationId: 'suggestLawSource',
        summary: 'Suggest a source or correction for a law',
        description: 'Send the moderators a source, a better attribution, a duplicate to merge or another correction for one published law, with the law already named. Nothing is published or stored: the note is emailed to the moderators, so the request answers 503 when email is not set up and 500 when it could not be sent. Uses the same rate limit as law submissions: 3 requests per minute per IP. The body is limited to 16 KB.',
        'x-ratelimit-limit': 3,
        'x-ratelimit-window': '1m',
        parameters: [
          {
            name: 'id',
            in: 'path',
            required: true,
            schema: { type: 'integer', minimum: 1 },
          },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['note'],
                properties: {
                  note: { type: 'string', minLength: 10, maxLength: 2000, description: 'The source or correction, in the sender\'s words.' },
                  source_url: { type: 'string', format: 'uri', maxLength: 2000, description: 'Optional http or https address of the source.' },
                  email: { type: 'string', format: 'email', description: 'Optional address the moderators can reply to. Not published.' },
                },
              },
            },
          },
        },
        responses: {
          '202': {
            description: 'Note sent to the moderators',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['law_id', 'message'],
                  properties: {
                    law_id: { type: 'integer' },
                    message: { type: 'string' },
                  },
                },
              },
            },
          },
          '400': { description: 'Invalid law ID, JSON body or field', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
          '404': { description: 'No published law has this ID', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
          '413': { description: 'Request body larger than 16 KB', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
          '429': { description: 'Rate limit exceeded', content: { 'application/json': { schema: { $ref: '#/components/schemas/RateLimitErrorResponse' } } } },
          '500': { description: 'The note could not be sent', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
          '503': { description: 'Email is not set up on this server, so notes cannot be taken', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
        },
      },
    },
    '/api/v1/laws/{id}/vote': {
      post: {
        operationId: 'voteOnLaw',
        summary: 'Vote on a law',
        description: 'Upvote or downvote a published law. Replaces the caller’s existing vote. Rate limited to 30 votes per minute per IP.',
        'x-ratelimit-limit': 30,
        'x-ratelimit-window': '1m',
        parameters: [
          {
            name: 'id',
            in: 'path',
            required: true,
            schema: { type: 'integer' },
          },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['vote_type'],
                properties: {
                  vote_type: { type: 'string', enum: ['up', 'down'] },
                },
              },
            },
          },
        },
        responses: {
          '200': {
            description: 'Vote recorded successfully',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/VoteCastResponse' },
              },
            },
          },
          '400': { description: 'Invalid JSON request body or vote type', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
          '404': { description: 'Law not found', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
          '429': { description: 'Rate limit exceeded', content: { 'application/json': { schema: { $ref: '#/components/schemas/RateLimitErrorResponse' } } } },
        },
      },
      delete: {
        operationId: 'removeVote',
        summary: 'Remove a vote from a law',
        description: 'Remove the caller’s vote from a published law. Rate limited to 30 votes per minute per IP.',
        'x-ratelimit-limit': 30,
        'x-ratelimit-window': '1m',
        parameters: [
          {
            name: 'id',
            in: 'path',
            required: true,
            schema: { type: 'integer' },
          },
        ],
        responses: {
          '200': {
            description: 'Vote removed successfully',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/VoteResponse' },
              },
            },
          },
          '404': { description: 'Law not found', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
          '429': { description: 'Rate limit exceeded', content: { 'application/json': { schema: { $ref: '#/components/schemas/RateLimitErrorResponse' } } } },
        },
      },
    },
    '/api/v1/laws/random': {
      get: {
        operationId: 'getRandomLaw',
        summary: 'Get a random law',
        description: 'Returns a single randomly selected published law. Each call returns a fresh result.',
        responses: {
          '200': {
            description: 'A randomly selected law',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/Law' },
              },
            },
          },
          '404': {
            description: 'No published laws available',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ErrorResponse' },
              },
            },
          },
        },
      },
    },
    '/api/v1/laws/suggestions': {
      get: {
        operationId: 'getLawSuggestions',
        summary: 'Autocomplete suggestions',
        description: 'Returns up to 20 matching law snippets for autocomplete.',
        parameters: [
          {
            name: 'q',
            in: 'query',
            required: true,
            description: 'Search query (minimum 2 characters)',
            schema: { type: 'string', minLength: 2 },
          },
          {
            name: 'limit',
            in: 'query',
            description: 'Maximum number of suggestions (1–20)',
            schema: { type: 'integer', minimum: 1, maximum: 20, default: 10 },
          },
        ],
        responses: {
          '200': {
            description: 'Autocomplete suggestions',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    data: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: {
                          id: { type: 'integer' },
                          slug: { type: 'string', nullable: true, pattern: '^[a-z0-9]+(-[a-z0-9]+)*$' },
                          text: { type: 'string' },
                          title: { type: 'string', nullable: true },
                          score: { type: 'integer' },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
    '/api/v1/laws/duplicates': {
      get: {
        operationId: 'getDuplicateCandidates',
        summary: 'Find possible duplicate laws',
        description: 'Returns published laws that may duplicate a proposed submission.',
        parameters: [
          { name: 'text', in: 'query', required: true, schema: { type: 'string', minLength: 10 } },
          { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 10, default: 5 } },
        ],
        responses: {
          '200': {
            description: 'Possible duplicate laws',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    data: { type: 'array', items: { $ref: '#/components/schemas/Law' } },
                    text: { type: 'string' },
                    limit: { type: 'integer' },
                  },
                },
              },
            },
          },
          '400': { description: 'Invalid text query', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
        },
      },
    },
    '/api/v1/laws/{id}': {
      get: {
        operationId: 'getLaw',
        summary: 'Get a law by ID or slug',
        parameters: [
          {
            name: 'id',
            in: 'path',
            required: true,
            description: 'The law\'s numeric id (`2375`), which works forever, or its slug (`greys-law`), which is lowercase and never all digits.',
            schema: LAW_REF_SCHEMA,
          },
        ],
        responses: {
          '200': {
            description: 'The requested law',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/Law' },
              },
            },
          },
          '400': {
            description: 'Invalid law ID',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ErrorResponse' },
              },
            },
          },
          '404': {
            description: 'Law not found',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ErrorResponse' },
              },
            },
          },
        },
      },
    },
    '/api/v1/laws/{id}/related': {
      get: {
        operationId: 'getRelatedLaws',
        summary: 'Get related laws',
        parameters: [
          {
            name: 'id',
            in: 'path',
            required: true,
            description: 'The law\'s numeric id (`2375`), which works forever, or its slug (`greys-law`), which is lowercase and never all digits.',
            schema: LAW_REF_SCHEMA,
          },
          {
            name: 'limit',
            in: 'query',
            description: 'Maximum number of related laws (1–10)',
            schema: { type: 'integer', minimum: 1, maximum: 10, default: 5 },
          },
        ],
        responses: {
          '200': {
            description: 'Related laws',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    data: { type: 'array', items: { $ref: '#/components/schemas/Law' } },
                    law_id: { type: 'integer' },
                  },
                },
              },
            },
          },
          '404': {
            description: 'Law not found',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ErrorResponse' },
              },
            },
          },
        },
      },
    },
    '/api/v1/law-of-day': {
      get: {
        operationId: 'getLawOfTheDay',
        summary: "Get today's featured law",
        responses: {
          '200': {
            description: "Today's law of the day. Cacheable for up to 60 seconds, and never past 00:00 UTC, when the next law is chosen.",
            headers: {
              'Cache-Control': {
                description: 'public, max-age=N where N is the lesser of 60 and the whole seconds left in the UTC day (0 in its last second). The vote counts in the law can be up to N seconds old. No stale-while-revalidate. Sent only with a 200.',
                schema: { type: 'string', example: 'public, max-age=60' },
              },
              Vary: {
                description: 'Origin: the CORS origin in the response depends on the request Origin when the server limits origins.',
                schema: { type: 'string', example: 'Origin' },
              },
            },
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    law: { $ref: '#/components/schemas/Law' },
                    featured_date: { type: 'string', format: 'date' },
                  },
                },
              },
            },
          },
          '404': { description: 'No published laws available', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
        },
      },
    },
    '/api/v1/categories': {
      get: {
        operationId: 'listCategories',
        summary: 'List all categories',
        responses: {
          '200': {
            description: 'All categories with law counts',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    data: { type: 'array', items: { $ref: '#/components/schemas/Category' } },
                  },
                },
              },
            },
          },
        },
      },
    },
    '/api/v1/categories/{id}': {
      get: {
        operationId: 'getCategory',
        summary: 'Get a category by ID',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'integer' } },
        ],
        responses: {
          '200': {
            description: 'The requested category',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/Category' } } },
          },
          '404': { description: 'Category not found', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
        },
      },
    },
    '/api/v1/categories/{slug}/related': {
      get: {
        operationId: 'getRelatedCategories',
        summary: 'Get related categories',
        parameters: [
          { name: 'slug', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 10, default: 6 } },
        ],
        responses: {
          '200': {
            description: 'Related categories',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    data: { type: 'array', items: { $ref: '#/components/schemas/Category' } },
                    category_slug: { type: 'string' },
                  },
                },
              },
            },
          },
        },
      },
    },
    '/api/v1/attributions': {
      get: {
        operationId: 'listAttributions',
        summary: 'List unique attribution names',
        responses: {
          '200': {
            description: 'List of unique attribution names',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    data: { type: 'array', items: { type: 'string' } },
                  },
                },
              },
            },
          },
        },
      },
    },
    '/api/v1/submitters': {
      get: {
        operationId: 'searchSubmitters',
        summary: 'Search submitter display names',
        parameters: [
          {
            name: 'q',
            in: 'query',
            description: 'Optional case-insensitive partial name match',
            schema: { type: 'string' },
          },
          {
            name: 'limit',
            in: 'query',
            description: 'Maximum number of matching names to return',
            schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
          },
        ],
        responses: {
          '200': {
            description: 'Matching submitter display names',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/SubmitterList' },
              },
            },
          },
        },
      },
    },
    '/api/v1/feed.rss': {
      get: {
        operationId: 'getRssFeed',
        summary: 'RSS 2.0 feed',
        responses: {
          '200': {
            description: 'RSS feed of recent laws',
            content: { 'application/rss+xml': { schema: { type: 'string' } } },
          },
        },
      },
    },
    '/api/v1/feed.atom': {
      get: {
        operationId: 'getAtomFeed',
        summary: 'Atom 1.0 feed',
        responses: {
          '200': {
            description: 'Atom feed of recent laws',
            content: { 'application/atom+xml': { schema: { type: 'string' } } },
          },
        },
      },
    },
    '/api/v1/og/law/{id}.png': {
      get: {
        operationId: 'getLawOpenGraphImage',
        summary: 'Generate a law Open Graph image',
        parameters: [
          {
            name: 'id',
            in: 'path',
            required: true,
            description: 'The law\'s numeric id (`2375`), which works forever, or its slug (`greys-law`), which is lowercase and never all digits.',
            schema: LAW_REF_SCHEMA,
          },
        ],
        responses: {
          '200': {
            description: 'PNG image for the requested law',
            content: {
              'image/png': {
                schema: { type: 'string', format: 'binary' },
              },
            },
          },
          '400': { description: 'Invalid law ID', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
          '404': { description: 'Law not found', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
          '500': { description: 'Image generation failed', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
        },
      },
    },
    '/api/health': {
      get: {
        operationId: 'healthCheck',
        summary: 'Health check',
        responses: {
          '200': {
            description: 'Server is healthy',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['ok', 'dbQueryTime'],
                  properties: {
                    ok: { type: 'boolean', enum: [true] },
                    dbQueryTime: { type: 'number' },
                  },
                },
              },
            },
          },
          '503': {
            description: 'Database unavailable',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['ok', 'error', 'dbError'],
                  properties: {
                    ok: { type: 'boolean', enum: [false] },
                    error: { type: 'string' },
                    dbError: { type: 'string' },
                  },
                },
              },
            },
          },
        },
      },
    },
  },
  components: {
    schemas: {
      Attribution: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          note: { type: 'string', nullable: true },
        },
      },
      SubmitterList: {
        type: 'object',
        required: ['data'],
        properties: {
          data: { type: 'array', items: { type: 'string' } },
        },
      },
      Law: {
        type: 'object',
        properties: {
          id: { type: 'integer' },
          slug: {
            type: 'string',
            nullable: true,
            pattern: '^[a-z0-9]+(-[a-z0-9]+)*$',
            description: 'Permanent, unique URL slug of the law (for example "greys-law"). Null only for a law set to published directly in SQL that the next migrate has not reached yet. Returned on every read of a law: lists, a single law, the random law, the law of the day, related laws, suggestions and corollaries. The law page lives at /law/{slug}; /law/{id} answers a permanent redirect to it.',
          },
          title: { type: 'string', nullable: true },
          text: { type: 'string' },
          file_path: { type: 'string', nullable: true },
          line_number: { type: 'integer', nullable: true },
          attributions: {
            type: 'array',
            items: { $ref: '#/components/schemas/Attribution' },
          },
          upvotes: { type: 'integer' },
          downvotes: { type: 'integer' },
          score: { type: 'integer' },
          category_id: { type: 'integer', nullable: true },
          category_ids: { type: 'array', items: { type: 'integer' } },
          category_slug: { type: 'string', nullable: true },
          category_name: { type: 'string', nullable: true },
          similarity: { type: 'number', minimum: 0, maximum: 1 },
          match_type: { type: 'string', enum: ['exact', 'fuzzy'] },
          corollary_of_id: {
            type: 'integer',
            nullable: true,
            description: 'List rows only: id of the published law this one is a corollary of, or null.',
          },
          has_editorial: {
            type: 'boolean',
            enum: [true],
            description: 'List rows only: true when the law has an editorial note (read it with GET /laws/{id}). Never false: the field is left out instead.',
          },
          corollary_of: {
            type: 'object',
            nullable: true,
            description: 'Single-law reads only: the published law this one is a corollary of, or null.',
            required: ['id', 'title', 'text'],
            properties: {
              id: { type: 'integer' },
              slug: { type: 'string', nullable: true, pattern: '^[a-z0-9]+(-[a-z0-9]+)*$' },
              title: { type: 'string', nullable: true },
              text: { type: 'string' },
            },
          },
          corollaries: {
            type: 'array',
            description: 'Single-law reads only: published corollaries of this law, in the order they were linked, which is the original bullet order for imported laws.',
            items: {
              type: 'object',
              required: ['id', 'title', 'text', 'upvotes', 'downvotes'],
              properties: {
                id: { type: 'integer' },
                slug: { type: 'string', nullable: true, pattern: '^[a-z0-9]+(-[a-z0-9]+)*$' },
                title: { type: 'string', nullable: true },
                text: { type: 'string' },
                upvotes: { type: 'integer' },
                downvotes: { type: 'integer' },
              },
            },
          },
          editorial: {
            type: 'object',
            properties: {
              explanation: { type: 'string' },
              practical_example: { type: 'string' },
              source_label: { type: 'string' },
              source_url: { type: 'string', format: 'uri' },
              reviewed_at: { type: 'string', format: 'date' },
              editorial_assistant_written_at: { type: 'string', format: 'date', description: 'Present only while no person has checked the explanation and practical example: the day an assistant wrote them. When it is present, reviewed_at is not a review date.' },
              origin_assistant_written_at: { type: 'string', format: 'date', description: 'Present only while no person has checked the origin text and sources: the day an assistant wrote them.' },
              origin_status: { type: 'string', enum: ['documented', 'disputed', 'unknown'], description: "'documented': a source names who said it and when. 'disputed': sources disagree. 'unknown': no source we checked names one. A field that is empty is left out of the answer." },
              origin_summary: { type: 'string', description: 'Who said it, where and when, as far as the sources show.' },
              origin_caveat: { type: 'string', description: 'Why the origin is uncertain, or what the archive could not find.' },
              earliest_known: { type: 'string', description: 'The earliest source found, and how close it is to the recorded wording.' },
              sources: {
                type: 'array',
                description: 'The sources behind the origin text. Never an empty array: the field is left out instead.',
                items: {
                  type: 'object',
                  required: ['label', 'url'],
                  properties: {
                    label: { type: 'string' },
                    url: { type: 'string', format: 'uri', description: 'The web page links it only when it starts with https://.' },
                    supports: { type: 'string', description: 'What this source backs up.' },
                  },
                },
              },
            },
          },
        },
      },
      LawList: {
        type: 'object',
        properties: {
          data: { type: 'array', items: { $ref: '#/components/schemas/Law' } },
          total: { type: 'integer' },
          limit: { type: 'integer' },
          offset: { type: 'integer' },
          q: { type: 'string' },
          category_id: { type: 'integer', nullable: true },
          category_slug: { type: 'string', nullable: true },
          attribution: { type: 'string' },
          sort: { type: 'string' },
          order: { type: 'string' },
        },
      },
      Category: {
        type: 'object',
        properties: {
          id: { type: 'integer' },
          slug: { type: 'string' },
          title: { type: 'string' },
          description: { type: 'string', nullable: true },
          law_count: { type: 'integer' },
        },
      },
      ErrorResponse: {
        type: 'object',
        properties: {
          error: { type: 'string' },
        },
      },
      RateLimitErrorResponse: {
        type: 'object',
        required: ['error', 'retryAfter'],
        properties: {
          error: { type: 'string' },
          retryAfter: { type: 'integer', minimum: 0 },
        },
      },
      VoteResponse: {
        type: 'object',
        required: ['law_id', 'upvotes', 'downvotes'],
        properties: {
          law_id: { type: 'integer' },
          upvotes: { type: 'integer' },
          downvotes: { type: 'integer' },
        },
      },
      VoteCastResponse: {
        type: 'object',
        required: ['law_id', 'vote_type', 'upvotes', 'downvotes'],
        properties: {
          law_id: { type: 'integer' },
          vote_type: { type: 'string', enum: ['up', 'down'] },
          upvotes: { type: 'integer' },
          downvotes: { type: 'integer' },
        },
      },
    },
  },
} as const;
