import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { load } from 'js-yaml';
import { describe, expect, it, vi } from 'vitest';
import {
  FIRST_RUN_CAP,
  INDEXNOW_ENDPOINT,
  MAX_URLS_PER_REQUEST,
  SITE_URL,
  chunk,
  eligibleUrls,
  isEligibleUrl,
  checkKeyFile,
  describeError,
  parseArgs,
  parseSitemap,
  run,
  selectUrls,
  submitUrls,
  type FetchLike,
  type MainDeps
} from '../scripts/indexnow.ts';
import { INDEXNOW_KEY } from '../scripts/indexnow-key.ts';

const here = dirname(fileURLToPath(import.meta.url));

interface FakeResponse {
  status: number;
  retryAfter?: string;
  body?: string;
}

function response({ status, retryAfter, body = '' }: FakeResponse) {
  return {
    status,
    ok: status >= 200 && status < 300,
    text: async () => body,
    headers: { get: (name: string) => (name.toLowerCase() === 'retry-after' ? (retryAfter ?? null) : null) }
  };
}

function fakeFetch(...answers: Array<FakeResponse | Error>) {
  const calls: Array<{ url: string; body?: string }> = [];
  const impl: FetchLike = async (url, init) => {
    calls.push({ url, body: init?.body });
    const answer = answers.shift() ?? { status: 200 };
    if (answer instanceof Error) throw answer;
    return response(answer);
  };
  return { impl, calls };
}

const sitemap = (entries: Array<[string, string?]>) =>
  `<?xml version="1.0"?><urlset>${entries
    .map(([loc, lastmod]) => `<url><loc>${loc}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ''}<xhtml:link rel="alternate" hreflang="de" href="${SITE_URL}/de/x"/></url>`)
    .join('')}</urlset>`;

describe('the key', () => {
  it('is a 32-character hex string whose key file is served from the site root with exactly the key', () => {
    expect(INDEXNOW_KEY).toMatch(/^[0-9a-f]{32}$/);
    const file = join(here, '..', 'public', `${INDEXNOW_KEY}.txt`);
    expect(existsSync(file)).toBe(true);
    expect(readFileSync(file, 'utf8')).toBe(`${INDEXNOW_KEY}\n`);
  });
});

describe('parseSitemap', () => {
  it('reads loc and lastmod, decodes entities and ignores xhtml alternates and entries without a loc', () => {
    const xml = `${sitemap([[`${SITE_URL}/a?x=1&amp;y=2`, '2026-01-02'], [`${SITE_URL}/b`]])}<url><lastmod>2026-01-01</lastmod></url>`;
    expect(parseSitemap(xml)).toEqual([{ loc: `${SITE_URL}/a?x=1&y=2`, lastmod: '2026-01-02' }, { loc: `${SITE_URL}/b` }]);
  });

  it('decodes every XML entity', () => {
    expect(parseSitemap('<url><loc>https://murphys-laws.com/&lt;&gt;&quot;&apos;</loc></url>')[0]?.loc).toBe('https://murphys-laws.com/<>"\'');
  });

  it('returns an empty list for text that is not a sitemap', () => {
    expect(parseSitemap('nope')).toEqual([]);
  });
});

describe('isEligibleUrl / eligibleUrls', () => {
  it.each([`${SITE_URL}/`, `${SITE_URL}/de/about`, `${SITE_URL}/law/murphys-law`, `${SITE_URL}/law/abc123`])('accepts %s', (url) => {
    expect(isEligibleUrl(url)).toBe(true);
  });

  it.each([
    'not a url',
    'http://murphys-laws.com/',
    'https://www.murphys-laws.com/',
    'https://evil.example/',
    'https://murphys-laws.com.evil.example/',
    'https://murphys-laws.com:8443/',
    'https://user:pw@murphys-laws.com/',
    'https://murphys-laws.com/#frag',
    `${SITE_URL}/law/123`,
    `${SITE_URL}/law/123/`
  ])('rejects %s', (url) => {
    expect(isEligibleUrl(url)).toBe(false);
  });

  it('drops the rejected ones and deduplicates', () => {
    expect(eligibleUrls([`${SITE_URL}/a`, 'https://evil.example/', `${SITE_URL}/a`, `${SITE_URL}/b`])).toEqual([`${SITE_URL}/a`, `${SITE_URL}/b`]);
  });
});

describe('selectUrls', () => {
  const next = parseSitemap(
    sitemap([
      [`${SITE_URL}/`, '2026-02-01'],
      [`${SITE_URL}/same`, '2026-01-01'],
      [`${SITE_URL}/changed`, '2026-02-01'],
      [`${SITE_URL}/new`, '2026-02-01'],
      [`${SITE_URL}/undated-new`],
      [`${SITE_URL}/law/123`, '2026-02-01'],
      ['https://evil.example/x', '2026-02-01']
    ])
  );

  it('sends the new and the changed URLs, not the unchanged ones', () => {
    const previous = parseSitemap(sitemap([[`${SITE_URL}/`, '2026-02-01'], [`${SITE_URL}/same`, '2026-01-01'], [`${SITE_URL}/changed`, '2026-01-15']]));
    expect(selectUrls(next, previous)).toEqual({ mode: 'diff', urls: [`${SITE_URL}/changed`, `${SITE_URL}/new`, `${SITE_URL}/undated-new`] });
  });

  it('sends a URL whose lastmod appeared or disappeared', () => {
    const previous = parseSitemap(sitemap([[`${SITE_URL}/undated-new`, '2026-01-01'], [`${SITE_URL}/new`]]));
    expect(selectUrls(parseSitemap(sitemap([[`${SITE_URL}/undated-new`], [`${SITE_URL}/new`, '2026-01-01']])), previous).urls).toEqual([`${SITE_URL}/undated-new`, `${SITE_URL}/new`]);
  });

  it('sends nothing when nothing changed', () => {
    expect(selectUrls(next, next).urls).toEqual([]);
  });

  it.each([undefined, []])('caps a first run at the newest URLs (previous: %j)', (previous) => {
    const many = parseSitemap(sitemap(Array.from({ length: FIRST_RUN_CAP + 20 }, (_, i): [string, string] => [`${SITE_URL}/p${i}`, `2026-01-${String((i % 28) + 1).padStart(2, '0')}`])));
    const picked = selectUrls(many, previous);
    expect(picked.mode).toBe('first-run');
    expect(picked.urls).toHaveLength(FIRST_RUN_CAP);
    expect(picked.urls[0]).toBe(`${SITE_URL}/p27`);
  });

  it('keeps the sitemap order for equal and missing dates on a first run', () => {
    expect(selectUrls(next, undefined).urls.slice(0, 3)).toEqual([`${SITE_URL}/`, `${SITE_URL}/changed`, `${SITE_URL}/new`]);
    expect(selectUrls(next, undefined).urls.at(-1)).toBe(`${SITE_URL}/undated-new`);
  });

  it('puts an undated URL after the dated ones on a first run, wherever it is listed', () => {
    const urls = (entries: Array<[string, string?]>) => selectUrls(parseSitemap(sitemap(entries)), undefined).urls;
    expect(urls([[`${SITE_URL}/u`], [`${SITE_URL}/d`, '2026-01-01'], [`${SITE_URL}/v`]])).toEqual([`${SITE_URL}/d`, `${SITE_URL}/u`, `${SITE_URL}/v`]);
    expect(urls([[`${SITE_URL}/d`, '2026-01-01'], [`${SITE_URL}/u`]])).toEqual([`${SITE_URL}/d`, `${SITE_URL}/u`]);
  });

  it('with all, sends every eligible URL, deduplicated', () => {
    const picked = selectUrls([...next, { loc: `${SITE_URL}/same` }], undefined, { all: true });
    expect(picked.mode).toBe('all');
    expect(picked.urls).toEqual([`${SITE_URL}/`, `${SITE_URL}/same`, `${SITE_URL}/changed`, `${SITE_URL}/new`, `${SITE_URL}/undated-new`]);
  });
});

describe('chunk', () => {
  it('splits into pieces of at most the size', () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunk([], 2)).toEqual([]);
  });
});

describe('submitUrls', () => {
  const sleep = vi.fn(async () => {});

  it('posts the host, key, key location and URLs, and nothing else', async () => {
    const { impl, calls } = fakeFetch({ status: 202 });
    const result = await submitUrls([`${SITE_URL}/a`], { fetch: impl, sleep });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(INDEXNOW_ENDPOINT);
    expect(JSON.parse(calls[0]?.body ?? '')).toEqual({ host: 'murphys-laws.com', key: INDEXNOW_KEY, keyLocation: `${SITE_URL}/${INDEXNOW_KEY}.txt`, urlList: [`${SITE_URL}/a`] });
    expect(result).toEqual({ accepted: 1, ok: true, log: ['request 1/1 (1 URLs): HTTP 202 (received, key validation pending)'] });
  });

  it('chunks at 10,000 URLs and counts a 200 as accepted', async () => {
    const urls = Array.from({ length: MAX_URLS_PER_REQUEST + 1 }, (_, i) => `${SITE_URL}/p${i}`);
    const { impl, calls } = fakeFetch({ status: 200 }, { status: 200 });
    const result = await submitUrls(urls, { fetch: impl, sleep });
    expect(calls.map((call) => JSON.parse(call.body ?? '').urlList.length)).toEqual([MAX_URLS_PER_REQUEST, 1]);
    expect(result.accepted).toBe(MAX_URLS_PER_REQUEST + 1);
    expect(result.ok).toBe(true);
  });

  it('reports a rejected request (422) without throwing and goes on with the next one', async () => {
    const urls = Array.from({ length: MAX_URLS_PER_REQUEST + 1 }, (_, i) => `${SITE_URL}/p${i}`);
    const { impl } = fakeFetch({ status: 422 }, { status: 200 });
    const result = await submitUrls(urls, { fetch: impl, sleep });
    expect(result).toMatchObject({ accepted: 1, ok: false });
    expect(result.log[0]).toBe(`request 1/2 (${MAX_URLS_PER_REQUEST} URLs): HTTP 422 (URLs do not belong to the host, or the key does not match the URL scheme)`);
  });

  it('retries a 429 once after the Retry-After seconds, capped at 60', async () => {
    const wait = vi.fn(async () => {});
    const { impl, calls } = fakeFetch({ status: 429, retryAfter: '5' }, { status: 200 });
    expect((await submitUrls([`${SITE_URL}/a`], { fetch: impl, sleep: wait })).ok).toBe(true);
    expect(calls).toHaveLength(2);
    expect(wait).toHaveBeenCalledWith(5000);

    const capped = vi.fn(async () => {});
    await submitUrls([`${SITE_URL}/a`], { fetch: fakeFetch({ status: 429, retryAfter: '9999' }, { status: 200 }).impl, sleep: capped });
    expect(capped).toHaveBeenCalledWith(60000);
  });

  it.each([undefined, 'soon', '-3'])('waits 10 seconds for a 429 with Retry-After %s', async (retryAfter) => {
    const wait = vi.fn(async () => {});
    await submitUrls([`${SITE_URL}/a`], { fetch: fakeFetch({ status: 429, retryAfter }, { status: 200 }).impl, sleep: wait });
    expect(wait).toHaveBeenCalledWith(10000);
  });

  it('adds the start of the answer to a rejection, tolerates an unreadable one, and names an unexpected status', async () => {
    const withBody = await submitUrls([`${SITE_URL}/a`], { fetch: fakeFetch({ status: 403, body: ` bad key ${'x'.repeat(300)}` }).impl, sleep });
    expect(withBody.log[0]).toBe(`request 1/1 (1 URLs): HTTP 403 (key not valid: key file not found or key not in the file): bad key ${'x'.repeat(192)}`);
    const unreadable: FetchLike = async () => ({ ...response({ status: 500 }), text: async () => { throw new Error('closed'); } });
    expect((await submitUrls([`${SITE_URL}/a`], { fetch: unreadable, sleep })).log).toEqual(['request 1/1 (1 URLs): HTTP 500 (unexpected answer)']);
  });

  it('gives up after the one retry', async () => {
    const { impl, calls } = fakeFetch({ status: 429 }, { status: 429 });
    const result = await submitUrls([`${SITE_URL}/a`], { fetch: impl, sleep });
    expect(calls).toHaveLength(2);
    expect(result).toMatchObject({ accepted: 0, ok: false });
  });

  it('records a network error (Error or not) instead of throwing', async () => {
    expect((await submitUrls([`${SITE_URL}/a`], { fetch: fakeFetch(new Error('boom', { cause: new Error('ENOTFOUND') })).impl, sleep })).log).toEqual(['request 1/1 (1 URLs): boom: ENOTFOUND']);
    const odd: FetchLike = async () => {
      throw 'odd';
    };
    expect((await submitUrls([`${SITE_URL}/a`], { fetch: odd, sleep })).log).toEqual(['request 1/1 (1 URLs): odd']);
  });

  it('sends nothing for an empty list', async () => {
    const { impl, calls } = fakeFetch();
    expect(await submitUrls([], { fetch: impl, sleep })).toEqual({ accepted: 0, ok: true, log: [] });
    expect(calls).toHaveLength(0);
  });
});

describe('checkKeyFile', () => {
  it('returns nothing when the key file answers 200 with the key, and the reason otherwise', async () => {
    const good = fakeFetch({ status: 200, body: `${INDEXNOW_KEY}\n` });
    expect(await checkKeyFile(good.impl)).toBeUndefined();
    expect(good.calls[0]?.url).toBe(`${SITE_URL}/${INDEXNOW_KEY}.txt`);
    expect(await checkKeyFile(fakeFetch({ status: 404, body: INDEXNOW_KEY }).impl)).toBe('answered HTTP 404');
    expect(await checkKeyFile(fakeFetch({ status: 200, body: '<html>' }).impl)).toBe('answered 200 but its content is not the key');
    expect(await checkKeyFile(fakeFetch(new Error('down')).impl)).toBe('could not be fetched (down)');
  });
});

describe('describeError', () => {
  it('names the cause of an error, and stringifies anything else', () => {
    expect(describeError(new Error('fetch failed', { cause: new Error('ENOTFOUND') }))).toBe('fetch failed: ENOTFOUND');
    expect(describeError(new Error('plain', { cause: 'text' }))).toBe('plain');
    expect(describeError('odd')).toBe('odd');
  });
});

describe('parseArgs', () => {
  it('reads the options', () => {
    expect(parseArgs(['--dry-run', '--all', '--sitemap', 'a.xml', '--previous', 'b.xml'])).toMatchObject({ dryRun: true, all: true, sitemap: 'a.xml', previous: 'b.xml' });
    expect(parseArgs([])).toMatchObject({ dryRun: false, all: false });
    expect(parseArgs([]).previous).toBeUndefined();
    expect(parseArgs([]).sitemap).toMatch(/dist[\\/]sitemap\.xml$/);
  });

  it('rejects an unknown option and a missing value', () => {
    expect(() => parseArgs(['--nope'])).toThrow('Unknown option --nope');
    expect(() => parseArgs(['--sitemap'])).toThrow('--sitemap needs a value');
  });
});

describe('run', () => {
  const NEXT = sitemap([[`${SITE_URL}/`, '2026-02-01'], [`${SITE_URL}/new`, '2026-02-01']]);
  const PREVIOUS = sitemap([[`${SITE_URL}/`, '2026-02-01']]);

  function setup(files: Record<string, string>, ...answers: Array<FakeResponse | Error>) {
    const net = fakeFetch(...answers);
    const logs: string[] = [];
    const appended: string[] = [];
    const deps: MainDeps = {
      fetch: net.impl,
      sleep: async () => {},
      readFile: (path) => {
        if (!(path in files)) throw new Error(`ENOENT ${path}`);
        return files[path] as string;
      },
      log: (line) => logs.push(line),
      summaryFile: 'summary.md',
      appendFile: (_path, text) => appended.push(text)
    };
    return { deps, net, logs, appended };
  }

  it('submits the diff after checking the key file, and writes the summary', async () => {
    const { deps, net, logs, appended } = setup({ 'n.xml': NEXT, 'p.xml': PREVIOUS }, { status: 200, body: INDEXNOW_KEY }, { status: 202 });
    expect(await run(['--sitemap', 'n.xml', '--previous', 'p.xml'], deps)).toBe(0);
    expect(net.calls.map((call) => call.url)).toEqual([`${SITE_URL}/${INDEXNOW_KEY}.txt`, INDEXNOW_ENDPOINT]);
    expect(JSON.parse(net.calls[1]?.body ?? '').urlList).toEqual([`${SITE_URL}/new`]);
    expect(logs).toContain('Received by IndexNow: 1 URLs.');
    expect(appended[0]).toContain('### IndexNow');
    expect(appended[0]).toContain('- Received by IndexNow: 1 URLs.');
  });

  it('does not fail when the engines refuse, and says so', async () => {
    const { deps, logs } = setup({ 'n.xml': NEXT, 'p.xml': PREVIOUS }, { status: 200, body: INDEXNOW_KEY }, { status: 422 });
    expect(await run(['--sitemap', 'n.xml', '--previous', 'p.xml'], deps)).toBe(0);
    expect(logs.some((line) => line.startsWith('::warning::Not all received (0 of 1)'))).toBe(true);
    expect(logs.at(-1)).toBe(`${SITE_URL}/new`);
    expect(logs).toContain('Unsent URLs (1):');
  });

  it('dry run prints the URLs and sends and fetches nothing', async () => {
    const { deps, net, logs } = setup({ 'n.xml': NEXT, 'p.xml': PREVIOUS });
    expect(await run(['--dry-run', '--sitemap', 'n.xml', '--previous', 'p.xml'], deps)).toBe(0);
    expect(net.calls).toHaveLength(0);
    expect(logs).toContain(`${SITE_URL}/new`);
    expect(logs).toContain('Dry run: nothing is sent.');
  });

  it('caps a first run when the previous sitemap is missing, unreadable or not given', async () => {
    for (const argv of [['--sitemap', 'n.xml', '--previous', 'missing.xml'], ['--sitemap', 'n.xml']]) {
      const { deps, logs } = setup({ 'n.xml': NEXT });
      expect(await run(['--dry-run', ...argv], deps)).toBe(0);
      expect(logs.some((line) => line.includes('No previous sitemap'))).toBe(true);
    }
    const { deps, logs } = setup({ 'n.xml': NEXT });
    await run(['--dry-run', '--sitemap', 'n.xml', '--previous', 'missing.xml'], deps);
    expect(logs.some((line) => line.startsWith('::warning::The previous sitemap could not be read (ENOENT missing.xml)'))).toBe(true);
  });

  it('says so when the previous sitemap lists no URL', async () => {
    const { deps, logs } = setup({ 'n.xml': NEXT, 'p.xml': '<html>blocked</html>' });
    await run(['--dry-run', '--sitemap', 'n.xml', '--previous', 'p.xml'], deps);
    expect(logs.some((line) => line.startsWith('::warning::The previous sitemap lists no URL'))).toBe(true);
  });

  it('does not let an unwritable summary file end the run', async () => {
    const { deps, logs } = setup({ 'n.xml': NEXT });
    deps.appendFile = () => {
      throw new Error('no such directory');
    };
    expect(await run(['--dry-run', '--sitemap', 'n.xml'], deps)).toBe(0);
    expect(logs.at(-1)).toBe('::warning::The IndexNow summary could not be written: no such directory');
  });

  it('--all resubmits the whole sitemap and ignores the previous one, reading a sitemap from an https URL', async () => {
    const { deps, net } = setup({}, { status: 200, body: NEXT }, { status: 200, body: INDEXNOW_KEY }, { status: 200 });
    expect(await run(['--all', '--sitemap', `${SITE_URL}/sitemap.xml`, '--previous', 'p.xml'], deps)).toBe(0);
    expect(JSON.parse(net.calls[2]?.body ?? '').urlList).toEqual([`${SITE_URL}/`, `${SITE_URL}/new`]);
  });

  it('sends nothing when nothing changed', async () => {
    const { deps, net, logs } = setup({ 'n.xml': NEXT, 'p.xml': NEXT });
    expect(await run(['--sitemap', 'n.xml', '--previous', 'p.xml'], deps)).toBe(0);
    expect(net.calls).toHaveLength(0);
    expect(logs).toContain('Nothing to send.');
  });

  it('skips the submission while the key file is not served', async () => {
    const { deps, net, logs } = setup({ 'n.xml': NEXT, 'p.xml': PREVIOUS }, { status: 404 });
    expect(await run(['--sitemap', 'n.xml', '--previous', 'p.xml'], deps)).toBe(0);
    expect(net.calls).toHaveLength(1);
    expect(logs.some((line) => line.startsWith('::warning::Skipped:') && line.includes('answered HTTP 404'))).toBe(true);
    expect(logs).toContain(`${SITE_URL}/new`);
  });

  it('exits 2 for a bad command line, an unreadable new sitemap, an HTTP error or an empty sitemap', async () => {
    expect(await run(['--nope'], setup({}).deps)).toBe(2);
    expect(await run(['--sitemap', 'missing.xml'], setup({}).deps)).toBe(2);
    expect(await run(['--sitemap', `${SITE_URL}/sitemap.xml`], setup({}, { status: 500 }).deps)).toBe(2);
    const empty = setup({ 'e.xml': 'nope' });
    expect(await run(['--sitemap', 'e.xml'], empty.deps)).toBe(2);
    expect(empty.logs.at(-1)).toContain('lists no URL');
  });

  it('works without a summary file', async () => {
    const { deps, appended } = setup({ 'n.xml': NEXT });
    deps.summaryFile = undefined;
    expect(await run(['--dry-run', '--sitemap', 'n.xml'], deps)).toBe(0);
    expect(appended).toEqual([]);
  });

  it('reports a non-Error failure', async () => {
    const { deps, logs } = setup({});
    deps.readFile = () => {
      throw 'plain';
    };
    expect(await run(['--sitemap', 'x.xml'], deps)).toBe(2);
    expect(logs.at(-1)).toBe('::warning::Not run: plain');
  });
});

describe('the deploy workflow', () => {
  const steps = (load(readFileSync(join(here, '..', '..', '.github', 'workflows', 'deploy.yml'), 'utf8')) as { jobs: { deploy: { steps: Array<Record<string, unknown>> } } }).jobs.deploy.steps;
  const index = (name: string) => steps.findIndex((step) => step.name === name);

  it('reads the live sitemap before the deploy replaces it, and submits after the smoke test', () => {
    expect(index('Fetch the live sitemap for IndexNow')).toBeGreaterThan(-1);
    expect(index('Fetch the live sitemap for IndexNow')).toBeLessThan(index('Deploy and restart services'));
    expect(index('Submit the changed URLs to IndexNow')).toBeGreaterThan(index('Smoke test production routes'));
  });

  it('still submits when a step after the rsync failed, comparing the live sitemap with the saved one', () => {
    const step = steps[index('Submit the changed URLs to IndexNow')] as Record<string, unknown>;
    expect(step.if).toContain('!cancelled()');
    expect(step.if).toContain("steps.indexnow_previous.outcome != 'skipped'");
    expect(steps[index('Fetch the live sitemap for IndexNow')]?.id).toBe('indexnow_previous');
    expect(step.run).toContain('--sitemap https://murphys-laws.com/sitemap.xml');
  });

  it('never lets an IndexNow step fail the deploy, and keeps the logic in the script', () => {
    for (const name of ['Fetch the live sitemap for IndexNow', 'Submit the changed URLs to IndexNow']) {
      const step = steps[index(name)] as Record<string, unknown>;
      expect(step['continue-on-error']).toBe(true);
      expect(String(step.run).length).toBeLessThan(400);
    }
    expect(String(steps[index("Submit the changed URLs to IndexNow")]?.run)).toContain('scripts/indexnow.ts');
  });
});
