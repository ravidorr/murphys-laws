/**
 * The daily report's visitor counts, from the nginx access log alone, so they hold when analytics is declined or
 * blocked. A browser visitor is an address and User-Agent pair that loaded a page and fetched the app's JavaScript
 * bundle: most scrapers that send a browser User-Agent never fetch it. Only totals leave this module, never an address.
 */
import { readFileSync } from 'node:fs';

/** How a visit arrived, judged by the referrer of the visitor's first page load of the day. */
export type ReferrerClass = 'Direct or not sent' | 'Search' | 'AI assistant' | 'Social' | 'This site' | 'Other site';

export interface VisitorStats {
  visitors: number;
  pageLoads: number;
  referrers: Array<{ name: ReferrerClass; visitors: number }>;
  landingPages: Array<{ path: string; visitors: number }>;
}

const LANDING_PAGE_ROWS = 10;
const LANDING_PATH_MAX_LENGTH = 80;
const LOG_LINE = /^(\S+) \S+ \S+ (\[[^\]]+\]) "([A-Z]+) (\S+)[^"]*" (\d{3}) \S+ "([^"]*)" "([^"]*)"/;
// The module bundle and the one old browsers get instead, both with Vite's 8-character content hash.
const APP_BUNDLE = /^\/assets\/index(-legacy)?-[A-Za-z0-9_-]{8}\.js$/;
// Includes the crawlers and tools that run JavaScript without calling themselves a bot.
const BOT_AGENT = /bot|crawler|spider|headless|lighthouse|mediapartners|googleother|inspectiontool|externalagent|externalfetcher|externalhit|proximic/i;
// Pages the server renders itself: they are not the app.
const NOT_APP_PAGE = /^\/(api|admin|embed|subscription)(\/|$)/;
// The service worker downloads pages to cache them. Its requests are not page loads the visitor made.
const SERVICE_WORKER_REFERRER = /^https:\/\/(www\.)?murphys-laws\.com\/sw\.js$/;

const OWN_HOST = /^(www\.)?murphys-laws\.com$/;
// AI assistants are tested before search engines: gemini.google.com would pass for Google.
const AI_HOST = /(^|\.)(chatgpt\.com|chat\.openai\.com|perplexity\.ai|claude\.ai|gemini\.google\.com|copilot\.microsoft\.com)$/;
// Google's web search and its Android search app only: mail.google.com or the Gmail app are not searches.
const SEARCH_HOST =
  /^(www\.)?google\.(com?\.)?[a-z]{2,3}$|^com\.google\.android\.googlequicksearchbox$|(^|\.)(bing\.com|duckduckgo\.com|search\.yahoo\.com|yandex\.(ru|com)|ecosia\.org|search\.brave\.com|baidu\.com|startpage\.com|qwant\.com)$/;
const SOCIAL_HOST =
  /(^|\.)(facebook\.com|instagram\.com|t\.co|twitter\.com|x\.com|reddit\.com|linkedin\.com|lnkd\.in|youtube\.com|whatsapp\.com|pinterest\.com|t\.me|news\.ycombinator\.com)$/;

export function classifyReferrer(referrer: string): ReferrerClass {
  if (referrer === '' || referrer === '-') return 'Direct or not sent';
  let host: string;
  try {
    host = new URL(referrer).hostname.toLowerCase();
  } catch {
    return 'Other site';
  }
  if (OWN_HOST.test(host)) return 'This site';
  if (AI_HOST.test(host)) return 'AI assistant';
  if (SEARCH_HOST.test(host)) return 'Search';
  if (SOCIAL_HOST.test(host)) return 'Social';
  return 'Other site';
}

/** A page of the app: not a server-rendered one, and no file extension on the last path segment. */
function isPagePath(path: string): boolean {
  return path.startsWith('/') && !NOT_APP_PAGE.test(path) && !/\.[^/]*$/.test(path);
}

function ranked<Name extends string>(names: Name[]): Array<[Name, number]> {
  const counts = new Map<Name, number>();
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

/** Counts the visitors among the lines stamped with `dayPrefix` (`[25/Nov/2026:`). Lines must be in time order. */
export function summarizeVisitors(logText: string, dayPrefix: string): VisitorStats {
  const browsers = new Set<string>();
  const pages = new Map<string, { loads: number; landing: string; referrer: string }>();

  for (const line of logText.split('\n')) {
    const match = LOG_LINE.exec(line);
    if (!match) continue;
    const [, address, time, method, url, status, referrer, agent] = match as unknown as string[];
    if (!time!.startsWith(dayPrefix) || method !== 'GET' || !/^(2\d\d|304)$/.test(status!)) continue;
    if (BOT_AGENT.test(agent!) || SERVICE_WORKER_REFERRER.test(referrer!)) continue;
    const path = url!.replace(/[?#].*$/, '');
    const visitor = `${address} ${agent}`;
    if (APP_BUNDLE.test(path)) {
      browsers.add(visitor);
    } else if (isPagePath(path)) {
      const seen = pages.get(visitor);
      if (seen) seen.loads += 1;
      else pages.set(visitor, { loads: 1, landing: path, referrer: referrer! });
    }
  }

  // The bundle is requested after the page, so visitors are only known once every line has been read.
  const visits = [...browsers].flatMap((visitor) => pages.get(visitor) ?? []);
  return {
    visitors: visits.length,
    pageLoads: visits.reduce((sum, visit) => sum + visit.loads, 0),
    referrers: ranked(visits.map((visit) => classifyReferrer(visit.referrer))).map(([name, visitors]) => ({ name, visitors })),
    landingPages: ranked(visits.map((visit) => visit.landing.slice(0, LANDING_PATH_MAX_LENGTH)))
      .slice(0, LANDING_PAGE_ROWS)
      .map(([path, visitors]) => ({ path, visitors })),
  };
}

/**
 * Reads the access log's first rotation (`.1`) and then the log itself and counts one day. Either may be missing;
 * any other read failure throws, as does finding no line of that day, so a gap never reads as zero visitors.
 */
export function readVisitorStats(accessLog: string, dayPrefix: string): VisitorStats {
  const dayLines: string[] = [];
  for (const file of [`${accessLog}.1`, accessLog]) {
    let text: string;
    try {
      text = readFileSync(file, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw error;
    }
    // Only the day's lines are kept, to hold as little of two days of log as possible.
    for (const line of text.split('\n')) {
      if (line.includes(dayPrefix)) dayLines.push(line);
    }
  }
  if (dayLines.length === 0) {
    throw new Error(`no lines of ${dayPrefix} in ${accessLog} or ${accessLog}.1`);
  }
  return summarizeVisitors(dayLines.join('\n'), dayPrefix);
}
