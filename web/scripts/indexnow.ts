// Tell IndexNow (Bing, Yandex, Seznam, Naver and the other taking part engines; Google does not) which pages of
// https://murphys-laws.com are new or changed after a production deploy.
//
// How the changed pages are found: the deploy fetches the LIVE sitemap.xml before it overwrites it (that copy is the
// previous deploy, and the production-deploy concurrency group keeps deploys serial) and this script compares it with the
// sitemap of the new build. A page is changed when its <loc> is new or its <lastmod> differs. Every law, category, hub and
// locale entry carries a lastmod taken from real content dates, and the sitemap only lists canonical addresses, so no
// extra state has to be kept anywhere. Hashing the built HTML was rejected: every page names the hashed bundle files, so
// each code deploy would look like a change to all pages.
//
// Known gap: lastmod is a date, so an edit made on the same day as the previous deploy, after it, is not noticed by the
// next deploy of that day. Pages that were deleted are not sent (IndexNow engines find out when they crawl).
//
//   tsx scripts/indexnow.ts --dry-run                    print the URLs the deploy would send, send nothing
//   tsx scripts/indexnow.ts --previous prev.xml          the deploy's form: the new build against the previous sitemap
//   tsx scripts/indexnow.ts --all --sitemap https://murphys-laws.com/sitemap.xml
//                                                        deliberate full resubmit of every URL of a sitemap
//
// Nothing but the host, the key, the key location and URLs is ever sent, and the script never exits non-zero for a
// delivery problem: a failed submission is logged and written to the job summary, never allowed to fail a deploy.
import { appendFileSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { INDEXNOW_KEY } from './indexnow-key.ts';

export const SITE_URL = 'https://murphys-laws.com';
export const INDEXNOW_ENDPOINT = 'https://api.indexnow.org/indexnow';
export const MAX_URLS_PER_REQUEST = 10000;
/** With no previous sitemap to compare with, only this many URLs (the newest) are sent, never the whole site. */
export const FIRST_RUN_CAP = 50;
const DEFAULT_RETRY_WAIT_SECONDS = 10;
const MAX_RETRY_WAIT_SECONDS = 60;
const REQUEST_TIMEOUT_MS = 30000;

export interface SitemapEntry {
  loc: string;
  lastmod?: string;
}

export type FetchLike = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{ status: number; ok: boolean; text(): Promise<string>; headers: { get(name: string): string | null } }>;

function decodeXml(value: string): string {
  return value.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}

/** The <loc> and <lastmod> of each <url> of a sitemap (the xhtml:link alternates inside it are not entries). */
export function parseSitemap(xml: string): SitemapEntry[] {
  const entries: SitemapEntry[] = [];
  for (const block of xml.matchAll(/<url>([\s\S]*?)<\/url>/g)) {
    const loc = /<loc>\s*([^<]+?)\s*<\/loc>/.exec(block[1] as string)?.[1];
    if (!loc) continue;
    const lastmod = /<lastmod>\s*([^<]+?)\s*<\/lastmod>/.exec(block[1] as string)?.[1];
    entries.push({ loc: decodeXml(loc), ...(lastmod ? { lastmod } : {}) });
  }
  return entries;
}

/** Only https://murphys-laws.com addresses, without fragments, and not the numeric /law/<id> addresses that redirect to the slug. */
export function isEligibleUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.origin !== SITE_URL || url.username || url.password || url.hash) return false;
  return !/^\/law\/\d+\/?$/.test(url.pathname);
}

export function eligibleUrls(urls: readonly string[]): string[] {
  return [...new Set(urls.filter(isEligibleUrl))];
}

export interface Selection {
  urls: string[];
  /** 'first-run' when there was no usable previous sitemap, 'diff' for a comparison, 'all' for a deliberate full resubmit. */
  mode: 'first-run' | 'diff' | 'all';
}

export function selectUrls(next: readonly SitemapEntry[], previous: readonly SitemapEntry[] | undefined, options: { all?: boolean } = {}): Selection {
  const eligible = next.filter((entry) => isEligibleUrl(entry.loc));
  if (options.all) return { mode: 'all', urls: eligibleUrls(eligible.map((entry) => entry.loc)) };
  if (!previous || previous.length === 0) {
    // Newest first; the sort is stable, so equal dates keep the sitemap order (home and hubs come first).
    const newest = [...eligible].sort((a, b) => (b.lastmod ?? '').localeCompare(a.lastmod ?? ''));
    return { mode: 'first-run', urls: eligibleUrls(newest.map((entry) => entry.loc)).slice(0, FIRST_RUN_CAP) };
  }
  const before = new Map(previous.map((entry) => [entry.loc, entry.lastmod]));
  const changed = eligible.filter((entry) => !before.has(entry.loc) || before.get(entry.loc) !== entry.lastmod);
  return { mode: 'diff', urls: eligibleUrls(changed.map((entry) => entry.loc)) };
}

export function chunk<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
  return chunks;
}

export interface SubmitResult {
  /** URLs the engines accepted (HTTP 200 or 202). */
  accepted: number;
  /** One line per request: its status, or the error that stopped it. */
  log: string[];
  ok: boolean;
}

export interface SubmitDeps {
  fetch: FetchLike;
  sleep: (ms: number) => Promise<void>;
}

const STATUS_MEANING: Record<number, string> = {
  400: 'invalid format',
  403: 'key not valid: key file not found or key not in the file',
  422: 'URLs do not belong to the host, or the key does not match the URL scheme',
  429: 'too many requests'
};

/** The message of an error with its cause: Node's fetch reports "fetch failed" and keeps the reason (ENOTFOUND, a certificate error) in cause. */
export function describeError(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  return error.cause instanceof Error ? `${error.message}: ${error.cause.message}` : error.message;
}

async function bodyExcerpt(response: { text(): Promise<string> }): Promise<string> {
  try {
    const text = (await response.text()).trim().slice(0, 200);
    return text ? `: ${text}` : '';
  } catch {
    return '';
  }
}

function retryWaitMs(retryAfter: string | null): number {
  const seconds = Number.parseFloat(retryAfter ?? '');
  const wait = seconds >= 0 ? seconds : DEFAULT_RETRY_WAIT_SECONDS;
  return Math.min(wait, MAX_RETRY_WAIT_SECONDS) * 1000;
}

/** POST the URLs in requests of at most 10,000, retrying a 429 once. The body holds only the host, key, key location and URLs. */
export async function submitUrls(urls: readonly string[], deps: SubmitDeps, key: string = INDEXNOW_KEY): Promise<SubmitResult> {
  const result: SubmitResult = { accepted: 0, log: [], ok: true };
  const chunks = chunk(urls, MAX_URLS_PER_REQUEST);
  for (const [index, urlList] of chunks.entries()) {
    const label = `request ${index + 1}/${chunks.length} (${urlList.length} URLs)`;
    const body = JSON.stringify({ host: new URL(SITE_URL).host, key, keyLocation: `${SITE_URL}/${key}.txt`, urlList });
    const send = () => deps.fetch(INDEXNOW_ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' }, body, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    try {
      let response = await send();
      if (response.status === 429) {
        const wait = retryWaitMs(response.headers.get('retry-after'));
        result.log.push(`${label}: HTTP 429, retrying once after ${wait / 1000} s`);
        await deps.sleep(wait);
        response = await send();
      }
      if (response.status === 200 || response.status === 202) {
        result.accepted += urlList.length;
        result.log.push(`${label}: HTTP ${response.status}${response.status === 202 ? ' (received, key validation pending)' : ''}`);
      } else {
        result.ok = false;
        result.log.push(`${label}: HTTP ${response.status} (${STATUS_MEANING[response.status] ?? 'unexpected answer'})${await bodyExcerpt(response)}`);
      }
    } catch (error) {
      result.ok = false;
      result.log.push(`${label}: ${describeError(error)}`);
    }
  }
  return result;
}

/** Is the key file served with the key? Returns the reason when it is not, so a wrong file is not mistaken for a network problem. */
export async function checkKeyFile(fetchFn: FetchLike, key: string = INDEXNOW_KEY): Promise<string | undefined> {
  try {
    const response = await fetchFn(`${SITE_URL}/${key}.txt`, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    if (!response.ok) return `answered HTTP ${response.status}`;
    return (await response.text()).trim() === key ? undefined : 'answered 200 but its content is not the key';
  } catch (error) {
    return `could not be fetched (${describeError(error)})`;
  }
}

export interface CliOptions {
  dryRun: boolean;
  all: boolean;
  sitemap: string;
  previous?: string;
}

const DIST_SITEMAP = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'sitemap.xml');

export function parseArgs(argv: readonly string[]): CliOptions {
  const options: CliOptions = { dryRun: false, all: false, sitemap: DIST_SITEMAP };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--all') options.all = true;
    else if (arg === '--sitemap' || arg === '--previous') {
      const value = argv[++i];
      if (!value) throw new Error(`${arg} needs a value`);
      if (arg === '--sitemap') options.sitemap = value;
      else options.previous = value;
    } else throw new Error(`Unknown option ${arg}. Use --dry-run, --all, --sitemap <file or https URL> or --previous <file>.`);
  }
  return options;
}

export interface MainDeps extends SubmitDeps {
  readFile: (path: string) => string;
  log: (line: string) => void;
  summaryFile?: string;
  appendFile: (path: string, text: string) => void;
}

async function loadSitemap(source: string, deps: MainDeps): Promise<string> {
  if (!/^https?:\/\//.test(source)) return deps.readFile(source);
  const response = await deps.fetch(source, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`${source} answered HTTP ${response.status}`);
  return response.text();
}

/** Returns the process exit code: 0 whatever IndexNow answers, 2 only for a bad command line or an unreadable new sitemap. */
export async function run(argv: readonly string[], deps: MainDeps): Promise<number> {
  const summary: string[] = ['### IndexNow'];
  // A warning is an annotation on the run page as well as a line in the log and the summary: the step stays green
  // (a delivery problem never fails a deploy), so this is the only way a problem shows without opening the log.
  const say = (line: string, warn = false) => {
    deps.log(warn ? `::warning::${line}` : line);
    summary.push(`- ${warn ? '⚠️ ' : ''}${line}`);
  };
  const finish = (code: number) => {
    if (deps.summaryFile) {
      try {
        deps.appendFile(deps.summaryFile, `${summary.join('\n')}\n`);
      } catch (error) {
        deps.log(`::warning::The IndexNow summary could not be written: ${describeError(error)}`);
      }
    }
    return code;
  };
  /** URLs that were not delivered are not offered again by the next deploy (its baseline is the sitemap this deploy publishes). */
  const reportUnsent = (urls: readonly string[]) => {
    say('These URLs are not retried by the next deploy. To send them again, run `npm run indexnow --workspace web -- --all` (see shared/docs/DEPLOYMENT.md).', true);
    deps.log(`Unsent URLs (${urls.length}):`);
    for (const url of urls) deps.log(url);
  };
  let options: CliOptions;
  let next: SitemapEntry[];
  try {
    options = parseArgs(argv);
    next = parseSitemap(await loadSitemap(options.sitemap, deps));
  } catch (error) {
    say(`Not run: ${describeError(error)}`, true);
    return finish(2);
  }
  if (next.length === 0) {
    say(`Not run: ${options.sitemap} lists no URL, so nothing is sent.`, true);
    return finish(2);
  }
  let previous: SitemapEntry[] | undefined;
  if (options.previous && !options.all) {
    try {
      previous = parseSitemap(deps.readFile(options.previous));
      if (previous.length === 0) say('The previous sitemap lists no URL (not a sitemap, or the fetch of the live one returned something else); treating this as a first run.', true);
    } catch (error) {
      say(`The previous sitemap could not be read (${describeError(error)}), most likely the fetch of the live sitemap failed; treating this as a first run.`, true);
    }
  }
  const { urls, mode } = selectUrls(next, previous, { all: options.all });
  say(
    mode === 'all'
      ? `Full resubmit of ${urls.length} URLs.`
      : mode === 'first-run'
        ? `No previous sitemap to compare with: sending only the ${urls.length} newest URLs (cap ${FIRST_RUN_CAP}).`
        : `${urls.length} new or changed URLs against the previous sitemap (${next.length} listed now).`
  );
  if (options.dryRun) {
    say('Dry run: nothing is sent.');
    for (const url of urls) deps.log(url);
    return finish(0);
  }
  if (urls.length === 0) {
    say('Nothing to send.');
    return finish(0);
  }
  const keyProblem = await checkKeyFile(deps.fetch);
  if (keyProblem) {
    say(`Skipped: ${SITE_URL}/${INDEXNOW_KEY}.txt ${keyProblem}, so the engines would refuse the submission.`, true);
    reportUnsent(urls);
    return finish(0);
  }
  const result = await submitUrls(urls, deps);
  for (const line of result.log) say(line);
  if (result.ok) say(`Received by IndexNow: ${result.accepted} URLs.`);
  else {
    say(`Not all received (${result.accepted} of ${urls.length}); the deploy is not affected.`, true);
    reportUnsent(urls);
  }
  return finish(0);
}

/* v8 ignore start -- the process entry point; run() is what the tests drive */
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const exitCode = await run(process.argv.slice(2), {
    fetch: (url, init) => fetch(url, init),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    readFile: (path) => readFileSync(path, 'utf8'),
    appendFile: appendFileSync,
    log: (line) => console.log(line),
    summaryFile: process.env.GITHUB_STEP_SUMMARY
  });
  process.exit(exitCode);
}
/* v8 ignore stop */
