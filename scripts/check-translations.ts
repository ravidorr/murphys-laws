import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkChrome, findStrayChromeFiles, readChromeEnglish, readChromeFiles, CHROME_FILE } from '../shared/i18n/chrome-files.ts';
import { LOCALES } from '../shared/i18n/locales.ts';
import { checkTranslations, readStaleAllowlist, readTranslationFiles, type EnglishPage, type TranslationProblem } from '../shared/i18n/translations.ts';

const rootDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * The English content pages that can be translated: every file of shared/content/ named by a CONTENT_PAGES entry of
 * web/scripts/ssg.ts. The list is read from that file's source so this check never imports the build.
 */
export function readEnglishPages(root: string = rootDirectory): EnglishPage[] {
  const ssg = fs.readFileSync(path.join(root, 'web/scripts/ssg.ts'), 'utf-8');
  const start = ssg.indexOf('const CONTENT_PAGES');
  const end = ssg.indexOf('type ApiFetch');
  if (start < 0 || end < start) throw new Error('web/scripts/ssg.ts: could not find the CONTENT_PAGES block; update readEnglishPages');
  const block = ssg.slice(start, end);
  const pages = [...block.matchAll(/slug:\s*'([^']+)',\s*file:\s*'([^']+)'/g)].map((match) => ({
    slug: match[1]!,
    file: match[2]!,
    raw: fs.readFileSync(path.join(root, 'shared/content', match[2]!), 'utf-8')
  }));
  // An empty list would make every check pass; a refactor of ssg.ts must not do that silently
  if (pages.length === 0) throw new Error('web/scripts/ssg.ts: no CONTENT_PAGES entries found; update readEnglishPages');
  return pages;
}

export function runCheck(root: string = rootDirectory, today: string = new Date().toISOString().slice(0, 10)): TranslationProblem[] {
  const i18nRoot = path.join(root, 'shared/content-i18n');
  const allowlist = readStaleAllowlist(i18nRoot);
  const codes = LOCALES.map((locale) => locale.code);
  const chromeFiles = readChromeFiles(i18nRoot, codes);
  return [
    ...findStrayChromeFiles(i18nRoot, codes).map((file) => ({ file, message: 'is in a directory that is not a known locale (shared/i18n/locales.ts)' })),
    ...checkTranslations(readTranslationFiles(i18nRoot), {
      locales: LOCALES,
      english: readEnglishPages(root),
      allowlist,
      today,
      extraKnown: chromeFiles.filter((entry) => entry.raw !== null).map((entry) => `${entry.dir}/${CHROME_FILE}`)
    }),
    ...checkChrome({ locales: LOCALES, english: readChromeEnglish(i18nRoot), files: chromeFiles, allowlist, today })
  ];
}

export function main(root: string = rootDirectory): number {
  let problems: TranslationProblem[];
  try {
    problems = runCheck(root);
  } catch (error) {
    console.error(`Translation check could not run: ${(error as Error).message}`);
    return 1;
  }
  for (const { file, message } of problems) console.error(`shared/content-i18n/${file}: ${message}`);
  if (problems.length > 0) {
    console.error(`${problems.length} translation problem(s).`);
    return 1;
  }
  console.log('Translations are consistent with the English sources.');
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main();
