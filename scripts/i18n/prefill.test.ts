import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { loadGlossary, type Glossary } from './glossary.ts';
import { ApiError, createAnthropicClient, DRAFT_STATE, PREFILL_MODEL, prefillXliff, type LlmClient } from './prefill.ts';
import { buildXliff, parseXliff, type XliffDocument } from './xliff.ts';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const glossary: Glossary = loadGlossary(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../shared/content-i18n/glossary.yml'));

const doc = (): XliffDocument => ({
  sourceLanguage: 'en',
  targetLanguage: 'es',
  files: [
    {
      original: 'a.md',
      datatype: 'x-markdown',
      props: [],
      skeleton: '[]',
      notes: [],
      units: [
        { id: 'u0001', source: 'Hello <ph id="1" ctype="x-code">`x`</ph>', target: '', state: '', notes: [] },
        { id: 'u0002', source: 'Second', target: '', state: '', notes: [] },
        { id: 'u0003', source: 'Already done', target: 'Ya hecho', state: 'translated', notes: [] },
      ],
    },
  ],
});

/** A mock model that answers from a table, and remembers its requests. */
function mock(answers: (keys: string[]) => Record<string, unknown> | string): LlmClient & { requests: { system: string; prompt: string }[] } {
  const requests: { system: string; prompt: string }[] = [];
  return {
    requests,
    async complete(request) {
      requests.push(request);
      const reply = answers(Object.keys(JSON.parse(request.prompt) as Record<string, string>));
      return typeof reply === 'string' ? reply : `Here you go:\n${JSON.stringify(reply)}`;
    },
  };
}

const good = { 'a.md#u0001': 'Hola <ph id="1" ctype="x-code">`x`</ph>', 'a.md#u0002': 'Segundo' };

describe('prefill', () => {
  it('fills empty targets, marks them needs-review-translation and skips filled units', async () => {
    const client = mock(() => good);
    const report = await prefillXliff(buildXliff(doc()), { glossary, client });
    assert.deepEqual({ filled: report.filled, skipped: report.skipped, failed: report.failed, batches: report.batches }, { filled: 2, skipped: 1, failed: [], batches: 1 });
    const units = parseXliff(report.xliff).files[0]!.units;
    assert.deepEqual(units.map((u) => [u.target, u.state]), [
      ['Hola <ph id="1" ctype="x-code">`x`</ph>', DRAFT_STATE],
      ['Segundo', DRAFT_STATE],
      ['Ya hecho', 'translated'],
    ]);
    assert.deepEqual(Object.keys(JSON.parse(client.requests[0]!.prompt)), ['a.md#u0001', 'a.md#u0002']);
  });

  it('puts the language, the rules and the glossary in the prompt', async () => {
    const client = mock(() => good);
    await prefillXliff(buildXliff(doc()), { glossary, client });
    const { system } = client.requests[0]!;
    assert.match(system, /into Spanish/);
    assert.match(system, /Ley de Murphy/);
    assert.match(system, /Project MX981/);
    assert.match(system, /Never add, drop or duplicate a tag/);
  });

  it('is idempotent: a second run makes no request', async () => {
    const first = await prefillXliff(buildXliff(doc()), { glossary, client: mock(() => good) });
    const client = mock(() => good);
    const second = await prefillXliff(first.xliff, { glossary, client });
    assert.equal(client.requests.length, 0);
    assert.equal(second.filled, 0);
    assert.equal(second.skipped, 3);
    assert.equal(second.xliff, first.xliff);
  });

  it('batches, saves after every batch and logs progress', async () => {
    const saves: string[] = [];
    const logs: string[] = [];
    const client = mock((keys) => Object.fromEntries(keys.map((key) => [key, 'T'])));
    const report = await prefillXliff(buildXliff(doc()), { glossary, client, batchSize: 1, save: (xliff) => saves.push(xliff), log: (line) => logs.push(line) });
    assert.equal(report.batches, 2);
    assert.equal(client.requests.length, 2);
    assert.equal(saves.length, 2);
    assert.equal(parseXliff(saves[0]!).files[0]!.units[1]!.target, '');
    assert.deepEqual(logs, ['batch 1/2 done', 'batch 2/2 done']);
  });

  it('resumes after a failure with the progress already saved', async () => {
    let saved = buildXliff(doc());
    let calls = 0;
    const flaky: LlmClient = {
      async complete(request) {
        calls += 1;
        if (calls === 2) throw new Error('network down');
        return request.prompt;
      },
    };
    const first = await prefillXliff(saved, { glossary, client: flaky, batchSize: 1, save: (xliff) => { saved = xliff; } });
    assert.match(first.failed.join('|'), /network down/);
    assert.equal(first.filled, 1);
    const retry = mock((keys) => Object.fromEntries(keys.map((key) => [key, 'T2'])));
    const report = await prefillXliff(saved, { glossary, client: retry, batchSize: 1 });
    assert.equal(retry.requests.length, 1);
    assert.equal(report.skipped, 2);
    assert.equal(report.filled, 1);
  });

  it('leaves a unit empty when the model drops a tag, is silent, or answers badly', async () => {
    const report = await prefillXliff(buildXliff(doc()), { glossary, client: mock(() => ({ 'a.md#u0001': 'Hola sin etiqueta' })) });
    assert.equal(report.filled, 0);
    assert.match(report.failed.join('|'), /a\.md#u0001: missing tag id="1"/);
    assert.match(report.failed.join('|'), /a\.md#u0002: no translation returned/);
    const empty = await prefillXliff(buildXliff(doc()), { glossary, client: mock(() => ({ 'a.md#u0001': '  ', 'a.md#u0002': 7 })) });
    assert.equal(empty.failed.length, 2);
    const broken = await prefillXliff(buildXliff(doc()), { glossary, client: mock(() => ({ 'a.md#u0001': 'Hola <g>', 'a.md#u0002': 'ok' })) });
    assert.match(broken.failed[0]!, /Malformed XML/);
    assert.equal(broken.filled, 1);
    assert.equal(parseXliff(broken.xliff).files[0]!.units[0]!.target, '');
  });

  it('fails clearly when the model does not answer with JSON', async () => {
    const logs: string[] = [];
    const prose = await prefillXliff(buildXliff(doc()), { glossary, client: mock(() => 'sorry, no'), log: (line) => logs.push(line) });
    assert.match(logs[0]!, /batch 1\/1 failed/);
    assert.equal(prose.filled, 0);
    assert.match(prose.failed.join('|'), /a\.md#u0001: The model did not answer with a JSON object/);
    const broken = await prefillXliff(buildXliff(doc()), { glossary, client: mock(() => '{ nope }') });
    assert.equal(broken.failed.length, 2);
    const array = await prefillXliff(buildXliff(doc()), { glossary, client: mock(() => '[1]') });
    assert.match(array.failed.join('|'), /did not answer with a JSON object/);
    await assert.rejects(prefillXliff(buildXliff(doc()), { glossary, client: mock(() => good), batchSize: 0 }), /batch size/);
  });

  it('stops at once when the API refuses the request for good, but carries on after a server error', async () => {
    let calls = 0;
    const rejected: LlmClient = { async complete() { calls += 1; throw new ApiError(401, 'invalid x-api-key'); } };
    await assert.rejects(prefillXliff(buildXliff(doc()), { glossary, client: rejected, batchSize: 1 }), /invalid x-api-key/);
    assert.equal(calls, 1);
    const busy: LlmClient = { async complete() { calls += 1; throw new ApiError(429, 'slow down'); } };
    const report = await prefillXliff(buildXliff(doc()), { glossary, client: busy, batchSize: 1 });
    assert.equal(report.failed.length, 2);
  });

  it('leaves a draft empty when it adds markup the source does not have', async () => {
    const report = await prefillXliff(buildXliff(doc()), { glossary, client: mock(() => ({ 'a.md#u0001': 'Hola <g id="1">x</g>', 'a.md#u0002': 'ok &lt;img src=x&gt;' })) });
    assert.match(report.failed.join('|'), /adds a "<"/);
  });

  it('makes no request in a dry run', async () => {
    const client = mock(() => good);
    const saved: string[] = [];
    const report = await prefillXliff(buildXliff(doc()), { glossary, client, dryRun: true, save: (x) => saved.push(x) });
    assert.equal(client.requests.length, 0);
    assert.deepEqual(saved, []);
    assert.deepEqual({ filled: report.filled, skipped: report.skipped, batches: report.batches }, { filled: 2, skipped: 1, batches: 1 });
    assert.equal(parseXliff(report.xliff).files[0]!.units[0]!.target, '');
  });

  it('rejects an unknown target language', async () => {
    await assert.rejects(prefillXliff(buildXliff({ ...doc(), targetLanguage: 'xx' }), { glossary, client: mock(() => good) }), /Unknown target-language "xx"/);
  });
});

describe('createAnthropicClient', () => {
  const reply = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status });

  it('posts to the Messages API with the key only in the x-api-key header', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const client = createAnthropicClient({
      apiKey: 'sk-test-secret',
      fetchImpl: (async (url: string, init: RequestInit) => {
        calls.push({ url, init });
        return reply(200, { content: [{ type: 'text', text: '{"a":"b"}' }, { type: 'tool_use' }, { type: 'text' }] });
      }) as typeof fetch,
    });
    assert.equal(await client.complete({ system: 'S', prompt: 'P' }), '{"a":"b"}');
    const { url, init } = calls[0]!;
    assert.equal(url, 'https://api.anthropic.com/v1/messages');
    assert.equal((init.headers as Record<string, string>)['x-api-key'], 'sk-test-secret');
    const body = JSON.parse(init.body as string) as { model: string; system: string; messages: { content: string }[] };
    assert.equal(body.model, PREFILL_MODEL);
    assert.equal(PREFILL_MODEL, 'claude-sonnet-5-5');
    assert.equal(body.system, 'S');
    assert.equal(body.messages[0]!.content, 'P');
    assert.doesNotMatch(init.body as string, /sk-test-secret/);
  });

  it('retries rate limits and server errors with a pause, then gives up without leaking the key', async () => {
    const sleeps: number[] = [];
    let attempts = 0;
    const client = createAnthropicClient({
      apiKey: 'sk-test-secret',
      retries: 2,
      model: 'other-model',
      sleep: async (ms) => { sleeps.push(ms); },
      fetchImpl: (async () => {
        attempts += 1;
        return attempts < 3 ? reply(attempts === 1 ? 429 : 529, {}) : reply(200, { content: [{ type: 'text', text: 'ok' }] });
      }) as typeof fetch,
    });
    assert.equal(await client.complete({ system: '', prompt: '' }), 'ok');
    assert.deepEqual(sleeps, [2000, 4000]);

    const failing = createAnthropicClient({ apiKey: 'sk-test-secret', retries: 1, sleep: async () => {}, fetchImpl: (async () => reply(500, { error: 'sk-test-secret' })) as typeof fetch });
    await assert.rejects(failing.complete({ system: '', prompt: '' }), (error: Error) => error.message === 'Anthropic API request failed with status 500: {"error":"[redacted]"}');
    const unauthorized = createAnthropicClient({ apiKey: 'k', fetchImpl: (async () => reply(401, {})) as typeof fetch });
    await assert.rejects(unauthorized.complete({ system: '', prompt: '' }), /status 401/);
  });

  it('explains a cut-off answer and puts the API error body in the message', async () => {
    const cut = createAnthropicClient({ apiKey: 'k', fetchImpl: (async () => reply(200, { content: [{ type: 'text', text: '{}' }], stop_reason: 'max_tokens' })) as typeof fetch });
    await assert.rejects(cut.complete({ system: '', prompt: '' }), /cut off.*--batch-size/);
    const bad = createAnthropicClient({ apiKey: 'k', fetchImpl: (async () => reply(400, { error: 'bad model' })) as typeof fetch });
    await assert.rejects(bad.complete({ system: '', prompt: '' }), /status 400: .*bad model/);
    const silent = createAnthropicClient({ apiKey: 'k', retries: 0, fetchImpl: (async () => new Response('', { status: 502 })) as typeof fetch });
    await assert.rejects(silent.complete({ system: '', prompt: '' }), (error: Error) => error.message === 'Anthropic API request failed with status 502');
  });

  it('fails when the answer has no text', async () => {
    const empty = createAnthropicClient({ apiKey: 'k', fetchImpl: (async () => reply(200, {})) as typeof fetch });
    await assert.rejects(empty.complete({ system: '', prompt: '' }), /no text/);
  });

  it('defaults to the global fetch and a real timer', async () => {
    const original = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = (async () => { calls += 1; return calls === 1 ? reply(503, {}) : reply(200, { content: [{ type: 'text', text: 'x' }] }); }) as typeof fetch;
    const realSetTimeout = globalThis.setTimeout;
    globalThis.setTimeout = ((fn: () => void) => realSetTimeout(fn, 0)) as typeof setTimeout;
    try {
      assert.equal(await createAnthropicClient({ apiKey: 'k' }).complete({ system: '', prompt: '' }), 'x');
    } finally {
      globalThis.fetch = original;
      globalThis.setTimeout = realSetTimeout;
    }
  });
});
