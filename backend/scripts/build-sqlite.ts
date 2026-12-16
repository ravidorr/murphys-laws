#!/usr/bin/env node
import fs from 'node:fs/promises';
import { existsSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';
import { execFileSync } from 'node:child_process';
import { assignPublishedLawSlugs } from '../src/utils/law-slug.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const SOURCE_DIR = path.join(ROOT, '../shared/data/murphys-laws');
const DB_PATH = path.join(ROOT, 'murphys.db');

// The source archive predates the canonical public URLs. Keep fresh database
// builds aligned with the category slugs served by production and emitted by
// SSG, while retaining the original source filenames.
const CATEGORY_SLUG_ALIASES: Record<string, string> = {
  'murphys-cars-4x4-laws': 'murphys-4x4-car-laws',
  'murphys-cars-open-road-laws': 'murphys-law-of-the-open-road',
  'murphys-computers-laws': 'murphys-computer-laws',
  'murphys-cowboy-action-shooting-laws': 'murphys-cowboy-action-shooting-cas-laws',
  'murphys-helicopters-war-laws': 'murphys-helicopters-warfare-laws',
  'murphys-marine-corp-laws': 'murphys-marine-corps-laws',
  'murphys-mechanics-laws': 'murphys-laws-of-mechanics',
  'murphys-repairmen-laws': 'murphys-repairmans-laws',
  'murphys-tanks-war-laws': 'murphys-tank-warfare-laws',
};

export interface Attribution {
  name: string;
  contact_type: string;
  contact_value: string;
  source_fragment: string;
  note?: string;
}

export interface ParseAttributionsResult {
  cleanText: string;
  attributions: Attribution[];
}

function slugify(s: string): string {
  return String(s)
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-');
}

export function canonicalCategorySlug(slug: string): string {
  return CATEGORY_SLUG_ALIASES[slug] ?? slug;
}

async function listMarkdownFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  async function walk(d: string): Promise<void> {
    const entries = await fs.readdir(d, { withFileTypes: true });
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) await walk(p);
      else if (e.isFile() && p.endsWith('.md')) out.push(p);
    }
  }
  await walk(dir);
  return out.sort();
}

/**
 * Matches an email address anywhere in a string. The domain needs a dot, so `mother@#?!&*` is not one.
 * (`web/scripts/ssg.ts` has its own pattern for generated HTML, and migration 022 a GLOB form of it.)
 */
const EMAIL_ADDRESS_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
const ANONYMOUS_NAME = 'Anonymous';

function containsEmailAddress(value: string): boolean {
  // The shared pattern has the `g` flag, whose `lastIndex` would make a reused `.test` flaky: use a fresh copy.
  return new RegExp(EMAIL_ADDRESS_PATTERN.source).test(value);
}

/** Replace every email address in a string with the anonymous label. */
function maskEmailAddresses(value: string): string {
  return value.replace(EMAIL_ADDRESS_PATTERN, ANONYMOUS_NAME);
}

/** Link text is shown to the public, so an address used as link text is masked. */
function publicLinkText(linkText: string): string {
  return maskEmailAddresses(linkText);
}

/** The attribution name: drops the leading "by " that some archive lines put inside the link (`[by Name](...)`). */
function attributionName(linkText: string): string {
  return publicLinkText(linkText.replace(/^by(?:\s+|$)/, '').trim()) || ANONYMOUS_NAME;
}

/**
 * "Title: body" splitter shared by laws and their sub-bullets. The separator is a colon that is not a time: "4:30" has a
 * digit on both sides of its colon and stays in the text, so "...after 4:30 p.m. on Friday." is not cut after the 4.
 */
const LABEL_SEPARATOR = /^((?:[^:]|(?<=\d):(?=\d)){3,}?)\s*(?:(?<!\d):|:(?!\d))\s*(.+)$/;

/** Splits a sub-bullet into its "Label: rest"; a text with no separator has no label and is all rest. */
export function splitLabel(text: string): { label: string | null; rest: string } {
  const m = LABEL_SEPARATOR.exec(text);
  return m ? { label: m[1].trim(), rest: m[2].trim() } : { label: null, rest: text };
}

/** Splits a law's text into an optional title and its body; a text with no real "Title:" prefix is all body. */
export function splitTitleAndBody(cleanText: string): { title: string | null; body: string } {
  const { label: possibleTitle, rest } = splitLabel(cleanText);
  if (possibleTitle === null) return { title: null, body: cleanText };
  if (
    /corollary/i.test(possibleTitle) ||
    /(murphy|cole|law|rule|principle|theory|paradox)\b/i.test(possibleTitle) ||
    possibleTitle.length > 12
  ) {
    return { title: possibleTitle, body: rest };
  }
  return { title: null, body: cleanText };
}

/**
 * Remove contact fragments that survive the link pass: a truncated `[Name](mailto...` at the very end of the text
 * (its closing parenthesis was lost; the link text stays, the target goes), a leftover `mailto:` target and any
 * bare address.
 */
function stripContactFragments(text: string): string {
  return maskEmailAddresses(
    text
      .replace(/\[([^\]]*)\]\(mailto[^)]*$/i, (_match, linkText: string) => publicLinkText(linkText))
      .replace(/mailto:\S*/gi, '')
  ).trim();
}

export function parseAttributions(text: string): ParseAttributionsResult {
  const attrs: Attribution[] = [];
  const linkRegex = /\[([^\]]+)\]\(([^)]+)\)/gs;
  const matches = [...text.matchAll(linkRegex)];

  for (const m of matches) {
    const name = m[1].trim();
    const contactValue = m[2].trim();
    if (!name || !contactValue) continue;

    let contactType = 'url';
    if (contactValue.startsWith('mailto:')) {
      contactType = 'email';
    } else if (!/^https?:\/\//i.test(contactValue)) {
      contactType = 'text';
    }

    let actualContact = contactType === 'email'
      ? contactValue.replace(/^mailto:\s*/i, '').trim()
      : contactValue;

    // `[name@host](http://name@host)`: the target is the address with a scheme, so record it as an email.
    const schemeAddress = /^https?:\/\/([^/\s]+@[^/\s]+)$/i.exec(actualContact);
    if (contactType === 'url' && schemeAddress && containsEmailAddress(schemeAddress[1])) {
      contactType = 'email';
      actualContact = schemeAddress[1];
    }

    attrs.push({
      // The contact value keeps the address (it is not public); the name must not be one.
      name: attributionName(name),
      contact_type: contactType,
      contact_value: actualContact,
      source_fragment: m[0],
    });
  }

  const cleanText = stripContactFragments(
    text.replace(linkRegex, (_match, linkText: string) => publicLinkText(linkText))
  );
  return { cleanText, attributions: attrs };
}

function normalizeText(txt: string): string {
  let result = txt
    .replace(/[""]/g, '"')
    .replace(/['']/g, "'")
    .replace(/–/g, '-')
    .replace(/—/g, '--')
    .trim();

  // Strip Markdown escapes (backslash followed by punctuation)
  // This handles cases like \=, \+, \!, \*, etc.
  result = result.replace(/\\([!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~])/g, '$1');

  result = result.replace(/^["']|["']$/g, '');
  return result.trim();
}

function q(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return 'NULL';
  const s = String(v).replace(/'/g, "''");
  return `'${s}'`;
}

function getStableContentTimestamp(file: string): string {
  const repositoryRoot = path.resolve(ROOT, '..');
  try {
    const relativePath = path.relative(repositoryRoot, file);
    return execFileSync('git', ['log', '-1', '--format=%cI', '--', relativePath], {
      cwd: repositoryRoot,
      encoding: 'utf8'
    }).trim() || '2000-01-01T00:00:00Z';
  } catch {
    return '2000-01-01T00:00:00Z';
  }
}

async function buildSQL(): Promise<string> {
  const files = await listMarkdownFiles(SOURCE_DIR);
  const statements: string[] = ['BEGIN TRANSACTION;'];

  for (const file of files) {
    const basename = path.basename(file, '.md');
    const rel = path.relative(ROOT, file);
    const slug = canonicalCategorySlug(slugify(basename));
    const content = await fs.readFile(file, 'utf8');
    const contentTimestamp = getStableContentTimestamp(file);
    const lines = content.split('\n');

    const titleLine = lines.find((l) => l.trim().startsWith('#'));
    const categoryTitle = titleLine ? titleLine.replace(/^#\s+/, '').trim() : basename;

    statements.push(
      `INSERT INTO categories (slug, title, source_file_path) VALUES (${q(slug)}, ${q(categoryTitle)}, ${q(rel)})\n` +
      `ON CONFLICT(slug) DO UPDATE SET title=excluded.title;`
    );

    function isTopBullet(line: string): boolean {
      return /^\*\s+/.test(line);
    }
    function isSubBullet(line: string): boolean {
      return /^\s+\*\s+/.test(line);
    }

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!isTopBullet(line)) continue;

      const position = i + 1;
      let stripped = line.replace(/^\*\s+/, '').trim();

      const continuation: string[] = [];
      let j = i + 1;
      while (j < lines.length && !isTopBullet(lines[j].trim()) && !isSubBullet(lines[j]) && lines[j].trim() !== '') {
        continuation.push(lines[j].trim());
        j++;
      }

      let rawMd = [stripped, ...continuation].join(' ');
      const { cleanText, attributions } = parseAttributions(rawMd);

      let { title: lawTitle, body } = splitTitleAndBody(cleanText);

      const linkM = /\[([^\]]+)\]\(([^)]+)\)/s.exec(body);
      if (linkM && body.indexOf(linkM[0]) < body.length * 0.7) {
        const splitter = /^(.*?)(?:\s*[-–—:,;()]+\s*|\s{2,})(.+)$/.exec(body);
        if (splitter && splitter[1].length > 3 && splitter[2].length > 3) {
          const partA = splitter[1].trim();
          const partB = splitter[2].trim();
          if (partB.includes(linkM[0])) {
            lawTitle = partA;
            body = partB;
          }
        }
      }

      body = normalizeText(body);

      statements.push(
        `INSERT INTO laws (slug, title, text, raw_markdown, origin_note, first_seen_file_path, first_seen_line_number, created_at, updated_at)\n` +
        `VALUES (NULL, ${q(lawTitle)}, ${q(body)}, ${q(rawMd)}, NULL, ${q(rel)}, ${position}, ${q(contentTimestamp)}, ${q(contentTimestamp)})\n` +
        `ON CONFLICT(first_seen_file_path, first_seen_line_number) DO UPDATE SET\n` +
        `  title = excluded.title,\n` +
        `  text = excluded.text,\n` +
        `  raw_markdown = excluded.raw_markdown,\n` +
        `  updated_at = excluded.updated_at;`
      );

      statements.push(
        `INSERT OR IGNORE INTO law_categories (law_id, category_id, position)\n` +
        `SELECT laws.id, categories.id, ${position} FROM laws, categories\n` +
        `WHERE laws.first_seen_file_path=${q(rel)} AND laws.first_seen_line_number=${position} AND categories.slug=${q(slug)};`
      );

      for (const att of attributions) {
        statements.push(
          `INSERT INTO attributions (law_id, name, contact_type, contact_value, note, source_fragment)\n` +
          `SELECT laws.id, ${q(att.name)}, ${q(att.contact_type)}, ${q(att.contact_value)}, ${q(att.note ?? null)}, ${q(att.source_fragment)} FROM laws\n` +
          `WHERE laws.first_seen_file_path=${q(rel)} AND laws.first_seen_line_number=${position};`
        );
      }

      while (j < lines.length && isSubBullet(lines[j])) {
        const subLine = lines[j];
        const subPos = j + 1;

        let t = j + 1;
        const subCont: string[] = [];
        while (t < lines.length && !isTopBullet(lines[t].trim()) && !isSubBullet(lines[t]) && lines[t].trim() !== '') {
          subCont.push(lines[t].trim());
          t++;
        }

        const subRaw = [subLine.replace(/^\s+\*\s+/, '').trim(), ...subCont].join(' ');
        const { cleanText: subCleaned, attributions: subAtts } = parseAttributions(subRaw);
        const isCor = /^([A-Za-z][^:]{0,60})?\s*Corollary\s*:\s*/i.test(subCleaned) || /^Corollary\s*:\s*/i.test(subCleaned);
        const { label: subTitle, rest: subRest } = splitLabel(subCleaned);
        const subText = normalizeText(subRest);

        statements.push(
          `INSERT INTO laws (slug, title, text, raw_markdown, origin_note, first_seen_file_path, first_seen_line_number, created_at, updated_at)\n` +
          `VALUES (NULL, ${q(subTitle)}, ${q(subText)}, ${q(subRaw)}, NULL, ${q(rel)}, ${subPos}, ${q(contentTimestamp)}, ${q(contentTimestamp)})\n` +
          `ON CONFLICT(first_seen_file_path, first_seen_line_number) DO UPDATE SET\n` +
          `  title = excluded.title,\n` +
          `  text = excluded.text,\n` +
          `  raw_markdown = excluded.raw_markdown,\n` +
          `  updated_at = excluded.updated_at;`
        );

        for (const att of subAtts) {
          statements.push(
            `INSERT INTO attributions (law_id, name, contact_type, contact_value, note, source_fragment)\n` +
            `SELECT laws.id, ${q(att.name)}, ${q(att.contact_type)}, ${q(att.contact_value)}, ${q(att.note ?? null)}, ${q(att.source_fragment)} FROM laws\n` +
            `WHERE laws.first_seen_file_path=${q(rel)} AND laws.first_seen_line_number=${subPos};`
          );
        }

        const relationType = isCor ? 'COROLLARY_OF' : 'COMMENT_ON';
        statements.push(
          `INSERT INTO law_relations (from_law_id, to_law_id, relation_type, note)\n` +
          `SELECT child.id, parent.id, ${q(relationType)}, ${q(subTitle && /corollary/i.test(subTitle) ? subTitle : null)}\n` +
          `FROM laws AS parent, laws AS child\n` +
          `WHERE parent.first_seen_file_path=${q(rel)} AND parent.first_seen_line_number=${position}\n` +
          `  AND child.first_seen_file_path=${q(rel)} AND child.first_seen_line_number=${subPos};`
        );

        j = t;
      }

      i = Math.max(i, j - 1);
    }
  }

  statements.push('COMMIT;');
  return statements.join('\n');
}

buildSQL()
  .then(async (sql) => {
    if (existsSync(DB_PATH)) {
      unlinkSync(DB_PATH);
    }
    console.log(`Creating database at: ${DB_PATH}`);
    const db = new Database(DB_PATH);

    const migrationsDir = path.join(ROOT, 'db', 'migrations');
    const migrationFiles = (await fs.readdir(migrationsDir))
      .filter((f) => f.endsWith('.sql'))
      .sort();

    console.log(`Running ${migrationFiles.length} migrations...`);
    for (const file of migrationFiles) {
      const migrationPath = path.join(migrationsDir, file);
      const migration = await fs.readFile(migrationPath, 'utf8');
      console.log(`  - ${file}`);
      db.exec(migration);
    }

    console.log('Inserting data...');
    db.exec(sql);

    // The archive laws come in after the migrations, so they take their slugs here (production does it in migrate).
    console.log(`Law slugs assigned: ${db.transaction(() => assignPublishedLawSlugs(db))()}`);

    db.close();
    console.log('Database created successfully with all migrations');
  })
  .catch((err) => {
    console.error('Error building SQL:', err);
    process.exit(1);
  });
