import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { createMigratedDb } from '../helpers/migrated-db.ts';
import { scratchDir } from '../helpers/shell-sandbox.ts';
import {
  ADMIN_UI_PATH,
  buildAdminUrl,
  buildPendingApprovalsSection,
  buildSignupProtectionSection,
  collectSignupDbStats,
  collectSignupRequestStats,
  nginxDayPrefix,
  previousUtcDay,
  parseSignupRequestStats,
  SIGNUP_EMAIL_WARN_THRESHOLD,
  buildCronJobsSection,
  buildVisitorsSection,
  buildConsentSection,
  collectConsentCounts,
  collectVisitorStats,
  collectDailyReport,
  collectTrafficSummary,
  CRON_JOBS,
  cronJobItem,
  parseCronJobState,
  FAIL2BAN_JAILS,
  countPendingApprovals,
  loadConfigFromEnvFiles,
  reportRecipient,
  runCli,
  logCollectorError,
  buildRestartSection,
  offsiteBackupItem,
  parseOffsiteBackupStatus,
  parseFail2banJailStatus,
  parsePm2Jlist,
  summarizeFail2banBans,
  renderHtmlReport,
  renderPlainTextReport,
} from '../../scripts/render-daily-report.ts';

vi.mock('node:child_process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:child_process')>()),
  execFileSync: vi.fn(),
}));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.mocked(execFileSync).mockReset();
});

const json = '[{"name":"murphys-api","pm2_env":{"status":"online","restart_time":1}}]';

// The live report records its chart history; keep these tests off the server's file and its logs.
process.env.REPORT_HISTORY_FILE = path.join(scratchDir('daily-report-history-'), 'history.json');
process.env.REPORT_PERFORMANCE_DIR = scratchDir('daily-report-perf-');
process.env.REPORT_BACKUP_DIR = scratchDir('daily-report-backups-');

describe('parsePm2Jlist', () => {
  it('parses clean JSON output', () => {
    expect(parsePm2Jlist(json)[0].name).toBe('murphys-api');
  });

  it('skips the out-of-date banner pm2 prints before the JSON', () => {
    const banner = '\n>>>> In-memory PM2 is out-of-date, do:\n>>>> $ pm2 update\nIn memory PM2 version: 7.0.4\nLocal PM2 version: 6.0.13\n\n';
    expect(parsePm2Jlist(banner + json)[0].pm2_env?.status).toBe('online');
  });

  it('skips [PM2] diagnostics printed when the daemon has to be spawned', () => {
    const diagnostics = '[PM2] Spawning PM2 daemon with pm2_home=/root/.pm2\n[PM2] PM2 Successfully daemonized\n';
    expect(parsePm2Jlist(diagnostics + json)[0].name).toBe('murphys-api');
  });

  it('parses an empty process list after diagnostics', () => {
    expect(parsePm2Jlist('[PM2] Spawning PM2 daemon\n[]')).toEqual([]);
  });

  it('throws when no JSON is present', () => {
    expect(() => parsePm2Jlist('nothing here')).toThrow('no JSON');
  });
});

describe('logCollectorError', () => {
  it('writes the collector name and error message to stderr', () => {
    const write = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    logCollectorError('log analysis', new Error('boom'));
    expect(write).toHaveBeenCalledWith('[daily-report] log analysis failed: boom\n');
    write.mockRestore();
  });

  it('stringifies non-Error values', () => {
    const write = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    logCollectorError('PM2 status', 'plain failure');
    expect(write).toHaveBeenCalledWith('[daily-report] PM2 status failed: plain failure\n');
    write.mockRestore();
  });
});

describe('collectDailyReport collector failures', () => {
  it('logs the failing collectors instead of swallowing them', () => {
    vi.mocked(execFileSync).mockImplementation(() => {
      throw new Error('command unavailable');
    });
    const write = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const repoRoot = scratchDir('daily-report-');
    // Sunday the 1st exercises the weekly and monthly collectors too.
    collectDailyReport({ repoRoot, now: new Date(Date.UTC(2026, 1, 1)) });
    const logged = write.mock.calls.map(([chunk]) => String(chunk));
    write.mockRestore();
    vi.mocked(execFileSync).mockReset();
    for (const collector of ['log analysis', 'vulnerability scan', 'cost optimization report']) {
      expect(logged).toContain(`[daily-report] ${collector} failed: command unavailable\n`);
    }
  });
});

describe('buildAdminUrl', () => {
  it('links to the /admin page', () => {
    expect(ADMIN_UI_PATH).toBe('/admin');
    expect(buildAdminUrl({ BASE_URL: 'https://staging.example.com' })).toBe('https://staging.example.com/admin');
    expect(buildAdminUrl({})).toBe('https://murphys-laws.com/admin');
  });

  it('uses the configured base URL and trims trailing slashes', () => {
    expect(buildAdminUrl({ BASE_URL: 'https://staging.example.com//' })).toBe(
      `https://staging.example.com${ADMIN_UI_PATH}`,
    );
  });

  it('falls back to the site URL when BASE_URL is unset or blank', () => {
    expect(buildAdminUrl({})).toBe(`https://murphys-laws.com${ADMIN_UI_PATH}`);
    expect(buildAdminUrl({ BASE_URL: '  ' })).toBe(`https://murphys-laws.com${ADMIN_UI_PATH}`);
  });

  it('defaults to process.env', () => {
    vi.stubEnv('BASE_URL', 'https://env.example.com');
    expect(buildAdminUrl()).toBe(`https://env.example.com${ADMIN_UI_PATH}`);
  });

  it('keeps a base path', () => {
    expect(buildAdminUrl({ BASE_URL: 'https://example.com/app/' })).toBe(`https://example.com/app${ADMIN_UI_PATH}`);
  });

  it.each([
    'murphys-laws.com',
    'javascript:alert(1)',
    'https://',
    'https://example.com?tenant=x',
    'https://example.com/#frag',
  ])(
    'ignores and logs a BASE_URL that is not a plain http(s) URL (%s)',
    (BASE_URL) => {
      const write = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
      expect(buildAdminUrl({ BASE_URL })).toBe(`https://murphys-laws.com${ADMIN_UI_PATH}`);
      expect(String(write.mock.calls[0]?.[0])).toContain('[daily-report] admin link failed');
    },
  );
});

describe('countPendingApprovals', () => {
  it('returns the count reported by sqlite3', () => {
    vi.mocked(execFileSync).mockReturnValue('7\n');
    expect(countPendingApprovals('/db')).toBe(7);
    expect(vi.mocked(execFileSync).mock.calls.at(-1)?.[1]).toEqual([
      '/db',
      "SELECT COUNT(*) FROM laws WHERE status='in_review';",
    ]);
    vi.mocked(execFileSync).mockReset();
  });

  it('logs and returns null when sqlite3 fails', () => {
    vi.mocked(execFileSync).mockImplementation(() => {
      throw new Error('database is locked');
    });
    const write = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    expect(countPendingApprovals('/db')).toBeNull();
    expect(write).toHaveBeenCalledWith('[daily-report] pending approvals count failed: database is locked\n');
    write.mockRestore();
    vi.mocked(execFileSync).mockReset();
  });

  it('includes sqlite3 stderr and applies a timeout', () => {
    vi.mocked(execFileSync).mockImplementation(() => {
      throw Object.assign(new Error('Command failed: sqlite3'), { stderr: Buffer.from('database is locked\n') });
    });
    const write = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    expect(countPendingApprovals('/db')).toBeNull();
    expect(write).toHaveBeenCalledWith(
      '[daily-report] pending approvals count failed: Command failed: sqlite3: database is locked\n',
    );
    expect(vi.mocked(execFileSync).mock.calls[0]?.[2]).toMatchObject({ timeout: 15_000 });
  });

  it('logs a thrown non-Error value', () => {
    vi.mocked(execFileSync).mockImplementation(() => {
      throw 'boom';
    });
    const write = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    expect(countPendingApprovals('/db')).toBeNull();
    expect(write).toHaveBeenCalledWith('[daily-report] pending approvals count failed: boom\n');
  });

  it.each(['abc', '-1', '1\n2', '3 rows'])('rejects non-count output %j', (output) => {
    vi.mocked(execFileSync).mockReturnValue(output);
    vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    expect(countPendingApprovals('/db')).toBeNull();
  });

  it('logs and returns null when sqlite3 prints something that is not a count', () => {
    vi.mocked(execFileSync).mockReturnValue('');
    const write = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    expect(countPendingApprovals('/db')).toBeNull();
    expect(String(write.mock.calls[0]?.[0])).toContain('unexpected sqlite3 output');
    write.mockRestore();
    vi.mocked(execFileSync).mockReset();
  });
});

describe('buildPendingApprovalsSection', () => {
  const env = { BASE_URL: 'https://example.com' };

  it('shows the count and an admin link when laws are pending', () => {
    const section = buildPendingApprovalsSection(3, env);
    expect(section.title).toBe('PENDING APPROVALS');
    expect(section.items).toEqual([
      { label: 'Awaiting Approval', value: '3', tone: 'warning' },
      {
        label: 'Review Queue',
        value: `https://example.com${ADMIN_UI_PATH}`,
        href: `https://example.com${ADMIN_UI_PATH}`,
      },
    ]);
  });

  it('says nothing is pending and omits the link when the count is zero', () => {
    const section = buildPendingApprovalsSection(0, env);
    expect(section.items).toEqual([
      { label: 'Awaiting Approval', value: '0 (nothing to review)', tone: 'success' },
    ]);
    expect(JSON.stringify(section)).not.toContain(ADMIN_UI_PATH);
  });

  it('flags an unavailable count without a link', () => {
    const section = buildPendingApprovalsSection(null, env);
    expect(section.items).toEqual([
      { label: 'Awaiting Approval', value: 'Count unavailable - see the daily-report log', tone: 'warning' },
    ]);
  });
});

describe('daily report pending approvals', () => {
  function liveReport(sqliteResult: string | Error, baseUrl = 'https://example.com', withDb = true) {
    const repoRoot = scratchDir('daily-report-pending-');
    mkdirSync(path.join(repoRoot, 'backend'));
    if (withDb) {
      writeFileSync(path.join(repoRoot, 'backend/murphys.db'), '');
    }
    vi.mocked(execFileSync).mockImplementation((command, args) => {
      if (command === 'sqlite3' && String(args?.[1]).includes("status='in_review'")) {
        if (sqliteResult instanceof Error) {
          throw sqliteResult;
        }
        return sqliteResult;
      }
      return '';
    });
    const write = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    vi.stubEnv('BASE_URL', baseUrl);
    const report = collectDailyReport({ repoRoot, now: new Date(Date.UTC(2026, 1, 4)) });
    const logged = write.mock.calls.map(([chunk]) => String(chunk));
    return { report, logged };
  }

  it('includes the count and a working admin link in text and HTML when non-zero', () => {
    const { report } = liveReport('4');
    const url = `https://example.com${ADMIN_UI_PATH}`;
    const text = renderPlainTextReport(report);
    expect(text).toContain(url);
    expect(text).toContain('PENDING APPROVALS');
    expect(text).toMatch(/Awaiting Approval\W+4\b/);
    expect(renderHtmlReport(report)).toContain(`<a href="${url}"`);
  });

  it('escapes the admin link in HTML', () => {
    const { report } = liveReport('2', 'https://example.com/a&b');
    const html = renderHtmlReport(report);
    expect(html).toContain('href="https://example.com/a&amp;b/admin"');
  });

  it('flags the count as unavailable and logs when the database file is missing', () => {
    const { report, logged } = liveReport('5', 'https://example.com', false);
    const pending = report.sections.find((entry) => entry.title === 'PENDING APPROVALS');
    expect(pending?.items[0]?.value).toContain('Count unavailable');
    expect(logged.some((line) => line.includes('database not found'))).toBe(true);
  });

  it('reports zero without a link', () => {
    const { report } = liveReport('0');
    const text = renderPlainTextReport(report);
    expect(text).toContain('PENDING APPROVALS');
    expect(text).not.toContain(ADMIN_UI_PATH);
  });

  it('still produces the report and logs when the count fails', () => {
    const { report, logged } = liveReport(new Error('no such table: laws'));
    expect(renderPlainTextReport(report)).toContain('Count unavailable');
    expect(report.sections.some((entry) => entry.title === 'WEBSITE ACTIVITY')).toBe(true);
    expect(logged).toContain('[daily-report] pending approvals count failed: no such table: laws\n');
  });
});

describe('daily report Law of the Day', () => {
  const featuredDate = '2026-02-04';

  /**
   * Runs the report with the report's own `sqlite3` Law of the Day query executed against a real database built
   * from the migrations, so the test checks which row the SQL picks, not just that a query was sent.
   */
  function reportFor(seed: (db: ReturnType<typeof createMigratedDb>) => void): ReturnType<typeof collectDailyReport> {
    const queryErrors: unknown[] = [];
    const db = createMigratedDb();
    try {
      seed(db);
      const repoRoot = scratchDir('daily-report-law-of-day-');
      mkdirSync(path.join(repoRoot, 'backend'));
      writeFileSync(path.join(repoRoot, 'backend/murphys.db'), '');
      vi.mocked(execFileSync).mockImplementation((command, args) => {
        const sql = String(args?.[1]);
        if (command === 'sqlite3' && sql.includes('law_of_the_day_history')) {
          try {
            const row = db.prepare(sql).raw().get() as [string] | undefined;
            return row ? `${row[0]}\n` : '';
          } catch (error) {
            // The report swallows a failed command, which would read as "no law": remember it so the test fails.
            queryErrors.push(error);
            throw error;
          }
        }
        return '';
      });
      vi.spyOn(process.stderr, 'write').mockReturnValue(true);
      const report = collectDailyReport({ repoRoot, now: new Date(`${featuredDate}T12:00:00Z`) });
      expect(queryErrors).toEqual([]);
      return report;
    } finally {
      db.close();
    }
  }

  function lawOfDayFor(seed: (db: ReturnType<typeof createMigratedDb>) => void): string | undefined {
    return reportFor(seed).sections.find((entry) => entry.title === "MURPHY'S LAW OF THE DAY")?.items[0]?.value;
  }

  function addLaw(db: ReturnType<typeof createMigratedDb>, text: string, status: string, title: string | null = null) {
    return Number(db.prepare('INSERT INTO laws (title, text, status) VALUES (?, ?, ?)').run(title, text, status).lastInsertRowid);
  }

  function feature(db: ReturnType<typeof createMigratedDb>, lawId: number, date = featuredDate) {
    db.prepare('INSERT INTO law_of_the_day_history (law_id, featured_date) VALUES (?, ?)').run(lawId, date);
  }

  it('is the first section of the report, ahead of system status', () => {
    const report = reportFor((db) => {
      feature(db, addLaw(db, 'If anything can go wrong, it will.', 'published'));
    });
    expect(report.sections[0]?.title).toBe("MURPHY'S LAW OF THE DAY");
    expect(report.sections[1]?.title).toBe('SYSTEM STATUS');
  });

  it('names the title and text of the law recorded for the day', () => {
    const value = lawOfDayFor((db) => {
      feature(db, addLaw(db, 'If anything can go wrong, it will.', 'published', "Murphy's Law"));
    });
    expect(value).toBe("Murphy's Law: If anything can go wrong, it will.");
  });

  it('names the newest row when the day has two history rows, not the one with the highest law id', () => {
    const value = lawOfDayFor((db) => {
      // The law with the lower id is recorded last, so ordering by law id (or by date alone) would pick the other.
      const lowId = addLaw(db, 'Recorded last, lower law id.', 'published');
      const highId = addLaw(db, 'Recorded first, higher law id.', 'published');
      feature(db, highId);
      feature(db, lowId);
    });
    expect(value).toBe('Recorded last, lower law id.');
  });

  it('names the newest row, not the first recorded or the lowest or highest law id', () => {
    const value = lawOfDayFor((db) => {
      const a = addLaw(db, 'Law A.', 'published');
      const b = addLaw(db, 'Law B.', 'published');
      const c = addLaw(db, 'Law C.', 'published');
      feature(db, c);
      feature(db, a);
      feature(db, b);
    });
    expect(value).toBe('Law B.');
  });

  it('skips a history row whose law is no longer published and names the replacement', () => {
    const value = lawOfDayFor((db) => {
      const replacement = addLaw(db, 'The replacement law.', 'published');
      const rejected = addLaw(db, 'The rejected law.', 'rejected');
      feature(db, replacement);
      // Recorded after the replacement, so only the published check keeps it out.
      feature(db, rejected);
    });
    expect(value).toBe('The replacement law.');
  });

  it('skips an unpublished pick recorded before the replacement', () => {
    const value = lawOfDayFor((db) => {
      const rejected = addLaw(db, 'The rejected law.', 'rejected');
      const replacement = addLaw(db, 'The replacement law.', 'published');
      feature(db, rejected);
      feature(db, replacement);
    });
    expect(value).toBe('The replacement law.');
  });

  it('reports no law when the only recorded law is unpublished', () => {
    const value = lawOfDayFor((db) => {
      feature(db, addLaw(db, 'Back in review.', 'in_review'));
    });
    expect(value).toBe(`No law of the day set for ${featuredDate}`);
  });

  it('ignores history rows for other days', () => {
    const value = lawOfDayFor((db) => {
      feature(db, addLaw(db, 'Yesterday only.', 'published'), '2026-02-03');
    });
    expect(value).toBe(`No law of the day set for ${featuredDate}`);
  });

  it('reports no law when nothing is recorded for the day', () => {
    expect(lawOfDayFor(() => {})).toBe(`No law of the day set for ${featuredDate}`);
  });

  const lawItem = (report: ReturnType<typeof collectDailyReport>) =>
    report.sections.find((entry) => entry.title === "MURPHY'S LAW OF THE DAY")?.items[0];

  it('sets a law in bold, and the "no law" fallback in normal weight', () => {
    const found = reportFor((db) => {
      feature(db, addLaw(db, 'If anything can go wrong, it will.', 'published'));
    });
    expect(lawItem(found)).toMatchObject({ kind: 'text', boldValue: true });
    expect(lawItem(reportFor(() => {}))).toMatchObject({ kind: 'text', boldValue: false });
  });

  it('says so, and logs, when sqlite3 fails, instead of reporting that no law is set', () => {
    const repoRoot = scratchDir('daily-report-law-failed-');
    mkdirSync(path.join(repoRoot, 'backend'));
    writeFileSync(path.join(repoRoot, 'backend/murphys.db'), '');
    vi.mocked(execFileSync).mockImplementation((command, args) => {
      if (command === 'sqlite3' && String(args?.[1]).includes('law_of_the_day_history')) {
        throw new Error('database is locked');
      }
      return '';
    });
    const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const report = collectDailyReport({ repoRoot, now: new Date(`${featuredDate}T12:00:00Z`) });
    expect(lawItem(report)).toMatchObject({ kind: 'callout-check-failed', tone: 'warning' });
    expect(lawItem(report)?.value).toContain('Could not read the law of the day');
    expect(stderr).toHaveBeenCalledWith(expect.stringContaining('law of the day failed: database is locked'));
  });
});

describe('loadConfigFromEnvFiles', () => {
  function repoWith(files: Record<string, string>) {
    const repoRoot = scratchDir('daily-report-env-');
    mkdirSync(path.join(repoRoot, 'backend'));
    for (const [name, content] of Object.entries(files)) {
      writeFileSync(path.join(repoRoot, name), content);
    }
    return repoRoot;
  }

  it('reads BASE_URL, ALERT_EMAIL and EMAIL_TO from the root .env', () => {
    const env: NodeJS.ProcessEnv = {};
    loadConfigFromEnvFiles(
      repoWith({ '.env': 'BASE_URL=https://root.example.com\nALERT_EMAIL=alerts@example.com\nEMAIL_TO=admin@example.com\n' }),
      env,
    );
    expect(env).toEqual({
      BASE_URL: 'https://root.example.com',
      ALERT_EMAIL: 'alerts@example.com',
      EMAIL_TO: 'admin@example.com',
    });
  });

  it('falls back to backend/.env and lets the root file win, key by key', () => {
    const env: NodeJS.ProcessEnv = {};
    loadConfigFromEnvFiles(
      repoWith({ '.env': 'OTHER=1\n', 'backend/.env': 'BASE_URL=https://backend.example.com\nEMAIL_TO=admin@example.com\n' }),
      env,
    );
    expect(env).toEqual({ BASE_URL: 'https://backend.example.com', EMAIL_TO: 'admin@example.com' });

    const both: NodeJS.ProcessEnv = {};
    loadConfigFromEnvFiles(
      repoWith({
        '.env': 'BASE_URL=https://root.example.com\n',
        'backend/.env': 'BASE_URL=https://backend.example.com\nEMAIL_TO=admin@example.com\n',
      }),
      both,
    );
    expect(both).toEqual({ BASE_URL: 'https://root.example.com', EMAIL_TO: 'admin@example.com' });
  });

  it('skips a blank value in the first file and uses the next one', () => {
    const env: NodeJS.ProcessEnv = {};
    loadConfigFromEnvFiles(repoWith({ '.env': 'EMAIL_TO=\n', 'backend/.env': 'EMAIL_TO=admin@example.com\n' }), env);
    expect(env.EMAIL_TO).toBe('admin@example.com');
  });

  it('does not override a non-blank existing value or touch other variables', () => {
    const env: NodeJS.ProcessEnv = { BASE_URL: 'https://already.example.com' };
    loadConfigFromEnvFiles(repoWith({ '.env': 'BASE_URL=https://root.example.com\nOTHER=x\nEMAIL_TO=admin@example.com\n' }), env);
    expect(env).toEqual({ BASE_URL: 'https://already.example.com', EMAIL_TO: 'admin@example.com' });
  });

  it('replaces a blank existing value', () => {
    const env: NodeJS.ProcessEnv = { EMAIL_TO: '  ' };
    loadConfigFromEnvFiles(repoWith({ '.env': 'EMAIL_TO=admin@example.com\n' }), env);
    expect(env.EMAIL_TO).toBe('admin@example.com');
  });

  it('leaves env untouched when files are missing or hold none of the settings', () => {
    const env: NodeJS.ProcessEnv = {};
    loadConfigFromEnvFiles(repoWith({ '.env': 'OTHER=1\n' }), env);
    expect(env).toEqual({});
    loadConfigFromEnvFiles(scratchDir('daily-report-empty-'), env);
    expect(env).toEqual({});
  });

  it('defaults to process.env', () => {
    vi.stubEnv('BASE_URL', '');
    loadConfigFromEnvFiles(repoWith({ '.env': 'BASE_URL=https://proc.example.com\n' }));
    expect(process.env.BASE_URL).toBe('https://proc.example.com');
  });
});

describe('reportRecipient', () => {
  it('sends the live report to ALERT_EMAIL, then EMAIL_TO', () => {
    expect(reportRecipient({ ALERT_EMAIL: 'alerts@example.com', EMAIL_TO: 'admin@example.com' }, false)).toBe('alerts@example.com');
    expect(reportRecipient({ EMAIL_TO: 'admin@example.com' }, false)).toBe('admin@example.com');
  });

  it('has no built-in address: a live report with nothing configured has no recipient', () => {
    expect(reportRecipient({}, false)).toBeNull();
    expect(reportRecipient({ ALERT_EMAIL: ' ', EMAIL_TO: '' }, false)).toBeNull();
  });

  it('sends a --test-email report only to DAILY_REPORT_TEST_RECIPIENT, never to the alert address', () => {
    const env = { DAILY_REPORT_TEST_RECIPIENT: ' tester@example.com ', ALERT_EMAIL: 'alerts@example.com', EMAIL_TO: 'admin@example.com' };
    expect(reportRecipient(env, true)).toBe('tester@example.com');
    expect(reportRecipient({ ALERT_EMAIL: 'alerts@example.com' }, true)).toBeNull();
    expect(reportRecipient({ DAILY_REPORT_TEST_RECIPIENT: '' }, true)).toBeNull();
  });
});

describe('runCli', () => {
  function fakeSendmail(exitCode = 0) {
    const dir = scratchDir('daily-report-sendmail-');
    const log = path.join(dir, 'sendmail.log');
    const script = path.join(dir, 'sendmail');
    writeFileSync(script, `#!/bin/bash\n{ echo "ARGS: $*"; cat; } > "$SENDMAIL_LOG"\necho "sendmail said no" >&2\nexit ${exitCode}\n`);
    chmodSync(script, 0o755);
    return { script, log, read: () => { try { return readFileSync(log, 'utf8'); } catch { return ''; } } };
  }

  it('fails before collecting anything when a live report has no recipient', () => {
    const sendmail = fakeSendmail();
    expect(() => runCli([], { env: { SENDMAIL_LOG: sendmail.log }, sendmailPath: sendmail.script })).toThrow(
      'No alert recipient. Set ALERT_EMAIL or EMAIL_TO',
    );
    expect(execFileSync).not.toHaveBeenCalled();
    expect(sendmail.read()).toBe('');
  });

  it('needs DAILY_REPORT_TEST_RECIPIENT for --test-email, even when an alert address is set', () => {
    const sendmail = fakeSendmail();
    const env = { ALERT_EMAIL: 'alerts@example.com', EMAIL_TO: 'admin@example.com', SENDMAIL_LOG: sendmail.log };
    expect(() => runCli(['--test-email'], { env, sendmailPath: sendmail.script })).toThrow(
      'DAILY_REPORT_TEST_RECIPIENT must be set for --test-email',
    );
    expect(execFileSync).not.toHaveBeenCalled();
    expect(sendmail.read()).toBe('');
  });

  it('sends a --test-email report only to the test recipient', () => {
    const sendmail = fakeSendmail();
    runCli(['--test-email'], {
      env: {
        DAILY_REPORT_TEST_RECIPIENT: 'tester@example.com',
        ALERT_EMAIL: 'alerts@example.com',
        EMAIL_TO: 'admin@example.com',
        SENDMAIL_LOG: sendmail.log,
      },
      sendmailPath: sendmail.script,
    });
    const sent = sendmail.read();
    expect(sent).toContain('ARGS: -t tester@example.com');
    expect(sent).toContain('To: tester@example.com');
    expect(sent).not.toContain('alerts@example.com');
    expect(sent).not.toContain('admin@example.com');
  });

  it('raises the error text sendmail gives when it fails', () => {
    const sendmail = fakeSendmail(75);
    expect(() =>
      runCli(['--test-email'], {
        env: { DAILY_REPORT_TEST_RECIPIENT: 'tester@example.com', SENDMAIL_LOG: sendmail.log },
        sendmailPath: sendmail.script,
      }),
    ).toThrow('sendmail said no');
  });

  it('says why sendmail could not be started at all, instead of "exited with code unknown"', () => {
    const missing = path.join(scratchDir('daily-report-sendmail-'), 'no-such-sendmail');
    expect(() =>
      runCli(['--test-email'], {
        env: { DAILY_REPORT_TEST_RECIPIENT: 'tester@example.com' },
        sendmailPath: missing,
      }),
    ).toThrow(/Could not run .*no-such-sendmail: .*\(PATH: /);
  });
});

describe('off-site backup status in the report', () => {
  const ok = 'ok (encrypted, off:bucket, retention 30 days)';
  const log = [
    '[2026-10-31 04:00:09] Backup complete. Total: 41 files, Size: 120M',
    '[2026-10-31 04:00:10] Off-site copy: not configured (local integrity only)',
    '[2026-11-01 04:00:09] Backup complete. Total: 42 files, Size: 121M',
    `[2026-11-01 04:00:14] Off-site copy: ${ok}`,
  ].join('\n');
  const now = new Date('2026-11-01T10:00:00Z');

  it('takes the text and time stamp of the last Off-site copy line', () => {
    expect(parseOffsiteBackupStatus(log)).toEqual({ status: ok, loggedAt: '2026-11-01 04:00:14', interrupted: false });
  });

  it('keeps a line that has no time stamp, and returns null when the log has no Off-site copy line', () => {
    expect(parseOffsiteBackupStatus('Off-site copy: ok\n')).toEqual({ status: 'ok', loggedAt: null, interrupted: false });
    expect(parseOffsiteBackupStatus('[2026-11-01 04:00:09] Backup complete.\n')).toBeNull();
  });

  const logFile = (text: string) => {
    const file = path.join(scratchDir('offsite-report-'), 'backup.log');
    writeFileSync(file, text);
    return file;
  };

  it('shows a recent successful copy without a warning', () => {
    expect(offsiteBackupItem(logFile(log), now)).toEqual({
      label: 'Off-site copy',
      value: `${ok} (logged 2026-11-01 04:00:14 UTC)`,
      checkmark: true,
    });
  });

  it('warns when the last run was not configured', () => {
    const item = offsiteBackupItem(logFile('[2026-11-01 04:00:10] Off-site copy: not configured (local integrity only)\n'), now);
    expect(item).toMatchObject({ tone: 'warning', value: expect.stringContaining('not configured') });
  });

  it('warns when the last run failed, so a failure is not hidden behind an older ok line', () => {
    const failed = `${log}\n[2026-11-02 04:00:20] ERROR: Off-site copy: FAILED (upload of murphys_db_x.db failed)\n`;
    const item = offsiteBackupItem(logFile(failed), new Date('2026-11-02T10:00:00Z'));
    expect(item.tone).toBe('warning');
    expect(item.value).toContain('FAILED (upload of murphys_db_x.db failed)');
  });

  it('warns when the last result is older than 30 hours, so one missed daily run shows at the next report', () => {
    expect(offsiteBackupItem(logFile(log), new Date('2026-11-02T05:00:00Z')).checkmark).toBe(true);
    const item = offsiteBackupItem(logFile(log), new Date('2026-11-02T11:00:00Z'));
    expect(item.tone).toBe('warning');
    expect(item.value).toContain('no newer result for over 30 hours');
  });

  it('warns on the first run that dies before the off-site step, even though yesterday is under 30 hours old', () => {
    const died = `${log}\n[2026-11-02 04:00:01] Starting backup...\n[2026-11-02 04:00:02] ERROR: SQLite backup failed for x\n`;
    const item = offsiteBackupItem(logFile(died), new Date('2026-11-02T05:00:00Z'));
    expect(item.tone).toBe('warning');
    expect(item.value).toContain('did not reach the off-site step');
    expect(item.value).toContain(ok);
  });

  it('does not warn when the off-site result follows the latest start', () => {
    const complete = `${log}\n[2026-11-02 04:00:01] Starting backup...\n[2026-11-02 04:00:20] Off-site copy: ${ok}\n`;
    expect(offsiteBackupItem(logFile(complete), new Date('2026-11-02T05:00:00Z')).checkmark).toBe(true);
  });

  it('warns, without a tick, on an ok line whose time cannot be read, since it cannot be shown to be recent', () => {
    const item = offsiteBackupItem(logFile('Off-site copy: ok\n'), now);
    expect(item).toEqual({ label: 'Off-site copy', value: 'ok; could not tell when this ran', tone: 'warning' });
    expect(item.checkmark).toBeUndefined();
  });

  it('warns, without a tick, on an ok line dated in the future', () => {
    const item = offsiteBackupItem(logFile(log), new Date('2026-11-01T03:00:00Z'));
    expect(item.tone).toBe('warning');
    expect(item.value).toContain('in the future');
    expect(item.checkmark).toBeUndefined();
    // A few minutes of clock difference is tolerated.
    expect(offsiteBackupItem(logFile(log), new Date('2026-11-01T04:00:10Z')).checkmark).toBe(true);
  });

  it('gives a failed, stale, interrupted or unconfigured copy a warning and no tick', () => {
    const failed = offsiteBackupItem(logFile('[2026-11-01 04:00:14] ERROR: Off-site copy: FAILED (x)\n'), now);
    const stale = offsiteBackupItem(logFile(log), new Date('2026-11-02T11:00:00Z'));
    const died = offsiteBackupItem(logFile(`${log}\n[2026-11-02 04:00:01] Starting backup...\n`), new Date('2026-11-02T05:00:00Z'));
    const unconfigured = offsiteBackupItem(logFile('[2026-11-01 04:00:10] Off-site copy: not configured (local integrity only)\n'), now);
    for (const item of [failed, stale, died, unconfigured]) {
      expect(item.tone).toBe('warning');
      expect(item.checkmark).toBeUndefined();
    }
  });

  it('does not take a status that merely starts with "ok" for a success', () => {
    const item = offsiteBackupItem(logFile('[2026-11-01 04:00:14] Off-site copy: okay-ish but broken\n'), now);
    expect(item.tone).toBe('warning');
    expect(item.checkmark).toBeUndefined();
  });

  it('reads only the end of a large log', () => {
    const filler = '[2026-01-01 04:00:00] Backup complete.\n'.repeat(20000);
    expect(offsiteBackupItem(logFile(`[2025-12-31 04:00:00] Off-site copy: ok\n${filler}${log}\n`), now).value).toContain('logged 2026-11-01');
  });

  it('warns when the log has no result, and when it cannot be read', () => {
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    expect(offsiteBackupItem(logFile('nothing here\n'), now)).toMatchObject({ tone: 'warning', value: 'no result in the backup log' });
    expect(offsiteBackupItem('/nonexistent/backup.log', now)).toMatchObject({
      tone: 'warning',
      value: expect.stringContaining('could not read the backup log: ENOENT'),
    });
    expect(stderr).toHaveBeenCalledWith(expect.stringContaining('off-site backup status failed'));
  });
});

// `fail2ban-client status <jail>` as fail2ban 1.0.2 prints it (a tab after each colon).
const jailStatus = (current: number, total: number, jail = 'nginx-scanner'): string =>
  [
    `Status for the jail: ${jail}`,
    '|- Filter',
    '|  |- Currently failed:\t0',
    '|  |- Total failed:\t0',
    '|  `- File list:\t/var/log/nginx/scanner.log',
    '`- Actions',
    `   |- Currently banned:\t${current}`,
    `   |- Total banned:\t${total}`,
    '   `- Banned IP list:\t',
  ].join('\n');
const missingJail = "Sorry but the jail 'nginx-scanner' does not exist";
const permissionDenied = 'ERROR  Permission denied to socket: /var/run/fail2ban/fail2ban.sock, (you must be root)';

describe('report presentation: restart notice, bold law, off-site tick', () => {
  const base = { date: '2026-12-19', subjectSuffix: '', preview: 'p', summary: [], sections: [] };

  it('builds a restart section that names the packages once', () => {
    const built = buildRestartSection(['linux-base', 'linux-base', 'libc6']);
    expect(built.title).toBe('RESTART NEEDED');
    expect(built.items[0]).toMatchObject({ kind: 'callout', tone: 'warning' });
    expect(built.items[1]).toEqual({ label: 'Requested by', value: 'linux-base, libc6' });
    expect(buildRestartSection([]).items).toHaveLength(1);
  });

  it('puts the restart notice before the at-a-glance summary in both formats', () => {
    const report = {
      ...base,
      summary: [{ label: 'API', value: 'online', tone: 'success' as const }],
      restart: buildRestartSection([]),
    };
    const html = renderHtmlReport(report);
    expect(html.indexOf('RESTART NEEDED')).toBeGreaterThan(-1);
    expect(html.indexOf('RESTART NEEDED')).toBeLessThan(html.indexOf('At a glance'));
    const text = renderPlainTextReport(report);
    expect(text).toContain('RESTART NEEDED');
    expect(text).toContain('a reboot is required');
    expect(text.indexOf('RESTART NEEDED')).toBeLessThan(text.indexOf('At a glance'));
  });

  it('escapes the packages and the law text in the HTML report', () => {
    const html = renderHtmlReport({
      ...base,
      restart: buildRestartSection(['pkg<b>']),
      sections: [{ title: 'LAW', items: [{ value: '<script>alert("x")</script> & co', kind: 'text', boldValue: true }] }],
    });
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('pkg<b>');
    expect(html).toContain('pkg&lt;b&gt;');
    expect(html).toContain('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; co');
  });

  it('omits the restart notice when no restart is needed', () => {
    expect(renderHtmlReport(base)).not.toContain('RESTART NEEDED');
    expect(renderPlainTextReport(base)).not.toContain('RESTART NEEDED');
  });

  it('renders a bold text row for the law of the day', () => {
    const html = renderHtmlReport({
      ...base,
      sections: [{ title: 'LAW', items: [{ value: 'Anything goes wrong', kind: 'text', boldValue: true }] }],
    });
    expect(html).toMatch(/font-weight:bold;font-size:16px[^>]*>Anything goes wrong/);
  });

  it('leaves other text rows at normal weight', () => {
    const html = renderHtmlReport({
      ...base,
      sections: [{ title: 'NOTE', items: [{ value: 'Plain note', kind: 'text' }] }],
    });
    expect(html).toContain('Plain note');
    expect(html).not.toContain('font-weight:bold;font-size:16px');
  });

  it('shows a tick in HTML and [OK] in plain text for a checkmark row, and nothing for other success rows', () => {
    const report = {
      ...base,
      sections: [{ title: 'BACKUP STATUS', items: [{ label: 'Off-site copy', value: 'ok', checkmark: true }] }],
    };
    expect(renderHtmlReport(report)).toContain('&#10003; </span>ok');
    expect(renderPlainTextReport(report)).toContain('Off-site copy: [OK] ok');
    const cron = { ...base, sections: [{ title: 'CRON', items: [{ label: 'Daily email', value: 'ran OK', tone: 'success' as const }] }] };
    expect(renderHtmlReport(cron)).not.toContain('&#10003; </span>');
    expect(renderPlainTextReport(cron)).toContain('Daily email: ran OK');
  });

  it('lets a warning tone win over a checkmark', () => {
    const report = {
      ...base,
      sections: [{ title: 'BACKUP STATUS', items: [{ label: 'Off-site copy', value: 'stale', tone: 'warning' as const, checkmark: true }] }],
    };
    expect(renderHtmlReport(report)).not.toContain('&#10003; </span>');
    expect(renderPlainTextReport(report)).toContain('[!] stale');
    expect(renderPlainTextReport(report)).not.toContain('[OK]');
  });
});

describe('daily report restart notice', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const collect = (marker: string) => {
    vi.stubEnv('REBOOT_REQUIRED_FILE', marker);
    return collectDailyReport({ repoRoot: scratchDir('daily-report-restart-'), now: new Date(Date.UTC(2026, 1, 4)) });
  };

  it('shows the restart section, with the packages, when the server marked a reboot as required', () => {
    const marker = path.join(scratchDir('reboot-marker-'), 'reboot-required');
    writeFileSync(marker, '*** System restart required ***\n');
    writeFileSync(`${marker}.pkgs`, 'linux-image-6.8.0-151-generic\nlinux-base\n');
    const report = collect(marker);
    expect(report.restart?.title).toBe('RESTART NEEDED');
    expect(report.restart?.items[1]?.value).toBe('linux-image-6.8.0-151-generic, linux-base');
  });

  it('reads a messy package list (blank lines, CRLF, padding)', () => {
    const marker = path.join(scratchDir('reboot-marker-'), 'reboot-required');
    writeFileSync(marker, '');
    writeFileSync(`${marker}.pkgs`, '  linux-base \n\n\nlibc6\r\n');
    expect(collect(marker).restart?.items[1]?.value).toBe('linux-base, libc6');
  });

  it('adds a summary line and a YES row for the pending restart, and no YES when none is pending', () => {
    const marker = path.join(scratchDir('reboot-marker-'), 'reboot-required');
    writeFileSync(marker, '');
    const pending = collect(marker);
    expect(pending.summary).toContainEqual({ label: 'System', value: 'Restart needed', tone: 'warning' });
    expect(renderPlainTextReport(pending)).toMatch(/Reboot Required: YES/);
    const clear = collect(path.join(scratchDir('reboot-marker-'), 'absent'));
    expect(clear.summary.find((item) => item.value === 'Restart needed')).toBeUndefined();
    expect(renderPlainTextReport(clear)).toMatch(/Reboot Required: No/);
  });

  it('logs a package list that cannot be read for a reason other than being absent', () => {
    const marker = path.join(scratchDir('reboot-marker-'), 'reboot-required');
    writeFileSync(marker, '');
    mkdirSync(`${marker}.pkgs`);
    const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    expect(collect(marker).restart?.items).toHaveLength(1);
    expect(stderr).toHaveBeenCalledWith(expect.stringContaining('reboot packages failed'));
  });

  it('does not log when the package list is simply absent', () => {
    const marker = path.join(scratchDir('reboot-marker-'), 'reboot-required');
    writeFileSync(marker, '');
    const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    collect(marker);
    expect(stderr).not.toHaveBeenCalledWith(expect.stringContaining('reboot packages failed'));
  });

  it('still shows it when the package list is missing', () => {
    const marker = path.join(scratchDir('reboot-marker-'), 'reboot-required');
    writeFileSync(marker, '');
    expect(collect(marker).restart?.items).toHaveLength(1);
  });

  it('has no restart section when no reboot is required', () => {
    expect(collect(path.join(scratchDir('reboot-marker-'), 'absent')).restart).toBeUndefined();
  });
});

describe('parseFail2banJailStatus', () => {
  it('reads the current and total ban counts', () => {
    expect(parseFail2banJailStatus(jailStatus(2, 17))).toEqual({ current: 2, total: 17 });
    expect(parseFail2banJailStatus(jailStatus(0, 0))).toEqual({ current: 0, total: 0 });
  });

  it('reads counts of more than one digit', () => {
    expect(parseFail2banJailStatus(jailStatus(12, 1234567))).toEqual({ current: 12, total: 1234567 });
  });

  it('reads counts separated by spaces instead of a tab', () => {
    expect(parseFail2banJailStatus('|- Currently banned: 3\n`- Total banned:   9')).toEqual({ current: 3, total: 9 });
  });

  it('returns null when the jail does not exist, fail2ban cannot be read, or there is no output', () => {
    expect(parseFail2banJailStatus(missingJail)).toBeNull();
    expect(parseFail2banJailStatus(permissionDenied)).toBeNull();
    expect(parseFail2banJailStatus('')).toBeNull();
  });

  it('returns null unless both counts are present', () => {
    expect(parseFail2banJailStatus('   |- Currently banned:\t3')).toBeNull();
    expect(parseFail2banJailStatus('   |- Total banned:\t3')).toBeNull();
  });
});

describe('summarizeFail2banBans', () => {
  const statuses = (byJail: Record<string, string>) => (jail: string) => byJail[jail] ?? '';

  it('counts the SSH jail and the scanner jail, as a sum and a split', () => {
    const summary = summarizeFail2banBans(
      statuses({ sshd: jailStatus(11, 40, 'sshd'), 'nginx-scanner': jailStatus(20, 80) }),
    );

    expect(summary).toEqual({ currentlyBanned: '31 (SSH 11, scanners 20)', totalBans: '120 (SSH 40, scanners 80)', unreadable: [] });
  });

  it('shows scanner bans even when the SSH jail has none', () => {
    const summary = summarizeFail2banBans(
      statuses({ sshd: jailStatus(0, 0, 'sshd'), 'nginx-scanner': jailStatus(5, 5) }),
    );

    expect(summary.currentlyBanned).toBe('5 (SSH 0, scanners 5)');
  });

  it('lists a jail that cannot be read, with fail2ban\'s first line as the reason, and counts the rest', () => {
    expect(
      summarizeFail2banBans(statuses({ sshd: jailStatus(1, 4, 'sshd'), 'nginx-scanner': missingJail })),
    ).toEqual({
      currentlyBanned: '1 (SSH 1)',
      totalBans: '4 (SSH 4)',
      unreadable: [{ jail: 'nginx-scanner', label: 'scanners', detail: missingJail }],
    });
    expect(
      summarizeFail2banBans(statuses({ sshd: permissionDenied, 'nginx-scanner': jailStatus(2, 8) })),
    ).toEqual({
      currentlyBanned: '2 (scanners 2)',
      totalBans: '8 (scanners 8)',
      unreadable: [{ jail: 'sshd', label: 'SSH', detail: permissionDenied }],
    });
  });

  it('gives a reason when a jail printed nothing, and skips blank lines before the first real one', () => {
    const summary = summarizeFail2banBans(statuses({ sshd: '\n  \n', 'nginx-scanner': `\n${missingJail}\nmore` }));

    expect(summary.unreadable).toEqual([
      { jail: 'sshd', label: 'SSH', detail: 'no output (fail2ban-client missing, not run as root, or timed out)' },
      { jail: 'nginx-scanner', label: 'scanners', detail: missingJail },
    ]);
  });

  it('has no counts when no jail can be read', () => {
    const summary = summarizeFail2banBans(statuses({}));

    expect(summary.currentlyBanned).toBeNull();
    expect(summary.totalBans).toBeNull();
    expect(summary.unreadable.map((entry) => entry.jail)).toEqual(['sshd', 'nginx-scanner']);
  });

  it('asks for each jail by name, SSH first', () => {
    const asked: string[] = [];
    summarizeFail2banBans((jail) => {
      asked.push(jail);
      return '';
    });

    expect(asked).toEqual(['sshd', 'nginx-scanner']);
    expect(FAIL2BAN_JAILS.map((jail) => jail.name)).toEqual(['sshd', 'nginx-scanner']);
  });
});

describe('daily report security summary', () => {
  /** Runs the live collector with fail2ban answering as given; `daemon` is what `systemctl is-active fail2ban` says. */
  function securitySection(statusByJail: Record<string, string>, daemon = 'active') {
    const statusCalls: Array<{ command: string; jail: string; timeout: unknown }> = [];
    vi.mocked(execFileSync).mockImplementation((command, args, options) => {
      if (command === 'systemctl' && args?.[1] === 'fail2ban') {
        return daemon;
      }
      const script = String(args?.[1] ?? '');
      if (script.includes('fail2ban-client status')) {
        const jail = String(args?.[3]);
        statusCalls.push({ command: String(command), jail, timeout: (options as { timeout?: number } | undefined)?.timeout });
        return statusByJail[jail] ?? '';
      }
      return '';
    });
    // The other collectors fail loudly on stderr when their commands and files are missing.
    const write = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const report = collectDailyReport({ repoRoot: scratchDir('daily-report-security-'), now: new Date(Date.UTC(2026, 1, 4)) });
    const logged = write.mock.calls.map(([chunk]) => String(chunk)).filter((line) => line.includes('fail2ban'));
    // Rows are compared without the 30-day chart attached to them.
    const items = (report.sections.find((entry) => entry.title === 'SECURITY SUMMARY')?.items ?? []).map(({ chart: _chart, ...row }) => row);
    return { items, logged, statusCalls, report };
  }

  it('shows the bans from both jails under the existing labels, reading each jail once with a timeout', () => {
    const { items, logged, statusCalls } = securitySection({ sshd: jailStatus(0, 3, 'sshd'), 'nginx-scanner': jailStatus(2, 2) });

    expect(items).toContainEqual({ label: 'Fail2ban Currently Banned', value: '2 (SSH 0, scanners 2)' });
    expect(items).toContainEqual({ label: 'Fail2ban Total Bans', value: '5 (SSH 3, scanners 2)' });
    expect(items.some((item) => item.tone === 'warning')).toBe(false);
    expect(logged).toEqual([]);
    expect(statusCalls).toEqual([
      { command: 'bash', jail: 'sshd', timeout: 10_000 },
      { command: 'bash', jail: 'nginx-scanner', timeout: 10_000 },
    ]);
  });

  it('shows a warning row and logs the reason when one jail cannot be read, instead of dropping it', () => {
    const { items, logged, report } = securitySection({ sshd: jailStatus(1, 4, 'sshd'), 'nginx-scanner': missingJail });

    expect(items).toContainEqual({ label: 'Fail2ban Currently Banned', value: '1 (SSH 1)' });
    expect(items).toContainEqual({
      label: 'Fail2ban scanners jail',
      value: 'unavailable - see the daily-report log',
      tone: 'warning',
    });
    expect(logged).toEqual([`[daily-report] fail2ban nginx-scanner jail failed: ${missingJail}\n`]);
    expect(renderPlainTextReport(report)).toContain('unavailable - see the daily-report log');
  });

  it('warns about both jails, with no counts, when fail2ban is running but nothing can be read', () => {
    const { items, logged } = securitySection({ sshd: permissionDenied, 'nginx-scanner': permissionDenied });

    expect(items.map((item) => item.label)).toEqual(['Failed SSH Attempts', 'Fail2ban SSH jail', 'Fail2ban scanners jail']);
    expect(items.filter((item) => item.tone === 'warning')).toHaveLength(2);
    expect(logged).toEqual([
      `[daily-report] fail2ban sshd jail failed: ${permissionDenied}\n`,
      `[daily-report] fail2ban nginx-scanner jail failed: ${permissionDenied}\n`,
    ]);
  });

  it('shows no ban lines and logs nothing when fail2ban is not running', () => {
    const { items, logged } = securitySection({}, 'inactive');
    const labels = items.map((item) => item.label);

    expect(labels).toContain('Failed SSH Attempts');
    expect(labels.filter((label) => label?.startsWith('Fail2ban'))).toEqual([]);
    expect(logged).toEqual([]);
  });
});

describe('the nightly cron jobs section', () => {
  const now = new Date('2026-11-14T08:00:00Z');
  const epoch = (iso: string): number => Date.parse(iso) / 1000;
  const job = { name: 'daily-email', label: 'Daily email (06:15 UTC)' };
  const stateDirWith = (files: Record<string, string>): string => {
    const dir = scratchDir('cron-state-');
    for (const [name, text] of Object.entries(files)) writeFileSync(path.join(dir, `${name}.state`), text);
    return dir;
  };
  const state = (lines: Record<string, number>): string => `${Object.entries(lines).map(([key, value]) => `${key}=${value}`).join('\n')}\n`;
  const ranFine = state({ last_start: epoch('2026-11-14T06:15:00Z'), last_end: epoch('2026-11-14T06:15:09Z'), last_status: 0, last_success: epoch('2026-11-14T06:15:09Z'), failures: 0 });

  it('parses the state file and ignores lines that are not whole numbers', () => {
    expect(parseCronJobState(`${ranFine}last_status=abc\nnoise\n`)).toEqual({
      lastStart: epoch('2026-11-14T06:15:00Z'),
      lastEnd: epoch('2026-11-14T06:15:09Z'),
      lastStatus: 0,
      lastSuccess: epoch('2026-11-14T06:15:09Z'),
      failures: 0,
    });
    expect(parseCronJobState('')).toEqual({ lastStart: null, lastEnd: null, lastStatus: null, lastSuccess: null, failures: 0 });
  });

  it('shows a job that ran fine without a flag', () => {
    expect(cronJobItem(job, stateDirWith({ 'daily-email': ranFine }), now)).toEqual({ label: job.label, value: 'ran OK 2026-11-14 06:15 UTC', tone: 'success' });
  });

  it('flags a job that never ran: no state file, or an empty one', () => {
    for (const dir of [scratchDir('cron-state-'), stateDirWith({ 'daily-email': '' })]) {
      const item = cronJobItem(job, dir, now);
      expect(item.tone).toBe('warning');
      expect(item.value).toContain('NEVER RAN');
    }
  });

  it('flags a job with no successful run in the last 26 hours, even one that ran fine two days ago', () => {
    const old = state({ last_start: epoch('2026-11-12T06:15:00Z'), last_end: epoch('2026-11-12T06:15:09Z'), last_status: 0, last_success: epoch('2026-11-12T06:15:09Z'), failures: 0 });
    const item = cronJobItem(job, stateDirWith({ 'daily-email': old }), now);
    expect(item.tone).toBe('critical');
    expect(item.value).toBe('NO SUCCESSFUL RUN in the last 26 hours: last success 2026-11-12 06:15 UTC');
    // 26 hours is the edge: a success at exactly 26 hours is still fine, a second later is not
    const edge = (seconds: number) => state({ last_start: 1, last_end: 1, last_status: 0, last_success: epoch('2026-11-14T08:00:00Z') - 26 * 3600 - seconds, failures: 0 });
    expect(cronJobItem(job, stateDirWith({ 'daily-email': edge(0) }), now).tone).toBe('success');
    expect(cronJobItem(job, stateDirWith({ 'daily-email': edge(1) }), now).tone).toBe('critical');
  });

  it('flags a job that ran and failed, with its exit status and the failures in a row', () => {
    const failed = state({ last_start: epoch('2026-11-14T06:15:00Z'), last_end: epoch('2026-11-14T06:15:02Z'), last_status: 1, failures: 2 });
    const item = cronJobItem(job, stateDirWith({ 'daily-email': failed }), now);
    expect(item.tone).toBe('critical');
    expect(item.value).toBe('NO SUCCESSFUL RUN in the last 26 hours: the last run failed with exit status 1 at 2026-11-14 06:15 UTC (2 in a row); no successful run recorded');
  });

  it('warns, not critical, when the last run failed but an earlier one succeeded within 26 hours', () => {
    const mixed = state({ last_start: epoch('2026-11-14T07:00:00Z'), last_end: epoch('2026-11-14T07:00:02Z'), last_status: 2, last_success: epoch('2026-11-13T07:00:00Z'), failures: 1 });
    const item = cronJobItem(job, stateDirWith({ 'daily-email': mixed }), now);
    expect(item.tone).toBe('warning');
    expect(item.value).toContain('the last run failed with exit status 2');
    expect(item.value).toContain('last success 2026-11-13 07:00 UTC');
  });

  it('says a run started and did not finish', () => {
    const killed = state({ last_start: epoch('2026-11-14T06:15:00Z'), last_success: epoch('2026-11-13T06:15:09Z'), failures: 0 });
    const item = cronJobItem(job, stateDirWith({ 'daily-email': killed }), now);
    expect(item.tone).toBe('warning');
    expect(item.value).toContain('started 2026-11-14 06:15 UTC and did not finish');
  });

  it('logs a state file that cannot be read, and flags the job', () => {
    const write = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const dir = scratchDir('cron-state-');
    mkdirSync(path.join(dir, 'daily-email.state'));

    const item = cronJobItem(job, dir, now);

    expect(item.tone).toBe('warning');
    expect(write.mock.calls.map(([chunk]) => String(chunk)).join('')).toContain('[daily-report] cron job daily-email state failed');
  });

  it('builds one row per job and counts the flagged ones', () => {
    const dir = stateDirWith({ 'law-of-day': ranFine, 'daily-email': ranFine });

    const { section, flagged } = buildCronJobsSection(dir, now);

    expect(section.title).toBe('NIGHTLY CRON JOBS');
    expect(section.items.map((item) => item.label)).toEqual(CRON_JOBS.map((cron) => cron.label));
    expect(flagged.map((item) => item.label)).toEqual(['Daily push (06:20 UTC)']);
  });

  it('puts the section in the live report, and a flag in the at-a-glance summary', () => {
    vi.mocked(execFileSync).mockImplementation(() => '' as never);
    vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const repoRoot = scratchDir('daily-report-cron-');
    mkdirSync(path.join(repoRoot, 'backend/logs/cron-state'), { recursive: true });
    writeFileSync(path.join(repoRoot, 'backend/logs/cron-state/law-of-day.state'), ranFine);

    const report = collectDailyReport({ repoRoot, now });

    expect(report.sections.find((candidate) => candidate.title === 'NIGHTLY CRON JOBS')?.items).toHaveLength(3);
    expect(report.summary).toContainEqual({ label: 'Cron jobs', value: 'Daily email (06:15 UTC), Daily push (06:20 UTC): needs attention', tone: 'warning' });
    expect(renderPlainTextReport(report)).toContain('NIGHTLY CRON JOBS');

    const healthy = scratchDir('daily-report-cron-ok-');
    mkdirSync(path.join(healthy, 'backend/logs/cron-state'), { recursive: true });
    for (const cron of CRON_JOBS) writeFileSync(path.join(healthy, `backend/logs/cron-state/${cron.name}.state`), ranFine);
    expect(collectDailyReport({ repoRoot: healthy, now }).summary.find((item) => item.label === 'Cron jobs')).toBeUndefined();
  });
});

describe('daily report attack summary row', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function securityRow(summary: Record<string, unknown>) {
    vi.mocked(execFileSync).mockImplementation((_command, args) => {
      if (String(args?.[0]).endsWith('log-analyzer.sh')) {
        return JSON.stringify({
          summary: { totalRequests: 10, errors4xx: 0, errors5xx: 0, attackLines: [], ...summary },
          statusCodes: [],
          topUrls: [],
          topIps: [],
          suspiciousUserAgents: [],
          securityFindings: [],
          applicationErrors: [],
        });
      }
      return '';
    });
    vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const report = collectDailyReport({ repoRoot: scratchDir('daily-report-attacks-'), now: new Date(Date.UTC(2026, 1, 4)) });
    return report.summary.find((item) => item.label === 'Security');
  }

  it('keeps the warning tone when every attack attempt was blocked', () => {
    expect(securityRow({ totalAttackAttempts: 4, servedAttackAttempts: 0 })).toEqual({
      label: 'Security',
      value: '4 attack attempts on 2026-02-03',
      tone: 'warning',
    });
  });

  it('escalates to critical and names the count when an attempt was answered with 2xx/3xx', () => {
    expect(securityRow({ totalAttackAttempts: 4, servedAttackAttempts: 1 })).toEqual({
      label: 'Security',
      value: '4 attack attempts on 2026-02-03, 1 answered with 2xx/3xx',
      tone: 'critical',
    });
  });

  it('keeps the warning tone when the analyzer predates served counts', () => {
    expect(securityRow({ totalAttackAttempts: 4 })).toMatchObject({ value: '4 attack attempts on 2026-02-03', tone: 'warning' });
  });

  it('asks the analyzer for the previous day and records its numbers under that day', () => {
    const history = path.join(scratchDir('daily-report-log-day-'), 'history.json');
    vi.stubEnv('REPORT_HISTORY_FILE', history);
    securityRow({ totalAttackAttempts: 4 });
    const call = vi.mocked(execFileSync).mock.calls.find(([, args]) => String(args?.[0]).endsWith('log-analyzer.sh'));
    expect((call?.[2] as { env: NodeJS.ProcessEnv }).env.LOG_ANALYZER_DATE).toBe('03/Feb/2026');
    const days = JSON.parse(readFileSync(history, 'utf8')) as Array<{ date: string; fullDay?: boolean; values: Record<string, number> }>;
    expect(days.find((day) => day.date === '2026-02-03')).toMatchObject({ fullDay: true, values: { attacks: 4, requests: 10 } });
    expect(days.find((day) => day.date === '2026-02-04')?.values.attacks).toBeUndefined();
  });

  it('shows no security row without attack attempts', () => {
    expect(securityRow({ totalAttackAttempts: 0, servedAttackAttempts: 0 })).toBeUndefined();
  });
});

describe('collectTrafficSummary', () => {
  const realExec = async () => (await vi.importActual<typeof import('node:child_process')>('node:child_process')).execFileSync;
  const DAY = new Date(Date.UTC(2026, 10, 4));
  const line = (date: string, bytes: number) => `1.1.1.1 - - [${date}:10:00:00 +0000] "GET / HTTP/1.1" 200 ${bytes} "-" "[04/Nov/2026: x"\n`;

  it('counts one day across the current log and its rotations', async () => {
    vi.mocked(execFileSync).mockImplementation(await realExec());
    const log = path.join(scratchDir('traffic-log-'), 'access.log');
    writeFileSync(`${log}.2.gz`, gzipSync(line('04/Nov/2026', 1048576)));
    writeFileSync(`${log}.1`, line('04/Nov/2026', 524288) + line('03/Nov/2026', 9999999));
    writeFileSync(log, line('05/Nov/2026', 9999999));
    expect(collectTrafficSummary(log, DAY)).toBe('Total Requests: 2\nBandwidth: 1.50MB');
  });

  it('is empty when there is no log to read', async () => {
    vi.mocked(execFileSync).mockImplementation(await realExec());
    expect(collectTrafficSummary('/nonexistent/access.log', DAY)).toBe('');
  });

  it('is empty and logs why when bash cannot run', () => {
    vi.mocked(execFileSync).mockImplementation(() => {
      throw new Error('bash: not found');
    });
    const write = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    expect(collectTrafficSummary('/log', DAY)).toBe('');
    expect(write).toHaveBeenCalledWith('[daily-report] traffic summary failed: bash: not found\n');
  });
});

describe('signup protection section', () => {
  // The report runs at 5 AM UTC on the 5th and covers the whole of the 4th
  const NOW = new Date(Date.UTC(2026, 10, 5, 5));
  const DAY = previousUtcDay(NOW);
  const realExec = async () => (await vi.importActual<typeof import('node:child_process')>('node:child_process')).execFileSync;

  it('reports the last complete UTC day, also across a month and a year boundary', () => {
    expect(DAY.toISOString()).toBe('2026-11-04T00:00:00.000Z');
    expect(previousUtcDay(new Date(Date.UTC(2026, 11, 1, 5))).toISOString()).toBe('2026-11-30T00:00:00.000Z');
    expect(previousUtcDay(new Date(Date.UTC(2027, 0, 1, 5))).toISOString()).toBe('2026-12-31T00:00:00.000Z');
  });

  it('names the nginx timestamp prefix for the UTC day, zero padded', () => {
    expect(nginxDayPrefix(DAY)).toBe('[04/Nov/2026:');
    expect(nginxDayPrefix(new Date(Date.UTC(2027, 0, 31)))).toBe('[31/Jan/2027:');
  });

  describe('parseSignupRequestStats', () => {
    it('sorts the statuses and ignores anything that is not a status line', () => {
      expect(parseSignupRequestStats('202 20\n400 31\n429 2\n502 1\n503 4\nnoise\n\n')).toEqual({
        attempts: 58, accepted: 20, refused: 31, rateLimited: 2, failed: 5,
      });
      expect(parseSignupRequestStats('')).toEqual({ attempts: 0, accepted: 0, refused: 0, rateLimited: 0, failed: 0 });
    });

    it('returns null when the log could not be read', () => {
      expect(parseSignupRequestStats('UNREADABLE\n')).toBeNull();
    });
  });

  describe('collectSignupRequestStats', () => {
    it('counts only the day\'s POSTs to the signup endpoint, by status, with the real pipeline', async () => {
      vi.mocked(execFileSync).mockImplementation(await realExec());
      const dir = scratchDir('signup-log-');
      const log = path.join(dir, 'access.log');
      writeFileSync(log, [
        '1.1.1.1 - - [04/Nov/2026:00:03:07 +0000] "POST /api/v1/subscriptions HTTP/1.1" 202 40 "https://murphys-laws.com/" "Mozilla/4.0"',
        '1.1.1.2 - - [04/Nov/2026:01:03:07 +0000] "POST /api/v1/subscriptions HTTP/2.0" 400 40 "-" "x"',
        '1.1.1.2 - - [04/Nov/2026:01:04:07 +0000] "POST /api/v1/subscriptions HTTP/2.0" 400 40 "-" "x"',
        '1.1.1.3 - - [04/Nov/2026:02:03:07 +0000] "POST /api/v1/subscriptions HTTP/1.1" 429 40 "-" "x"',
        '1.1.1.4 - - [04/Nov/2026:03:03:07 +0000] "POST /api/v1/subscriptions HTTP/1.1" 502 40 "-" "x"',
        '1.1.1.5 - - [04/Nov/2026:04:03:07 +0000] "GET /api/v1/subscriptions/token HTTP/1.1" 200 40 "-" "x"',
        '1.1.1.5 - - [04/Nov/2026:04:04:07 +0000] "POST /api/v1/subscriptions/other HTTP/1.1" 202 40 "-" "x"',
        '1.1.1.6 - - [04/Nov/2026:05:03:07 +0000] "GET / HTTP/1.1" 200 40 "-" "POST /api/v1/subscriptions in a user agent"',
        '1.1.1.7 - - [05/Nov/2026:00:00:01 +0000] "POST /api/v1/subscriptions HTTP/1.1" 202 40 "-" "x"',
        '1.1.1.8 - - [03/Nov/2026:23:59:59 +0000] "POST /api/v1/subscriptions HTTP/1.1" 202 40 "-" "x"',
        '',
      ].join('\n'));
      expect(collectSignupRequestStats(log, DAY)).toEqual({ attempts: 5, accepted: 1, refused: 2, rateLimited: 1, failed: 1 });
    });

    it('counts the URL with a trailing slash or a query string, and ignores a day mentioned outside the timestamp', async () => {
      vi.mocked(execFileSync).mockImplementation(await realExec());
      const log = path.join(scratchDir('signup-log-'), 'access.log');
      writeFileSync(log, [
        '1.1.1.1 - - [04/Nov/2026:00:03:07 +0000] "POST /api/v1/subscriptions/ HTTP/1.1" 202 40 "-" "x"',
        '1.1.1.1 - - [04/Nov/2026:00:03:08 +0000] "POST /api/v1/subscriptions?cb=1 HTTP/1.1" 400 40 "-" "x"',
        '1.1.1.1 - - [04/Nov/2026:00:03:09 +0000] "POST /api/v1/subscriptions/?cb=1 HTTP/1.1" 400 40 "-" "x"',
        '1.1.1.2 - - [05/Nov/2026:00:03:07 +0000] "POST /api/v1/subscriptions HTTP/1.1" 202 40 "https://x.example/[04/Nov/2026:" "[04/Nov/2026: agent"',
        '',
      ].join('\n'));
      expect(collectSignupRequestStats(log, DAY)).toEqual({ attempts: 3, accepted: 1, refused: 2, rateLimited: 0, failed: 0 });
    });

    it('reads the rotated log too: nginx rotates at midnight UTC, so the report finds the whole day in access.log.1', async () => {
      vi.mocked(execFileSync).mockImplementation(await realExec());
      const dir = scratchDir('signup-log-');
      const line = (day: string, status: number) => `1.1.1.1 - - [${day}:10:00:00 +0000] "POST /api/v1/subscriptions HTTP/1.1" ${status} 40 "-" "x"`;
      const fourth = Array.from({ length: 12 }, () => line('04/Nov/2026', 400));
      writeFileSync(path.join(dir, 'access.log'), [line('05/Nov/2026', 202), ''].join('\n'));
      writeFileSync(path.join(dir, 'access.log.1'), [line('03/Nov/2026', 202), ...fourth, line('04/Nov/2026', 202), ''].join('\n'));
      // Twelve identical lines make uniq -c pad its counts, which the parser has to read
      expect(collectSignupRequestStats(path.join(dir, 'access.log'), DAY)).toEqual({ attempts: 13, accepted: 1, refused: 12, rateLimited: 0, failed: 0 });
      // Part of the day in each file adds up
      writeFileSync(path.join(dir, 'access.log'), [line('04/Nov/2026', 429), ''].join('\n'));
      expect(collectSignupRequestStats(path.join(dir, 'access.log'), DAY)).toEqual({ attempts: 14, accepted: 1, refused: 12, rateLimited: 1, failed: 0 });
    });

    it('works when only the rotated log exists, or only the current one', async () => {
      vi.mocked(execFileSync).mockImplementation(await realExec());
      const dir = scratchDir('signup-log-');
      const line = '1.1.1.1 - - [04/Nov/2026:10:00:00 +0000] "POST /api/v1/subscriptions HTTP/1.1" 202 40 "-" "x"\n';
      writeFileSync(path.join(dir, 'access.log.1'), line);
      expect(collectSignupRequestStats(path.join(dir, 'access.log'), DAY)?.accepted).toBe(1);
      writeFileSync(path.join(dir, 'access.log'), line);
      rmSync(path.join(dir, 'access.log.1'));
      expect(collectSignupRequestStats(path.join(dir, 'access.log'), DAY)?.accepted).toBe(1);
    });

    it('counts zero when nothing was posted that day', async () => {
      vi.mocked(execFileSync).mockImplementation(await realExec());
      const log = path.join(scratchDir('signup-log-'), 'access.log');
      writeFileSync(log, '1.1.1.1 - - [03/Nov/2026:00:03:07 +0000] "GET / HTTP/1.1" 200 40 "-" "x"\n');
      expect(collectSignupRequestStats(log, DAY)).toEqual({ attempts: 0, accepted: 0, refused: 0, rateLimited: 0, failed: 0 });
    });

    it('logs and returns null when the access log is missing', async () => {
      vi.mocked(execFileSync).mockImplementation(await realExec());
      const write = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
      expect(collectSignupRequestStats('/nonexistent/access.log', DAY)).toBeNull();
      expect(write).toHaveBeenCalledWith('[daily-report] signup request counts failed: cannot read /nonexistent/access.log or /nonexistent/access.log.1\n');
    });

    it('logs and returns null when the command fails', () => {
      vi.mocked(execFileSync).mockImplementation(() => {
        throw new Error('bash: not found');
      });
      const write = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
      expect(collectSignupRequestStats('/log', DAY)).toBeNull();
      expect(write).toHaveBeenCalledWith('[daily-report] signup request counts failed: bash: not found\n');
    });
  });

  describe('collectSignupDbStats', () => {
    it('reads the four counts for the UTC day', () => {
      vi.mocked(execFileSync).mockReturnValue('12|3|400|5\n');
      expect(collectSignupDbStats('/db', DAY)).toEqual({ emailsSent: 12, confirmedThatDay: 3, pending: 400, suppressed: 5 });
      const sql = String(vi.mocked(execFileSync).mock.calls.at(-1)?.[1]?.[1]);
      expect(sql).toContain("FROM confirmation_sends WHERE ok = 1 AND sent_at >= '2026-11-04 00:00:00' AND sent_at < '2026-11-05 00:00:00'");
      expect(sql).toContain("confirmed_at >= '2026-11-04 00:00:00' AND confirmed_at < '2026-11-05 00:00:00'");
    });

    it('logs and returns null for unexpected output or a failure', () => {
      const write = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
      vi.mocked(execFileSync).mockReturnValue('oops');
      expect(collectSignupDbStats('/db', DAY)).toBeNull();
      expect(write).toHaveBeenCalledWith('[daily-report] signup database counts failed: unexpected sqlite3 output: "oops"\n');
      vi.mocked(execFileSync).mockImplementation(() => {
        throw new Error('no such table: email_suppressions');
      });
      expect(collectSignupDbStats('/db', DAY)).toBeNull();
      expect(write).toHaveBeenCalledWith('[daily-report] signup database counts failed: no such table: email_suppressions\n');
    });

    it('reads zeros from an empty migrated database', async () => {
      vi.mocked(execFileSync).mockImplementation(await realExec());
      const file = path.join(scratchDir('signup-db-'), 'murphys.db');
      createMigratedDb({ path: file }).close();
      expect(collectSignupDbStats(file, DAY)).toEqual({ emailsSent: 0, confirmedThatDay: 0, pending: 0, suppressed: 0 });
    });

    it('works against the real migrated schema through the sqlite3 CLI', async () => {
      vi.mocked(execFileSync).mockImplementation(await realExec());
      const file = path.join(scratchDir('signup-db-'), 'murphys.db');
      const db = createMigratedDb({ path: file });
      const insert = db.prepare('INSERT INTO email_subscriptions (email, token, status, confirmed_at) VALUES (?, ?, ?, ?)');
      insert.run('a@example.com', 'a'.repeat(48), 'pending', null);
      insert.run('b@example.com', 'b'.repeat(48), 'confirmed', '2026-11-04 05:00:00');
      insert.run('c@example.com', 'c'.repeat(48), 'pending', null);
      insert.run('d@example.com', 'd'.repeat(48), 'pending', null);
      // Exactly at the start of the day counts; a confirmation on another day does not
      insert.run('e@example.com', 'e'.repeat(48), 'confirmed', '2026-11-05 00:00:00');
      insert.run('f@example.com', 'f'.repeat(48), 'confirmed', '2026-11-03 23:59:59');
      // Sends are counted from the send record: successes inside the day, not failures and not the neighbouring days,
      // whatever a later resend did to the subscription row
      const send = db.prepare('INSERT INTO confirmation_sends (sent_at, ok) VALUES (?, ?)');
      send.run('2026-11-04 00:00:00', 1);
      send.run('2026-11-04 03:00:00', 1);
      send.run('2026-11-04 04:00:00', 1);
      send.run('2026-11-04 05:00:00', 0);
      send.run('2026-11-03 23:59:59', 1);
      send.run('2026-11-05 00:00:00', 1);
      db.prepare("INSERT INTO email_suppressions (email, reason) VALUES ('x@example.com', 'spam report')").run();
      db.close();
      expect(collectSignupDbStats(file, DAY)).toEqual({ emailsSent: 3, confirmedThatDay: 1, pending: 3, suppressed: 1 });
    });
  });

  describe('buildSignupProtectionSection', () => {
    const requests = { attempts: 60, accepted: 20, refused: 38, rateLimited: 1, failed: 1 };
    const db = { emailsSent: 6, confirmedThatDay: 3, pending: 40, suppressed: 5 };
    const row = (built: ReturnType<typeof buildSignupProtectionSection>, label: string) => built.items.find((item) => item.label === label);

    it('shows the counts and what the 202s were', () => {
      const built = buildSignupProtectionSection(db, requests, '2026-11-04');
      expect(built.title).toBe('SIGNUP PROTECTION');
      expect(row(built, 'Signup Attempts')?.value).toBe('60 on 2026-11-04 (UTC)');
      expect(row(built, 'Refused (400: bad token, check, email or body)')?.value).toBe('38');
      expect(row(built, 'Rate Limited')?.value).toBe('1');
      expect(row(built, 'Failed (502/503: email or Turnstile unavailable)')).toMatchObject({ value: '1', tone: 'warning' });
      expect(row(built, 'Answered 202, No Email')?.value).toMatch(/^14 /);
      expect(row(built, 'Confirmation Emails Sent')).toMatchObject({ value: '6 (3 confirmed that day)', tone: 'neutral' });
      expect(row(built, 'Unconfirmed Addresses')?.value).toBe('40');
      expect(row(built, 'Suppressed Addresses')?.value).toBe('5');
      expect(row(built, 'Assessment')).toBeUndefined();
    });

    it('does not warn about a failed count of zero, and never shows a negative 202 count', () => {
      const built = buildSignupProtectionSection({ ...db, emailsSent: 9 }, { ...requests, accepted: 2, failed: 0 }, '2026-11-04');
      expect(row(built, 'Failed (502/503: email or Turnstile unavailable)')?.tone).toBe('neutral');
      expect(row(built, 'Answered 202, No Email')?.value).toMatch(/^0 /);
    });

    it('does not blame bots for an email outage: nothing was sent, so the sent count is zero whatever failed', () => {
      const outage = buildSignupProtectionSection({ ...db, emailsSent: 0, confirmedThatDay: 0 }, { ...requests, accepted: 0, failed: 12 }, '2026-11-04');
      expect(row(outage, 'Confirmation Emails Sent')).toMatchObject({ value: '0 (0 confirmed that day)', tone: 'neutral' });
      expect(row(outage, 'Failed (502/503: email or Turnstile unavailable)')).toMatchObject({ value: '12', tone: 'warning' });
      expect(row(outage, 'Assessment')).toBeUndefined();
    });

    it('suggests Turnstile when many confirmation emails get few confirmations', () => {
      const built = buildSignupProtectionSection({ ...db, emailsSent: SIGNUP_EMAIL_WARN_THRESHOLD, confirmedThatDay: 1 }, { ...requests, failed: 0 }, '2026-11-04');
      expect(row(built, 'Confirmation Emails Sent')?.tone).toBe('warning');
      expect(row(built, 'Assessment')).toMatchObject({ tone: 'warning', value: expect.stringContaining('Turnstile') });
    });

    it('stays quiet when many emails are mostly confirmed, or when there are only a few', () => {
      expect(row(buildSignupProtectionSection({ ...db, emailsSent: 10, confirmedThatDay: 5 }, { ...requests, failed: 0 }, '2026-11-04'), 'Assessment')).toBeUndefined();
      expect(row(buildSignupProtectionSection({ ...db, emailsSent: 9, confirmedThatDay: 0 }, { ...requests, failed: 0 }, '2026-11-04'), 'Assessment')).toBeUndefined();
    });

    it('flags each source that is unavailable and still shows the other', () => {
      const noLog = buildSignupProtectionSection(db, null, '2026-11-04');
      expect(row(noLog, 'Signup Attempts')).toMatchObject({ tone: 'warning', value: expect.stringContaining('Unavailable') });
      expect(row(noLog, 'Unconfirmed Addresses')?.value).toBe('40');
      const noDb = buildSignupProtectionSection(null, requests, '2026-11-04');
      expect(row(noDb, 'Confirmation Emails')).toMatchObject({ tone: 'warning', value: expect.stringContaining('Unavailable') });
      expect(row(noDb, 'Signup Attempts')?.value).toBe('60 on 2026-11-04 (UTC)');
      expect(row(noDb, 'Answered 202, No Email')).toBeUndefined();
    });
  });

  describe('in the live report', () => {
    function liveReport(sqlite: string, nginx: string, env?: string) {
      const repoRoot = scratchDir('daily-report-signup-');
      mkdirSync(path.join(repoRoot, 'backend'));
      writeFileSync(path.join(repoRoot, 'backend/murphys.db'), '');
      if (env !== undefined) vi.stubEnv('NGINX_ACCESS_LOG', env);
      const calls: { sql: string[]; bash: string[][] } = { sql: [], bash: [] };
      vi.mocked(execFileSync).mockImplementation((command, args) => {
        if (command === 'sqlite3' && String(args?.[1]).includes('email_suppressions')) {
          calls.sql.push(String(args?.[1]));
          return sqlite;
        }
        if (command === 'bash' && String(args?.[1]).includes('UNREADABLE')) {
          calls.bash.push([...(args as string[])]);
          return nginx;
        }
        return '';
      });
      const write = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
      const report = collectDailyReport({ repoRoot, now: NOW });
      return { report, calls, logged: write.mock.calls.map(([chunk]) => String(chunk)) };
    }

    it('adds the section to the text and HTML reports', () => {
      const { report } = liveReport('12|3|400|5\n', '202 20\n400 38\n');
      const text = renderPlainTextReport(report);
      expect(text).toContain('SIGNUP PROTECTION');
      expect(text).toMatch(/Signup Attempts\W+58 on 2026-11-04/);
      expect(text).toMatch(/Refused \(400: bad token, check, email or body\)\W+38/);
      expect(renderHtmlReport(report)).toContain('SIGNUP PROTECTION');
    });

    it('sits right after the pending approvals and reports the previous day, not today', () => {
      const { report, calls } = liveReport('12|3|400|5\n', '202 20\n');
      const titles = report.sections.map((entry) => entry.title);
      expect(titles.indexOf('SIGNUP PROTECTION')).toBe(titles.indexOf('PENDING APPROVALS') + 1);
      expect(calls.bash).toHaveLength(1);
      expect(calls.bash[0].slice(3)).toEqual(['[04/Nov/2026:', '/var/log/nginx/access.log']);
      expect(calls.sql[0]).toContain("'2026-11-04 00:00:00'");
      expect(calls.sql[0]).toContain("'2026-11-05 00:00:00'");
      expect(calls.sql[0]).not.toContain('2026-11-06');
    });

    it('reads the access log named by NGINX_ACCESS_LOG', () => {
      const { calls } = liveReport('12|3|400|5\n', '202 20\n', '/srv/logs/access.log');
      expect(calls.bash[0][4]).toBe('/srv/logs/access.log');
    });

    it('has no signup section when the database file is missing', () => {
      const repoRoot = scratchDir('daily-report-signup-nodb-');
      mkdirSync(path.join(repoRoot, 'backend'));
      vi.mocked(execFileSync).mockReturnValue('');
      vi.spyOn(process.stderr, 'write').mockReturnValue(true);
      const report = collectDailyReport({ repoRoot, now: NOW });
      expect(report.sections.some((entry) => entry.title === 'SIGNUP PROTECTION')).toBe(false);
    });

    it('still produces the report when both sources fail', () => {
      const { report, logged } = liveReport('garbage', 'UNREADABLE');
      const found = report.sections.find((entry) => entry.title === 'SIGNUP PROTECTION');
      expect(found?.items.map((item) => [item.label, item.tone])).toEqual([
        ['Signup Attempts', 'warning'],
        ['Confirmation Emails', 'warning'],
      ]);
      expect(logged).toContain('[daily-report] signup request counts failed: cannot read /var/log/nginx/access.log or /var/log/nginx/access.log.1\n');
      expect(logged).toContain('[daily-report] signup database counts failed: unexpected sqlite3 output: "garbage"\n');
      expect(report.sections.some((entry) => entry.title === 'WEBSITE ACTIVITY')).toBe(true);
      expect(report.sections.some((entry) => entry.title === 'PENDING APPROVALS')).toBe(true);
    });
  });
});

describe('visitors section', () => {
  it('lists the visitors, where they arrived from and their landing pages', () => {
    const values = buildVisitorsSection(
      { visitors: 3, pageLoads: 5, referrers: [{ name: 'Search', visitors: 3 }], landingPages: [{ path: '/examples', visitors: 3 }] },
      '2026-11-04',
    ).items.map((item) => `${item.label ?? ''}|${item.value}`);
    expect(values).toContain('Browser Visitors|3 on 2026-11-04 (UTC)');
    expect(values).toContain('Page Loads by Them|5');
    expect(values).toContain('Search|3 visitors');
    expect(values).toContain('/examples|3 visitors');
  });

  it('has no breakdown headings when there are no page loads', () => {
    const section = buildVisitorsSection({ visitors: 0, pageLoads: 0, referrers: [], landingPages: [] }, '2026-11-04');
    expect(section.items.some((item) => item.kind === 'subheading')).toBe(false);
  });

  it('says so when the access log cannot be read', () => {
    const stats = collectVisitorStats('/nonexistent/access.log', new Date('2026-11-04T00:00:00Z'));
    expect(stats).toBeNull();
    expect(buildVisitorsSection(stats, '2026-11-04').items[0]!.tone).toBe('warning');
  });
});

describe('consent bar counts', () => {
  const values = (rows: Parameters<typeof buildConsentSection>[0]) =>
    buildConsentSection(rows, '2026-12-27').items.map((item) => `${item.label ?? ''}|${item.value}`);

  it('shows yesterday and the seven days, with advertising only where the groups are known', () => {
    const rows = [
      { day: '2026-12-27', choice: 'shown', count: 40 },
      { day: '2026-12-26', choice: 'shown', count: 10 },
      { day: '2026-12-27', choice: 'both', count: 2 },
      { day: '2026-12-27', choice: 'none', count: 1 },
      { day: '2026-12-26', choice: 'analytics', count: 1 },
      { day: '2026-12-26', choice: 'accepted', count: 1 },
      { day: '2026-12-26', choice: 'rejected', count: 3 },
    ];
    expect(values(rows)).toEqual(expect.arrayContaining([
      'Bar Shown|40 page loads on 2026-12-27 (UTC), 50 in 7 days',
      'Answers|3 on 2026-12-27, 8 in 7 days',
      'Analytics Allowed (7 days)|4 of 8 (50%)',
      'Advertising Allowed (7 days)|2 of 4 (50%)',
    ]));
  });

  it('says there are no answers rather than 0%, and unavailable rather than 0', () => {
    expect(values([])).toContain('Analytics Allowed (7 days)|no answers');
    expect(values([])).toContain('Advertising Allowed (7 days)|no answers');
    expect(buildConsentSection(null, '2026-12-27').items[0]!.tone).toBe('warning');
  });

  it('flags answers from the older counter, and does not read missing showings as zero', () => {
    const lines = values([{ day: '2026-12-26', choice: 'accepted', count: 13 }]);
    expect(lines).toContain('Bar Shown|not counted in these 7 days');
    // Answers exist, so advertising is unknown rather than unanswered
    expect(lines).toContain('Advertising Allowed (7 days)|not known (older counter only)');
    expect(lines.some((line) => line.includes('13 of the answers in 7 days came from the older counter'))).toBe(true);
  });

  it('puts the counts of a migrated database into the report, for the seven days ending yesterday', () => {
    const db = createMigratedDb();
    const queryErrors: unknown[] = [];
    try {
      const insert = db.prepare('INSERT INTO consent_choice_counts (day, choice, count) VALUES (?, ?, ?)');
      insert.run('2026-12-20', 'shown', 1000);
      insert.run('2026-12-21', 'shown', 5);
      insert.run('2026-12-27', 'shown', 40);
      insert.run('2026-12-27', 'both', 2);
      insert.run('2026-12-28', 'shown', 1000);
      const repoRoot = scratchDir('daily-report-consent-');
      mkdirSync(path.join(repoRoot, 'backend'));
      writeFileSync(path.join(repoRoot, 'backend/murphys.db'), '');
      vi.mocked(execFileSync).mockImplementation((command, args) => {
        const sql = String(args?.[1]);
        if (command !== 'sqlite3' || !sql.includes('consent_choice_counts')) return '';
        try {
          return (db.prepare(sql).raw().all() as unknown[][]).map((row) => row.join('|')).join('\n');
        } catch (error) {
          // The report would only say "Unavailable": remember why, so the test shows it
          queryErrors.push(error);
          throw error;
        }
      });
      vi.spyOn(process.stderr, 'write').mockReturnValue(true);

      const report = collectDailyReport({ repoRoot, now: new Date('2026-12-28T06:00:00Z') });

      expect(queryErrors).toEqual([]);
      const lines = report.sections.find((entry) => entry.title === 'CONSENT BAR')?.items.map((item) => `${item.label ?? ''}|${item.value}`);
      expect(lines).toEqual(expect.arrayContaining([
        'Bar Shown|40 page loads on 2026-12-27 (UTC), 45 in 7 days',
        'Answers|2 on 2026-12-27, 2 in 7 days',
      ]));
    } finally {
      db.close();
    }
  });

  it('reads the seven days ending on the report day', () => {
    vi.mocked(execFileSync).mockReturnValueOnce('2026-12-27|shown|40\n2026-12-26|both|2\n' as never);

    expect(collectConsentCounts('/db', new Date('2026-12-27T12:00:00Z'))).toEqual([
      { day: '2026-12-27', choice: 'shown', count: 40 },
      { day: '2026-12-26', choice: 'both', count: 2 },
    ]);
    expect(vi.mocked(execFileSync).mock.calls.at(-1)![1]![1]).toContain("BETWEEN '2026-12-21' AND '2026-12-27'");
  });

  it('is unavailable when sqlite3 fails or prints something else', () => {
    const day = new Date('2026-12-27T00:00:00Z');
    vi.mocked(execFileSync).mockImplementationOnce(() => { throw new Error('no such table'); });
    expect(collectConsentCounts('/db', day)).toBeNull();
    vi.mocked(execFileSync).mockReturnValueOnce('garbage' as never);
    expect(collectConsentCounts('/db', day)).toBeNull();
  });
});
