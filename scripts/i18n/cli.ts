import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { writeFileAtomic } from './fs.ts';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { exportXliff, readChromeStrings } from './export.ts';
import { glossaryCsv, loadGlossary } from './glossary.ts';
import { importXliff } from './import.ts';
import { BATCH_LOCALES, findLocale } from './locales.ts';
import { createAnthropicClient, prefillXliff } from './prefill.ts';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const defaults = {
  contentDir: path.join(repoRoot, 'shared/content'),
  i18nDir: path.join(repoRoot, 'shared/content-i18n'),
  batchDir: path.join(repoRoot, 'i18n-batch'),
};

export interface CliIo {
  out: (line: string) => void;
  err: (line: string) => void;
  env: Record<string, string | undefined>;
  /** Overrides the repository folders (tests). */
  paths?: Partial<typeof defaults>;
  /** Replaces the Anthropic client (tests). */
  createClient?: typeof createAnthropicClient;
}

const USAGE = `Usage: i18n <command> [options]
  export           [--out i18n-batch] [--locale es,id] [--chrome path/to/chrome.en.json]
  prefill          [--dir i18n-batch] [--locale es,id] [--batch-size 25] [--dry-run]   (needs ANTHROPIC_API_KEY)
  import           <file.xlf>... [--allow-stale] [--reviewed-by name] [--reviewed-on YYYY-MM-DD] [--translated-by name]
  glossary-export  [--out i18n-batch/glossary.csv]`;

function localeList(value: string | undefined): string[] {
  const codes = value ? value.split(',').map((code) => code.trim()) : BATCH_LOCALES.map((locale) => locale.code);
  for (const code of codes) findLocale(code);
  return codes;
}

/**
 * Runs one command and returns the process exit code: 0 on success, 1 when a page is refused or stale, a prefill unit
 * failed, or the usage is wrong. Errors it throws (malformed XLIFF, unknown locale) are turned into exit 1 by `main.ts`.
 */
export async function run(argv: string[], io: CliIo): Promise<number> {
  const [command, ...rest] = argv;
  const dirs = { ...defaults, ...io.paths };
  const { values, positionals } = parseArgs({
    args: rest,
    allowPositionals: true,
    options: {
      out: { type: 'string' },
      dir: { type: 'string' },
      locale: { type: 'string' },
      chrome: { type: 'string' },
      'batch-size': { type: 'string' },
      'dry-run': { type: 'boolean' },
      'allow-stale': { type: 'boolean' },
      'reviewed-by': { type: 'string' },
      'reviewed-on': { type: 'string' },
      'translated-by': { type: 'string' },
    },
  });

  if (command === 'export') {
    const chromePath = values.chrome ?? path.join(dirs.i18nDir, 'chrome.en.json');
    const chrome = readChromeStrings(chromePath);
    io.out(chrome ? `Including the chrome strings from ${chromePath}` : `No chrome strings at ${chromePath}: exporting pages only`);
    for (const file of exportXliff({ contentDir: dirs.contentDir, chrome }, values.out ?? dirs.batchDir, localeList(values.locale))) {
      io.out(`wrote ${file}`);
    }
    return 0;
  }

  if (command === 'prefill') {
    const dryRun = values['dry-run'] === true;
    const apiKey = io.env.ANTHROPIC_API_KEY;
    if (!dryRun && !apiKey) {
      io.err('ANTHROPIC_API_KEY is not set');
      return 1;
    }
    const glossary = loadGlossary(path.join(dirs.i18nDir, 'glossary.yml'));
    const client = (io.createClient ?? createAnthropicClient)({ apiKey: apiKey ?? '' });
    const dir = values.dir ?? dirs.batchDir;
    const batchSize = values['batch-size'] ? Number(values['batch-size']) : undefined;
    let failed = 0;
    for (const code of localeList(values.locale)) {
      const file = path.join(dir, `${code}.xlf`);
      if (!existsSync(file)) {
        io.err(`${code}: ${file} not found (run export first)`);
        failed += 1;
        continue;
      }
      const report = await prefillXliff(readFileSync(file, 'utf8'), {
        glossary,
        client,
        dryRun,
        batchSize,
        save: (xliff) => writeFileAtomic(file, xliff),
        log: (message) => io.out(`${code}: ${message}`),
      });
      io.out(`${code}: ${dryRun ? 'would draft' : 'drafted'} ${report.filled} unit(s) in ${report.batches} batch(es), ${report.skipped} already filled, ${report.failed.length} failed`);
      for (const line of report.failed) io.err(`${code}: ${line}`);
      failed += report.failed.length;
    }
    return failed > 0 ? 1 : 0;
  }

  if (command === 'import') {
    if (positionals.length === 0) {
      io.err('import needs at least one .xlf file');
      return 1;
    }
    const chromeEnglish = readChromeStrings(path.join(dirs.i18nDir, 'chrome.en.json'));
    if (!chromeEnglish) io.out('No chrome.en.json: returned chrome strings are not checked for completeness');
    let exit = 0;
    for (const file of positionals) {
      const report = importXliff(readFileSync(file, 'utf8'), {
        outDir: dirs.i18nDir,
        contentDir: dirs.contentDir,
        translatedBy: values['translated-by'] ?? 'translation service',
        reviewedBy: values['reviewed-by'] ?? 'pending',
        reviewedOn: values['reviewed-on'] ?? '',
        chromeEnglish: chromeEnglish ?? undefined,
        allowStale: values['allow-stale'] === true,
      });
      if (!chromeEnglish && report.written.some((written) => path.basename(written) === 'chrome.json')) {
        exit = 1;
        io.err(`${report.locale}: the chrome strings were written without chrome.en.json, so nothing checked them: restore shared/content-i18n/chrome.en.json and import again`);
      }
      io.out(`${report.locale}: wrote ${report.written.length} file(s), refused ${report.refused.length}`);
      for (const warning of report.warnings) io.out(`WARNING ${report.locale}: ${warning}`);
      if (report.unconfirmed > 0) io.out(`${report.locale}: ${report.unconfirmed} unit(s) are still at needs-review-translation`);
      for (const refusal of report.refused) {
        exit = 1;
        io.err(`${report.locale}: refused ${refusal.file}`);
        for (const reason of refusal.reasons) io.err(`  - ${reason}`);
      }
      for (const stale of report.stale) {
        if (values['allow-stale'] !== true) exit = 1;
        io.err(`${report.locale}: ${values['allow-stale'] === true ? 'WARNING' : 'ERROR'} English ${stale.file} ${stale.reason}${values['allow-stale'] === true ? '' : ' (use --allow-stale to accept)'}`);
      }
    }
    return exit;
  }

  if (command === 'glossary-export') {
    const target = values.out ?? path.join(dirs.batchDir, 'glossary.csv');
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileAtomic(target, glossaryCsv(loadGlossary(path.join(dirs.i18nDir, 'glossary.yml'))));
    io.out(`wrote ${target}`);
    return 0;
  }

  io.err(USAGE);
  return command === 'help' ? 0 : 1;
}
