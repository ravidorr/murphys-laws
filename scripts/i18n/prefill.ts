import { syntaxProblems, tagsFromXml, validateTags } from './inline.ts';
import { glossaryPrompt, type Glossary } from './glossary.ts';
import { BATCH_LOCALES } from './locales.ts';
import { parseFragment } from './xml.ts';
import { buildXliff, parseXliff, type XliffUnit } from './xliff.ts';

export const PREFILL_MODEL = 'claude-sonnet-5-5';
export const DRAFT_STATE = 'needs-review-translation';

/** The one thing prefill needs from a model: a prompt in, text out. Tests pass a mock. */
export interface LlmClient {
  complete(request: { system: string; prompt: string }): Promise<string>;
}

export interface PrefillOptions {
  glossary: Glossary;
  client: LlmClient;
  /** Units per request. */
  batchSize?: number;
  /** Called with the document after every batch, so a stopped run keeps its progress. */
  save?: (xliff: string) => void;
  /** Called with a one-line progress message. */
  log?: (message: string) => void;
  dryRun?: boolean;
}

export interface PrefillReport {
  /** Units already holding a target. */
  skipped: number;
  /** Units given a draft in this run (or, in a dry run, that would be sent). */
  filled: number;
  /** Units the model answered badly (missing, or tags changed); left empty, a re-run retries them. */
  failed: string[];
  batches: number;
  /** The document with the drafts, as XLIFF. */
  xliff: string;
}

interface Pending {
  key: string;
  unit: XliffUnit;
}

function systemPrompt(languageName: string, glossary: Glossary, localeCode: string): string {
  return [
    `You are a professional translator for Murphy's Law Archive, a humorous website about Murphy's Law and its corollaries.`,
    `Translate from English into ${languageName}. Your draft will be post-edited by a professional translator, so favour natural, idiomatic, accurate prose over literal wording, and keep the dry wit of the original.`,
    '',
    'Each unit is a text with XLIFF 1.2 inline tags. Rules:',
    '- Keep every tag (<g>, <ph>, <bpt>, <ept>) with its id and exactly its attributes. Never add, drop or duplicate a tag.',
    '- Do not change the content of <ph>, <bpt> or <ept>; it is code, a placeholder or a URL.',
    '- Move tags to wherever the grammar of the target language needs them. The text inside <g> and between <bpt> and <ept> is translated.',
    '- The output is XML: escape &, < and > in text as &amp;, &lt; and &gt;.',
    '- Translate every word the reader sees: headings, list items, table cells, page titles and meta descriptions.',
    '',
    glossaryPrompt(glossary, localeCode),
    '',
    'Reply with one JSON object only, no other text: its keys are the unit ids you were given and its values are the translated units.',
  ].join('\n');
}

function extractJson(text: string): Record<string, unknown> {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end < start) throw new Error('The model did not answer with a JSON object');
  return JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
}

/** Fills the empty targets of an exported XLIFF document with a machine draft. Idempotent and resumable. */
export async function prefillXliff(xml: string, options: PrefillOptions): Promise<PrefillReport> {
  const doc = parseXliff(xml);
  const locale = BATCH_LOCALES.find((entry) => entry.xliffLanguage.toLowerCase() === doc.targetLanguage.toLowerCase());
  if (!locale) throw new Error(`Unknown target-language "${doc.targetLanguage}"`);
  const batchSize = options.batchSize ?? 25;
  if (!Number.isInteger(batchSize) || batchSize < 1) throw new Error(`The batch size must be a whole number of at least 1, got ${batchSize}`);
  const pending: Pending[] = [];
  let skipped = 0;
  for (const file of doc.files) {
    for (const unit of file.units) {
      if (unit.target.trim() === '') pending.push({ key: `${file.original}#${unit.id}`, unit });
      else skipped += 1;
    }
  }
  const batches: Pending[][] = [];
  for (let at = 0; at < pending.length; at += batchSize) batches.push(pending.slice(at, at + batchSize));
  const report: PrefillReport = { skipped, filled: 0, failed: [], batches: batches.length, xliff: buildXliff(doc) };
  if (options.dryRun) {
    report.filled = pending.length;
    return report;
  }

  const system = systemPrompt(locale.name, options.glossary, locale.code);
  for (const [index, batch] of batches.entries()) {
    const prompt = JSON.stringify(Object.fromEntries(batch.map(({ key, unit }) => [key, unit.source])), null, 2);
    let answer: Record<string, unknown>;
    try {
      answer = extractJson(await options.client.complete({ system, prompt }));
    } catch (error) {
      if (error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 429) throw error;
      for (const { key } of batch) report.failed.push(`${key}: ${(error as Error).message}`);
      options.log?.(`batch ${index + 1}/${batches.length} failed: ${(error as Error).message}`);
      continue;
    }
    for (const { key, unit } of batch) {
      const target = answer[key];
      if (typeof target !== 'string' || target.trim() === '') {
        report.failed.push(`${key}: no translation returned`);
        continue;
      }
      let problems: string[];
      try {
        const source = parseFragment(unit.source);
        const parsed = parseFragment(target);
        problems = [...validateTags(tagsFromXml(source), parsed), ...syntaxProblems(source, parsed)];
      } catch (error) {
        problems = [(error as Error).message];
      }
      if (problems.length > 0) {
        report.failed.push(`${key}: ${problems.join('; ')}`);
        continue;
      }
      unit.target = target.trim();
      unit.state = DRAFT_STATE;
      report.filled += 1;
    }
    report.xliff = buildXliff(doc);
    options.save?.(report.xliff);
    options.log?.(`batch ${index + 1}/${batches.length} done`);
  }
  return report;
}

/** A refused API request; a 4xx other than 429 will not succeed on the next batch, so the run stops. */
export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export interface AnthropicClientOptions {
  apiKey: string;
  model?: string;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  retries?: number;
}

/** A client for the Anthropic Messages API. The key is only ever sent in the `x-api-key` header. */
export function createAnthropicClient(options: AnthropicClientOptions): LlmClient {
  const fetchImpl = options.fetchImpl ?? fetch;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const retries = options.retries ?? 3;
  return {
    async complete({ system, prompt }) {
      for (let attempt = 0; ; attempt += 1) {
        const response = await fetchImpl('https://api.anthropic.com/v1/messages', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-api-key': options.apiKey, 'anthropic-version': '2023-06-01' },
          body: JSON.stringify({ model: options.model ?? PREFILL_MODEL, max_tokens: 16000, system, messages: [{ role: 'user', content: prompt }] }),
        });
        if (response.status === 429 || response.status >= 500) {
          if (attempt < retries) {
            await sleep(2000 * 2 ** attempt);
            continue;
          }
        }
        if (!response.ok) {
          const detail = (await response.text()).split(options.apiKey).join('[redacted]').slice(0, 300);
          throw new ApiError(response.status, `Anthropic API request failed with status ${response.status}${detail ? `: ${detail}` : ''}`);
        }
        const body = (await response.json()) as { content?: { type: string; text?: string }[]; stop_reason?: string };
        if (body.stop_reason === 'max_tokens') throw new Error('The answer was cut off (max_tokens); use a smaller --batch-size');
        const text = (body.content ?? []).filter((block) => block.type === 'text').map((block) => block.text ?? '').join('');
        if (!text) throw new Error('Anthropic API answered with no text');
        return text;
      }
    },
  };
}
