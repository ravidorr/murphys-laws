# Murphy's Laws API Documentation

REST API for the Murphy's Laws Archive. All endpoints return JSON unless otherwise noted.

**Base URL:** `https://murphys-laws.com` (production) or `http://127.0.0.1:8787` (development)

## Table of Contents

- [Versioning and stability](#versioning-and-stability)
- [User-Agent guidance](#user-agent-guidance)
- [Authentication](#authentication)
- [Rate Limiting](#rate-limiting)
- [Client libraries](#client-libraries)
- [Endpoints](#endpoints)
  - [Health](#health)
  - [OpenAPI Document](#openapi-document)
  - [Laws](#laws)
  - [Voting](#voting)
  - [Categories](#categories)
  - [Attributions](#attributions)
  - [Feeds](#feeds)
  - [Open Graph Images](#open-graph-images)
- [Error Responses](#error-responses)
- [Data Models](#data-models)

---

## Versioning and stability

All versioned endpoints live under `/api/v1/`. `/api/v1/` is considered stable:
we will not rename or remove existing fields, nor change response semantics in
incompatible ways.

- Breaking changes ship under a new prefix, e.g. `/api/v2/`. The old version
  keeps working for at least 6 months after the successor is announced.
- Deprecations are announced using the
  [`Deprecation`](https://datatracker.ietf.org/doc/html/draft-ietf-httpapi-deprecation-header)
  and `Sunset` response headers.
- The machine-readable contract is the
  [OpenAPI document](https://murphys-laws.com/openapi.json) at
  `/openapi.json`, which is regenerated on every deploy. Generate typed clients
  or diff against a known-good copy if you care about breakage.
- Additive changes (new optional fields, new endpoints, new headers) may happen
  at any time within `/api/v1/` without a version bump.

The health check at `/api/health` is best-effort and is not part of the
versioning promise, though we try hard not to break it either.

---

## User-Agent guidance

Scripted clients, bots, and server-to-server integrations should send a
meaningful `User-Agent` header. It helps us diagnose traffic spikes and
contact you before applying defensive rate limits, and it is a requirement
common to most public APIs.

Good examples:

```http
User-Agent: acme-murphy-bot/1.4 (+https://acme.example/bot-info)
User-Agent: my-startup-etl/0.2 (contact: data@my-startup.example)
```

The official clients set this automatically:

- [`murphys-laws-sdk`](https://www.npmjs.com/package/murphys-laws-sdk) sends
  `murphys-laws-sdk` by default; override via the `userAgent` constructor
  option.
- [`murphys-laws-cli`](https://www.npmjs.com/package/murphys-laws-cli) sends
  `murphys-laws-cli/<version>`; override with `--user-agent`.
- [`murphys-laws-mcp`](https://www.npmjs.com/package/murphys-laws-mcp) sends
  `murphys-laws-mcp`.

Requests with a blank or generic `User-Agent` (for example, default `curl` or
`Go-http-client`) may be rate-limited more aggressively.

---

## Authentication

The API is publicly accessible. No authentication is required for read operations.

Write operations (submitting laws, voting) use IP-based identification for rate limiting.

---

## Rate Limiting

Rate limits are enforced on write operations and are applied per IP address:

| Operation | Limit |
|-----------|-------|
| Submit law | 3 per minute |
| Vote | 30 per minute |

Every write response (success or 429) carries the following headers so
clients can back off proactively:

| Header | Meaning |
|--------|---------|
| `X-RateLimit-Limit` | Maximum requests allowed in the current window |
| `X-RateLimit-Remaining` | Requests remaining before the limit is hit |
| `X-RateLimit-Reset` | ISO-8601 timestamp when the window resets |
| `Retry-After` | (429 only) seconds until the window resets |

When rate limited the API returns `429 Too Many Requests` with a JSON body:

```json
{
  "error": "Rate limit exceeded. Please try again later.",
  "retryAfter": 42
}
```

Read endpoints are not rate-limited today, but may be in the future. Treat
the `X-RateLimit-*` headers as authoritative rather than hard-coding the
numbers in this table.

---

## Client libraries

Official clients live in the
[Murphy's Laws monorepo](https://github.com/ravidorr/murphys-laws):

- [`murphys-laws-sdk`](https://www.npmjs.com/package/murphys-laws-sdk) - typed
  TypeScript client, zero runtime dependencies.
- [`murphys-laws-cli`](https://www.npmjs.com/package/murphys-laws-cli) -
  command-line wrapper (`npx murphys-laws-cli search "debug"`).
- [`murphys-laws-mcp`](https://www.npmjs.com/package/murphys-laws-mcp) - MCP
  server exposing laws to AI agents.

See the [developer landing page](https://murphys-laws.com/developers) for a
one-page summary.

---

## Endpoints

### Health

#### GET /api/health

Health check endpoint for monitoring.

**Response:**

```json
{
  "ok": true,
  "dbQueryTime": 2
}
```

**Error Response (503):**

```json
{
  "ok": false,
  "error": "Database unavailable",
  "dbError": "Error message"
}
```

---

### OpenAPI Document

#### GET /api/v1/openapi.json

Returns the generated OpenAPI 3.0 document for every public API operation.
The same document is also available as a static file at `/openapi.json`.

---

### Laws

#### GET /api/v1/laws

List laws with pagination, filtering, and sorting.

**Query Parameters:**

| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `limit` | integer | 25 | Results per page (max: 25) |
| `offset` | integer | 0 | Pagination offset |
| `q` | string | - | Search query (searches text and title) |
| `category_id` | integer | - | Filter by category ID |
| `category_slug` | string | - | Filter by category slug |
| `attribution` | string | - | Filter by attribution name (partial match) |
| `sort` | string | `score` | Sort field: `score`, `upvotes`, `created_at`, `last_voted_at` |
| `order` | string | `desc` | Sort order: `asc` or `desc` |

**Response:**

```json
{
  "data": [
    {
      "id": 1,
      "title": "Murphy's Law",
      "text": "Anything that can go wrong will go wrong.",
      "file_path": "murphys-laws.md",
      "line_number": 1,
      "created_at": "2024-01-01T00:00:00.000Z",
      "attributions": [
        {
          "name": "Edward A. Murphy Jr.",
          "contact_type": "text",
          "contact_value": null,
          "note": null
        }
      ],
      "upvotes": 150,
      "downvotes": 5,
      "score": 145
    }
  ],
  "limit": 25,
  "offset": 0,
  "total": 1500,
  "q": "",
  "category_id": null,
  "category_slug": null,
  "attribution": "",
  "sort": "score",
  "order": "desc"
}
```

---

#### GET /api/v1/laws/suggestions

Get search suggestions for autocomplete. Returns top matching laws based on search query.

**Query Parameters:**

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| `q` | string | Yes | - | Search query (minimum 2 characters) |
| `limit` | integer | No | 10 | Number of suggestions to return (max: 20) |

**Response:**

```json
{
  "data": [
    {
      "id": 1,
      "slug": "murphys-law",
      "text": "Anything that can go wrong will go wrong.",
      "title": "Murphy's Law",
      "score": 145
    },
    {
      "id": 2,
      "slug": "if-anything-can-go-wrong-it-will",
      "text": "If anything can go wrong, it will.",
      "title": null,
      "score": 120
    }
  ]
}
```

**Response Fields:**

- `id` (integer): Law ID
- `slug` (string, nullable): The law's permanent URL slug (null only for a law set to published directly in SQL that the next migrate has not reached)
- `text` (string): Law text
- `title` (string, nullable): Law title (if available)
- `score` (integer): Law score (upvotes - downvotes)

**Error Responses:**

- `400 Bad Request` - Query parameter missing or shorter than 2 characters

**Notes:**

- Results are prioritized by text matches over title matches
- Results are sorted by score (descending) after matching priority
- Only published laws are returned
- Optimized for fast autocomplete responses

---

#### GET /api/v1/laws/duplicates

Duplicate candidates include `similarity` (0 to 1) and `match_type` (`exact` or
`fuzzy`). Fuzzy matches require at least two shared significant terms and a
similarity of 0.45 or greater.

Find possible duplicate laws before submitting a new one.

**Query Parameters:**

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| `text` | string | Yes | - | Proposed law text, minimum 10 characters |
| `limit` | integer | No | 5 | Number of candidates to return (max: 10) |

**Response:**

```json
{
  "data": [
    {
      "id": 123,
      "title": "Example",
      "text": "Existing law text",
      "upvotes": 10,
      "downvotes": 1
    }
  ],
  "text": "Proposed law text",
  "limit": 5
}
```

---

#### GET /api/v1/laws/:id

Get a single law by ID or slug. `GET /api/v1/laws/2375` and `GET /api/v1/laws/greys-law` return the same law. A numeric id works forever; a slug is lowercase words joined by hyphens, is never all digits, is read case-insensitively and never changes once a law has one. A reference that is neither an id nor a slug (`0`, `1.5`, `a_b`) is a `400`; an unknown slug, or a law that is not published, is a `404`. Voting stays by id.

**Path Parameters:**

| Parameter | Type | Description |
|-----------|------|-------------|
| `id` | integer or string | Law ID, or the law's slug |

**Response:**

```json
{
  "id": 1,
  "title": "Murphy's Law",
  "text": "Anything that can go wrong will go wrong.",
  "file_path": "murphys-laws.md",
  "line_number": 1,
  "attributions": [
    {
      "name": "Edward A. Murphy Jr.",
      "contact_type": "text",
      "contact_value": null,
      "note": null
    }
  ],
  "upvotes": 150,
  "downvotes": 5,
  "category_id": 1,
  "category_ids": [1, 5]
}
```

| Field | Type | Description |
|-------|------|-------------|
| `category_id` | integer or null | Primary category ID (first category, for backward compatibility) |
| `category_ids` | array | Array of all category IDs the law belongs to |

**Error Responses:**

- `400 Bad Request` - Invalid law ID
- `404 Not Found` - Law not found

---

#### GET /api/v1/laws/:id/related

Get related laws from the same category(ies) as the specified law, sorted by score, then upvotes. Corollaries of published laws are not returned. Laws with the same score and the same number of upvotes are ordered by a fixed pattern that depends on the law's id, so each law gets its own mix. The mix stays the same until votes or the published laws change.

**Path Parameters:**

| Parameter | Type | Description |
|-----------|------|-------------|
| `id` | integer or string | Law ID, or the law's slug; `law_id` in the response is always the numeric id; each related law carries its `slug` |

**Query Parameters:**

| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `limit` | integer | 5 | Number of related laws to return (1-10) |

**Response:**

```json
{
  "data": [
    {
      "id": 2,
      "title": "Murphy's Extended Law",
      "text": "Everything that can go wrong will go wrong at the worst possible time.",
      "upvotes": 120,
      "downvotes": 3,
      "score": 117
    },
    {
      "id": 5,
      "title": "O'Toole's Commentary",
      "text": "Murphy was an optimist.",
      "upvotes": 95,
      "downvotes": 2,
      "score": 93
    }
  ],
  "law_id": 1
}
```

**Notes:**

- Returns laws from the same category(ies) as the specified law
- Excludes the specified law from results
- Only returns published laws
- Does not return corollaries of published laws. A corollary of an unpublished law counts as an ordinary law
- Returns empty array if the law has no categories or no related laws exist

**Error Responses:**

- `400 Bad Request` - Invalid law ID
- `404 Not Found` - Law not found

---

#### POST /api/v1/laws

Submit a new law for review.

**Request Body:**

```json
{
  "text": "Everything that can go wrong will go wrong at the worst possible time.",
  "title": "Murphy's Extended Law",
  "author": "John Doe",
  "email": "john@example.com",
  "category_id": 5,
  "corollaries": [
    { "title": "The Retry Corollary", "text": "The second attempt fails in a way the first one never did." }
  ]
}
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `text` | string | Yes | Law text (10-1000 characters) |
| `title` | string | No | Optional title for the law |
| `author` | string | No | Author/submitter name |
| `email` | string | No | Author email (for attribution) |
| `category_id` | integer | No | Category to assign the law to |
| `corollaries` | array | No | Up to 5 corollaries that follow from the law. Each is `{ "title": string (optional, up to 200 characters), "text": string (10-1000 characters) }`. No two may repeat each other or the law text |

The corollaries are created in review next to the law, share its category, are credited by name only (the email is never copied to them), and are reviewed and published together with it. One submission uses one rate-limit token however many corollaries it carries. The request body is limited to 32 KB.

**Response (201):**

```json
{
  "id": 1501,
  "title": "Murphy's Extended Law",
  "text": "Everything that can go wrong will go wrong at the worst possible time.",
  "status": "in_review",
  "corollaries": [
    { "id": 1502, "title": "The Retry Corollary", "text": "The second attempt fails in a way the first one never did." }
  ],
  "message": "Law submitted successfully and is pending review"
}
```

`corollaries` is an empty list when none were submitted.

**Error Responses:**

- `400 Bad Request` - Validation error (text too short/long, invalid category, more than 5 corollaries, a corollary that is too short or long or repeats another)
- `413 Payload Too Large` - Request body over 32 KB
- `429 Too Many Requests` - Rate limit exceeded

---

#### POST /api/v1/laws/:id/source-suggestions

Send the moderators a source, a better attribution, a duplicate to merge, or another correction for one published law. The law is named by its numeric ID in the path, so the note arrives with it. Nothing is published or stored: the note is emailed to the moderators. It shares the law submission rate limit (3 requests per minute per IP), and the request body is limited to 16 KB.

**Request Body:**

```json
{
  "note": "First printed in a 1952 engineering newsletter, page 4.",
  "source_url": "https://example.com/newsletter",
  "email": "jane@example.com"
}
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `note` | string | Yes | The source or correction (10-2000 characters) |
| `source_url` | string | No | An http or https address of the source (up to 2000 characters) |
| `email` | string | No | An address the moderators can reply to. Not published |

**Response (202):**

```json
{
  "law_id": 42,
  "message": "Source suggestion sent"
}
```

**Error Responses:**

- `400 Bad Request` - Invalid law ID, body, note length, source link, or email
- `404 Not Found` - No published law has this ID
- `413 Payload Too Large` - Request body over 16 KB
- `429 Too Many Requests` - Rate limit exceeded
- `500 Internal Server Error` - The note could not be sent
- `503 Service Unavailable` - Email is not set up on this server, so notes cannot be taken

---

#### GET /api/v1/law-of-day

Get the Law of the Day. A new law is selected daily based on upvotes, avoiding recently featured laws.

**Response:**

```json
{
  "law": {
    "id": 42,
    "title": "Cole's Law",
    "text": "Thinly sliced cabbage.",
    "file_path": "murphys-laws.md",
    "line_number": 42,
    "attributions": [],
    "upvotes": 200,
    "downvotes": 10
  },
  "featured_date": "2024-01-15"
}
```

**Response headers (200 only):**

- `Cache-Control: public, max-age=N`, where N is the lesser of 60 and the whole seconds left in the current UTC day
  (so `max-age=0` in the last second before 00:00 UTC, when the next law is chosen). A browser or shared cache can reuse
  the response for that long but never into the next day. There is no `stale-while-revalidate`.
- `Vary: Origin`.

The vote counts in the response can be up to N seconds old. The 404 and error responses carry no `Cache-Control`.

**Error Response (404):**

```json
{
  "error": "No published laws available"
}
```

---

### Voting

#### POST /api/v1/laws/:id/vote

Vote on a law (upvote or downvote). Replaces any existing vote.

**Path Parameters:**

| Parameter | Type | Description |
|-----------|------|-------------|
| `id` | integer | Law ID |

**Request Body:**

```json
{
  "vote_type": "up"
}
```

| Field | Type | Required | Values |
|-------|------|----------|--------|
| `vote_type` | string | Yes | `"up"` or `"down"` |

**Response:**

```json
{
  "law_id": 42,
  "vote_type": "up",
  "upvotes": 201,
  "downvotes": 10
}
```

**Error Responses:**

- `400 Bad Request` - Invalid vote_type
- `404 Not Found` - Law not found
- `429 Too Many Requests` - Rate limit exceeded

---

#### DELETE /api/v1/laws/:id/vote

Remove your vote from a law.

**Path Parameters:**

| Parameter | Type | Description |
|-----------|------|-------------|
| `id` | integer | Law ID |

**Response:**

```json
{
  "law_id": 42,
  "upvotes": 200,
  "downvotes": 10
}
```

**Error Responses:**

- `404 Not Found` - Law not found
- `429 Too Many Requests` - Rate limit exceeded

---

### Categories

#### GET /api/v1/categories

List all categories.

**Response:**

```json
{
  "data": [
    {
      "id": 1,
      "slug": "murphys-laws",
      "title": "Murphy's Laws",
      "description": "The foundational laws of everything going wrong: if it can go wrong, it will.",
      "law_count": 150
    },
    {
      "id": 2,
      "slug": "murphys-technology-laws",
      "title": "Murphy's Technology Laws",
      "description": "Tech truths: to err is human, to really foul things up requires a computer.",
      "law_count": 45
    }
  ]
}
```

---

#### GET /api/v1/categories/:id

Get a single category by ID.

**Path Parameters:**

| Parameter | Type | Description |
|-----------|------|-------------|
| `id` | integer | Category ID |

**Response:**

```json
{
  "id": 1,
  "slug": "murphys-laws",
  "title": "Murphy's Laws",
  "description": "The foundational laws of everything going wrong: if it can go wrong, it will."
}
```

**Error Response (404):**

```json
{
  "error": "Category not found"
}
```

---

#### GET /api/v1/categories/:slug/related

Get related category suggestions for internal linking and topic discovery.

**Path Parameters:**

| Parameter | Type | Description |
|-----------|------|-------------|
| `slug` | string | Category slug |

**Query Parameters:**

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| `limit` | integer | No | 6 | Number of related categories to return |

**Response:**

```json
{
  "data": [
    {
      "id": 2,
      "slug": "murphys-technology-laws",
      "title": "Murphy's Technology Laws",
      "description": "Tech truths: to err is human, to really foul things up requires a computer."
    }
  ],
  "category_slug": "murphys-computer-laws"
}
```

---

### Attributions

#### GET /api/v1/attributions

List all unique attribution names (law contributors).

**Response:**

```json
{
  "data": [
    "Edward A. Murphy Jr.",
    "John Doe",
    "Jane Smith"
  ]
}
```

---

#### GET /api/v1/submitters

Search display-safe submitter names for typeahead controls.

**Query Parameters:**

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| `q` | string | No | - | Case-insensitive partial name match |
| `limit` | integer | No | 20 | Maximum results (1-100) |

**Response:**

```json
{
  "data": ["Alice", "Alicia", "Anonymous"]
}
```

---

### Feeds

#### GET /api/v1/feed.rss

RSS 2.0 feed containing the Law of the Day and 10 most recent laws. Each item's `<link>` is the law page (`/law/<slug>`); its `<guid>` stays `law-<id>`, so a reader that already has the item does not show it again.

**Response:**

- Content-Type: `application/rss+xml; charset=utf-8`
- Cache-Control: `public, max-age=3600`

```xml
<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>Murphy's Law Archive</title>
    <link>https://murphys-laws.com</link>
    <description>Explore Murphy's Law history...</description>
    <language>en-us</language>
    <lastBuildDate>Mon, 15 Jan 2024 12:00:00 GMT</lastBuildDate>
    <atom:link href="https://murphys-laws.com/api/v1/feed.rss" rel="self" type="application/rss+xml"/>
    <item>
      <title>[Law of the Day] Murphy's Law</title>
      <link>https://murphys-laws.com/law/murphys-law</link>
      <description>Anything that can go wrong will go wrong.</description>
      <pubDate>Mon, 15 Jan 2024 00:00:00 GMT</pubDate>
      <guid isPermaLink="false">law-1</guid>
      <author>Edward A. Murphy Jr.</author>
    </item>
    <!-- More items... -->
  </channel>
</rss>
```

---

#### GET /api/v1/feed.atom

Atom 1.0 feed containing the Law of the Day and 10 most recent laws. Each entry's `<link>` is the law page (`/law/<slug>`); its `<id>` stays `https://murphys-laws.com/law/<id>`, which never changes, so a reader that already has the entry does not show it again.

**Response:**

- Content-Type: `application/atom+xml; charset=utf-8`
- Cache-Control: `public, max-age=3600`

```xml
<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Murphy's Law Archive</title>
  <subtitle>Explore Murphy's Law history...</subtitle>
  <link href="https://murphys-laws.com" rel="alternate"/>
  <link href="https://murphys-laws.com/api/v1/feed.atom" rel="self" type="application/atom+xml"/>
  <id>https://murphys-laws.com/</id>
  <updated>2024-01-15T12:00:00.000Z</updated>
  <entry>
    <title>[Law of the Day] Murphy's Law</title>
    <link href="https://murphys-laws.com/law/murphys-law" rel="alternate"/>
    <id>https://murphys-laws.com/law/1</id>
    <updated>2024-01-15T00:00:00.000Z</updated>
    <content type="text">Anything that can go wrong will go wrong.</content>
    <author>
      <name>Edward A. Murphy Jr.</name>
    </author>
  </entry>
  <!-- More entries... -->
</feed>
```

---

### Open Graph Images

#### GET /api/v1/og/law/:id.png

Generate a dynamic Open Graph image for a specific law. Used for social media sharing previews on Twitter, Facebook, LinkedIn, etc.

**Path Parameters:**

| Parameter | Type | Description |
|-----------|------|-------------|
| `id` | integer | Law ID |

**Response:**

- Content-Type: `image/png`
- Cache-Control: `public, max-age=86400` (24 hours)
- Image dimensions: 1200x630 pixels (standard OG size)

**Image Contents:**

The generated image includes:
- Law text (word-wrapped, truncated if too long)
- Law title (if available)
- Attribution name (if available)
- Murphy's Laws branding
- Dark gradient background

**Error Responses:**

- `400 Bad Request` - Invalid law ID (non-integer, negative, zero, or decimal)
- `404 Not Found` - Law not found
- `500 Internal Server Error` - Image generation failed

**Example:**

```bash
# Get OG image for law ID 42
curl "https://murphys-laws.com/api/v1/og/law/42.png" --output law-42.png
```

**Usage in HTML:**

```html
<meta property="og:image" content="https://murphys-laws.com/api/v1/og/law/42.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="twitter:image" content="https://murphys-laws.com/api/v1/og/law/42.png">
```

**Notes:**

- Images are cached in memory on the server for 24 hours
- Only published laws are available
- The endpoint is optimized for social media crawlers

---

## Error Responses

All errors return JSON with an `error` field:

```json
{
  "error": "Error message describing what went wrong"
}
```

### HTTP Status Codes

| Code | Description |
|------|-------------|
| `200` | Success |
| `201` | Created (for POST requests) |
| `400` | Bad Request - Invalid parameters or validation error |
| `404` | Not Found - Resource does not exist |
| `429` | Too Many Requests - Rate limit exceeded |
| `500` | Internal Server Error |
| `503` | Service Unavailable - Database unavailable |

---

## Data Models

### Law

| Field | Type | Description |
|-------|------|-------------|
| `id` | integer | Unique identifier |
| `title` | string | Optional title (e.g., "Murphy's Law") |
| `text` | string | The law text |
| `file_path` | string | Source file path |
| `line_number` | integer | Line number in source file |
| `created_at` | string | ISO 8601 timestamp |
| `attributions` | array | List of attributions |
| `upvotes` | integer | Number of upvotes |
| `downvotes` | integer | Number of downvotes |
| `score` | integer | upvotes - downvotes (in list responses) |
| `category_id` | integer or null | Primary category ID (in single law responses) |
| `category_ids` | array | All category IDs (in single law responses) |

### Attribution

| Field | Type | Description |
|-------|------|-------------|
| `name` | string | Contributor name |
| `contact_type` | string | Type: `"email"`, `"url"`, or `"text"` |
| `contact_value` | string | Contact information (may be null) |
| `note` | string | Optional note about the attribution |

### Category

| Field | Type | Description |
|-------|------|-------------|
| `id` | integer | Unique identifier |
| `slug` | string | URL-friendly identifier |
| `title` | string | Display name |
| `description` | string | Category description (may be null) |
| `law_count` | integer | Number of laws in category |

---

## CORS

The API supports Cross-Origin Resource Sharing (CORS) for all origins. All responses include:

```
Access-Control-Allow-Origin: *
```

---

## Examples

### Fetch laws sorted by newest first

```bash
curl "https://murphys-laws.com/api/v1/laws?sort=created_at&order=desc&limit=10"
```

### Search for laws containing "computer"

```bash
curl "https://murphys-laws.com/api/v1/laws?q=computer"
```

### Get laws in a specific category

```bash
curl "https://murphys-laws.com/api/v1/laws?category_slug=murphys-technology-laws"
```

### Get related laws

```bash
curl "https://murphys-laws.com/api/v1/laws/1/related?limit=3"
```

### Submit a new law

```bash
curl -X POST "https://murphys-laws.com/api/v1/laws" \
  -H "Content-Type: application/json" \
  -d '{"text": "The probability of a bug increases with the number of lines of code.", "author": "Anonymous Developer"}'
```

### Vote on a law

```bash
curl -X POST "https://murphys-laws.com/api/v1/laws/42/vote" \
  -H "Content-Type: application/json" \
  -d '{"vote_type": "up"}'
```

### Subscribe to the RSS feed

```
https://murphys-laws.com/api/v1/feed.rss
```
