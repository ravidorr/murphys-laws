import * as Sentry from '@sentry/node';
import dotenv from 'dotenv';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import type Database from 'better-sqlite3';
import { DatabaseService } from '../services/database.service.ts';
import { EmailService } from '../services/email.service.ts';
import { LawService } from '../services/laws.service.ts';
import { AdminLawService } from '../services/admin-laws.service.ts';
import { VoteService } from '../services/votes.service.ts';
import { CategoryService } from '../services/categories.service.ts';
import { AttributionService } from '../services/attributions.service.ts';
import { FeedService } from '../services/feed.service.ts';
import { OgImageService } from '../services/og-image.service.ts';
import { HtmlInjectionService } from '../services/html-injection.service.ts';
import { resolveDatabasePath } from '../utils/database-path.ts';

import { LawController } from '../controllers/laws.controller.ts';
import { AdminController } from '../controllers/admin.controller.ts';
import { getAdminApiState, getAdminOAuthState } from '../middleware/admin-auth.ts';
import { AdminAuthController } from '../controllers/admin-auth.controller.ts';
import { AdminUiController } from '../controllers/admin-ui.controller.ts';
import { VoteController } from '../controllers/votes.controller.ts';
import { CategoryController } from '../controllers/categories.controller.ts';
import { AttributionController } from '../controllers/attributions.controller.ts';
import { HealthController } from '../controllers/health.controller.ts';
import { FeedController } from '../controllers/feed.controller.ts';
import { OgImageController } from '../controllers/og-image.controller.ts';
import { SpaController } from '../controllers/spa.controller.ts';
import { EmbedController } from '../controllers/embed.controller.ts';
import { EmbedService } from '../services/embed.service.ts';
import { SubscriptionService } from '../services/subscriptions.service.ts';
import { SubscriptionController } from '../controllers/subscriptions.controller.ts';
import { PushSubscriptionService } from '../services/push-subscriptions.service.ts';
import { PushController } from '../controllers/push.controller.ts';
import { ConsentCountService } from '../services/consent-counts.service.ts';
import { ConsentCountController } from '../controllers/consent-counts.controller.ts';

import { Router } from '../routes/router.ts';
import { OPENAPI_SPEC } from '../openapi.ts';
import { ADMIN_PAGE_PATH } from '../utils/constants.ts';
import type { IncomingMessage, ServerResponse } from 'node:http';

type Db = InstanceType<typeof Database>;

export function createRequestListener(router: Router): (req: IncomingMessage, res: ServerResponse) => void {
  return (req, res) => router.handle(req, res);
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const rootEnvPath = resolve(__dirname, '..', '..', '..', '.env');
const backendEnvPath = resolve(__dirname, '..', '..', '.env');

dotenv.config({ path: rootEnvPath });
dotenv.config({ path: backendEnvPath });

export function initSentry(): void {
  // Report only from production, so a developer machine whose .env carries the production DSN stays quiet.
  if (process.env.NODE_ENV !== 'production' || !process.env.SENTRY_DSN) {
    return;
  }

  Sentry.init({
    dsn: process.env.SENTRY_DSN,
    environment: 'production',
    // The deploy writes the commit SHA here, the same name the web build uses as its release (web/scripts/app-release.ts),
    // so web and API events line up in Sentry. Unset leaves the release out; the SDK would otherwise guess one from its
    // own environment.
    release: process.env.SENTRY_RELEASE?.trim() || undefined,
    tracesSampleRate: 0.1,
  });
}

export interface CreateApiServerOptions {
  db?: Db;
  emailService?: EmailService;
  lawService?: LawService;
  voteService?: VoteService;
  categoryService?: CategoryService;
  attributionService?: AttributionService;
  feedService?: FeedService;
  ogImageService?: OgImageService;
}

export function createApiServer(options?: CreateApiServerOptions) {
  initSentry();

  const dbPath = resolveDatabasePath(resolve(__dirname, '..', '..', 'murphys.db'));
  const host = process.env.HOST || '127.0.0.1';
  const port = Number(process.env.PORT || 8787);

  const db = options?.db ?? (new DatabaseService(dbPath) as unknown as { db: Db }).db;
  const emailService = options?.emailService ?? new EmailService({
    host: process.env.SMTP_HOST,
    /* v8 ignore start -- SMTP_PORT/EMAIL_FROM/EMAIL_TO always set in tests; fallback defaults unreachable */
    port: process.env.SMTP_PORT ? Number(process.env.SMTP_PORT) : 587,
    /* v8 ignore stop */
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
    /* v8 ignore start -- EMAIL_FROM/EMAIL_TO always set in tests; fallback defaults unreachable */
    from: process.env.EMAIL_FROM || 'noreply@murphys-laws.com',
    to: process.env.EMAIL_TO || 'admin@murphys-laws.com',
    /* v8 ignore stop */
  });

  const lawService = options?.lawService ?? new LawService(db);
  const voteService = options?.voteService ?? new VoteService(db, () => lawService.invalidateLawOfTheDay());
  const categoryService = options?.categoryService ?? new CategoryService(db);
  const attributionService = options?.attributionService ?? new AttributionService(db);
  const feedService = options?.feedService ?? new FeedService(lawService);
  const ogImageService = options?.ogImageService ?? new OgImageService(lawService);

  const lawController = new LawController(lawService, emailService);
  const voteController = new VoteController(voteService, lawService);
  const categoryController = new CategoryController(categoryService);
  const attributionController = new AttributionController(attributionService);
  const healthController = new HealthController(db);
  const feedController = new FeedController(feedService);
  const ogImageController = new OgImageController(ogImageService, lawService);
  const htmlInjection = new HtmlInjectionService({ lawService, categoryService });
  const spaController = new SpaController(htmlInjection);
  const embedController = new EmbedController(new EmbedService(lawService));
  const subscriptionController = new SubscriptionController(new SubscriptionService(db), emailService);
  const pushController = new PushController(new PushSubscriptionService(db), process.env.VAPID_PUBLIC_KEY);
  const consentCountController = new ConsentCountController(new ConsentCountService(db));

  const adminState = getAdminApiState();
  if (adminState === 'enabled') {
    console.log('Admin API enabled');
  } else if (adminState === 'token_too_short') {
    console.warn('Admin API disabled (ADMIN_API_TOKEN is shorter than 32 characters)');
  } else {
    console.log('Admin API disabled (ADMIN_API_TOKEN unset)');
  }
  const oauthState = getAdminOAuthState();
  if (oauthState === 'enabled') {
    console.log('Admin GitHub sign-in enabled');
  } else if (oauthState !== 'disabled') {
    console.warn(`Admin GitHub sign-in disabled (${oauthState.replace(/_/g, ' ')}); check GITHUB_OAUTH_CLIENT_ID, GITHUB_OAUTH_CLIENT_SECRET, ADMIN_GITHUB_USERS, ADMIN_SESSION_SECRET (32+ characters) and BASE_URL`);
  }
  const adminController = new AdminController(new AdminLawService(db, () => lawService.invalidateLawOfTheDay()), emailService);
  const adminAuthController = new AdminAuthController();
  const adminUiController = new AdminUiController();

  const router = new Router();

  router.get(/^\/law\/([A-Za-z0-9-]+)\/?$/, (req, res, lawId) => spaController.serveLaw(req, res, lawId));
  router.get(/^\/category\/([^/]+)\/?$/, (req, res, slug) => spaController.serveCategory(req, res, slug));
  // Embeddable law cards and the oEmbed endpoint that points at them (regex routes, so they stay
  // outside the documented /api/v1 contract; the developers page describes them)
  router.get(/^\/embed\/law\/([A-Za-z0-9-]+)\/?$/, (req, res, lawId) => embedController.serveLaw(req, res, lawId));
  router.get(/^\/embed\/law-of-day\/?$/, (req, res) => embedController.serveLawOfDay(req, res));
  router.get(/^\/api\/v1\/oembed\/?$/, (req, res, parsed) => embedController.oembed(req, res, parsed));

  // Daily Law of the Day email: the subscribe call is a regex route like the embed ones, so it stays outside
  // the documented /api/v1 contract; confirm and unsubscribe are the pages the emails link to.
  router.get(/^\/api\/v1\/subscriptions\/token\/?$/, (req, res) => subscriptionController.issueToken(req, res));
  router.post(/^\/api\/v1\/subscriptions\/?$/, (req, res) => subscriptionController.subscribe(req, res));
  // Web Push for the daily Law of the Day (regex routes, outside the documented contract like the email ones)
  router.get(/^\/api\/v1\/push\/public-key\/?$/, (req, res) => pushController.getPublicKey(req, res));
  router.post(/^\/api\/v1\/push\/subscriptions\/?$/, (req, res) => pushController.subscribe(req, res));
  router.delete(/^\/api\/v1\/push\/subscriptions\/?$/, (req, res) => pushController.unsubscribe(req, res));
  // Anonymous daily count of consent bar showings and answers (a regex route, outside the documented contract like the ones above)
  router.post(/^\/api\/v1\/consent-choices\/?$/, (req, res) => consentCountController.record(req, res));
  router.get(/^\/subscription\/confirm\/?$/, (req, res, parsed) => subscriptionController.confirmForm(req, res, parsed));
  router.post(/^\/subscription\/confirm\/?$/, (req, res, parsed) => subscriptionController.confirm(req, res, parsed));
  router.get(/^\/subscription\/unsubscribe\/?$/, (req, res, parsed) => subscriptionController.unsubscribeForm(req, res, parsed));
  router.post(/^\/subscription\/unsubscribe\/?$/, (req, res, parsed) => subscriptionController.unsubscribe(req, res, parsed));

  router.registerPublicRoute('GET', '/api/health', '/api/health', (req, res) => healthController.check(req, res));

  router.registerPublicRoute('GET', '/api/v1/openapi.json', '/api/v1/openapi.json', (_req, res) => {
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'public, max-age=86400',
    });
    res.end(JSON.stringify(OPENAPI_SPEC));
  });

  router.registerPublicRoute('GET', '/api/v1/laws', '/api/v1/laws', (req, res, parsed) => lawController.list(req, res, parsed));
  router.registerPublicRoute('GET', '/api/v1/laws/suggestions', '/api/v1/laws/suggestions', (req, res, parsed) => lawController.suggestions(req, res, parsed));
  router.registerPublicRoute('GET', '/api/v1/laws/duplicates', '/api/v1/laws/duplicates', (req, res, parsed) => lawController.duplicates(req, res, parsed));
  router.registerPublicRoute('GET', '/api/v1/laws/random', '/api/v1/laws/random', (req, res) => lawController.getRandom(req, res));
  router.registerPublicRoute('GET', '/api/v1/laws/:id', '/api/v1/laws/{id}', (req, res, id) => lawController.get(req, res, id));
  router.registerPublicRoute('GET', '/api/v1/laws/:id/related', '/api/v1/laws/{id}/related', (req, res, id) => lawController.getRelated(req, res, id));
  router.registerPublicRoute('POST', '/api/v1/laws', '/api/v1/laws', (req, res) => lawController.submit(req, res));
  router.registerPublicRoute('GET', '/api/v1/law-of-day', '/api/v1/law-of-day', (req, res) => lawController.getLawOfTheDay(req, res));

  router.registerPublicRoute('POST', '/api/v1/laws/:id/source-suggestions', '/api/v1/laws/{id}/source-suggestions', (req, res, id) => lawController.suggestSource(req, res, id));

  router.registerPublicRoute('POST', '/api/v1/laws/:id/vote', '/api/v1/laws/{id}/vote', (req, res, id) => voteController.vote(req, res, Number(id)));
  router.registerPublicRoute('DELETE', '/api/v1/laws/:id/vote', '/api/v1/laws/{id}/vote', (req, res, id) => voteController.removeVote(req, res, Number(id)));

  router.registerPublicRoute('GET', '/api/v1/categories', '/api/v1/categories', (req, res) => categoryController.list(req, res));
  router.registerPublicRoute('GET', '/api/v1/categories/:slug/related', '/api/v1/categories/{slug}/related', (req, res, slug, parsed) => categoryController.related(req, res, slug, parsed));
  router.registerPublicRoute('GET', '/api/v1/categories/:id', '/api/v1/categories/{id}', (req, res, id) => categoryController.get(req, res, Number(id)));

  router.registerPublicRoute('GET', '/api/v1/attributions', '/api/v1/attributions', (req, res) => attributionController.list(req, res));
  router.registerPublicRoute('GET', '/api/v1/submitters', '/api/v1/submitters', (req, res) => attributionController.searchSubmitters(req, res));

  router.registerPublicRoute('GET', '/api/v1/feed.rss', '/api/v1/feed.rss', (req, res) => feedController.getRssFeed(req, res));
  router.registerPublicRoute('GET', '/api/v1/feed.atom', '/api/v1/feed.atom', (req, res) => feedController.getAtomFeed(req, res));

  router.registerPublicRoute('GET', '/api/v1/og/law/:id.png', '/api/v1/og/law/{id}.png', (req, res, id) => ogImageController.getLawImage(req, res, id));

  router.post('/api/v1/admin/laws/:id', (req, res, id) => adminController.update(req, res, id));
  router.post('/api/v1/admin/laws/:id/split', (req, res, id) => adminController.split(req, res, id));
  router.get('/api/v1/admin/auth/github', (req, res) => adminAuthController.login(req, res));
  router.get('/api/v1/admin/auth/github/callback', (req, res, parsed) => adminAuthController.callback(req, res, parsed));
  router.get('/api/v1/admin/auth/session', (req, res) => adminAuthController.session(req, res));
  router.post('/api/v1/admin/auth/logout', (req, res) => adminAuthController.logout(req, res));
  router.get(ADMIN_PAGE_PATH, (req, res) => adminUiController.serve(req, res));
  router.get('/api/v1/admin/ui', (req, res) => adminUiController.serve(req, res));
  router.get('/api/v1/admin/ui/:file', (req, res, file) => adminUiController.serve(req, res, file));
  router.get('/api/v1/admin/laws', (req, res, parsed) => adminController.list(req, res, parsed));

  router.assertPublicApiContract();

  const server = http.createServer(createRequestListener(router));

  return {
    host,
    port,
    server,
  };
}

export function startApiServer() {
  const { host, port, server } = createApiServer();

  // Outside production a port that is already taken is an environment problem on a developer's machine, not a bug:
  // say so and exit, instead of letting it escape as an uncaught exception that Sentry reports as a fatal error. In
  // production a held port means the API is down, so the error is still thrown after the message and reaches Sentry.
  // Any other server error is thrown as an uncaught exception, which Sentry reports too.
  server.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code !== 'EADDRINUSE') {
      throw error;
    }
    console.error(`Port ${port} on ${host} is already in use; stop the process that holds it or set PORT to another port`);
    if (process.env.NODE_ENV === 'production') {
      throw error;
    }
    process.exit(1);
  });

  server.listen(port, host, () => {
    console.log(`Server running at http://${host}:${port}/`);
    /* v8 ignore start -- NODE_ENV is always set; 'development' fallback unreachable in tests/production */
    console.log(`Environment: ${process.env.NODE_ENV || 'development'}`);
    /* v8 ignore stop */
  });

  return server;
}

export function isRunAsMain(): boolean {
  return !!(process.argv[1] && resolve(process.argv[1]) === __filename);
}

if (isRunAsMain()) {
  startApiServer();
}
