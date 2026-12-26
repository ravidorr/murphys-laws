import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import {
  bash,
  helper,
  install,
  preamble,
  readLog,
  runFile,
  sandbox,
  scriptsDir,
  throughFunction,
  type Sandbox,
} from '../helpers/shell-sandbox.ts';

// The scripts that email and so load the shared helper. (vulnerability-scanner.sh sends nothing: the
// daily report mails its output.)
const MAILING_SCRIPTS = [
  'cost-optimization-report.sh',
  'enhanced-security-monitor.sh',
  'health-check.sh',
  'health-monitor.sh',
  'ssl-monitor.sh',
  'test-backup-restore.sh',
];
const root = (...parts: string[]) => path.resolve(__dirname, '../../..', ...parts);
const source = (name: string) => readFileSync(path.join(scriptsDir, name), 'utf8');

describe.each(MAILING_SCRIPTS)('%s loads the alert helper', (name) => {
  /** The script's own opening lines, installed like the deploy installs it, then a marker line. */
  const run = (box: Sandbox, env: Record<string, string> = {}, { withHelper = true, via = '' } = {}) => {
    const file = install(box, name, `${preamble(name)}echo "REACHED:$ALERT_EMAIL"\n`, { withHelper });
    let target = file;
    if (via) {
      mkdirSync(path.join(box.root, via), { recursive: true });
      target = path.join(box.root, via, name);
      symlinkSync(file, target);
    }
    return runFile(target, [], box, env);
  };

  it('finds the helper beside the installed script and resolves the recipient', () => {
    const result = run(sandbox(), { EMAIL_TO: 'admin@example.com' });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('REACHED:admin@example.com');
  });

  it('still finds the helper when run through a symlink in another directory', () => {
    const result = run(sandbox(), { EMAIL_TO: 'admin@example.com' }, { via: 'elsewhere' });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('REACHED:admin@example.com');
  });

  it('falls back to the repo copy under REPO_ROOT when the helper is not beside the script', () => {
    const box = sandbox();
    mkdirSync(path.join(box.root, 'backend/scripts'), { recursive: true });
    writeFileSync(path.join(box.root, 'backend/scripts/alert-email.sh'), readFileSync(helper));
    const result = run(box, { EMAIL_TO: 'admin@example.com' }, { withHelper: false });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('REACHED:admin@example.com');
  });

  it('stops with a clear error, and never carries on, when the helper cannot be found anywhere', () => {
    const box = sandbox();
    const result = run(box, { EMAIL_TO: 'admin@example.com' }, { withHelper: false });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('FATAL: cannot load alert-email.sh');
    expect(result.stdout).not.toContain('REACHED');
    expect(readLog(box.loggerLog)).toContain('cannot load alert-email.sh');
  });

  it('reads the recipient from the server .env when cron gives it no environment', () => {
    const result = run(sandbox({ 'backend/.env': 'EMAIL_TO="ops@example.com" # on-call\n' }));
    expect(result.stdout).toContain('REACHED:ops@example.com');
  });

  it('honors HEALTH_CHECK_EMAIL_TO only in health-check.sh', () => {
    const result = run(sandbox(), { HEALTH_CHECK_EMAIL_TO: 'health@example.com', EMAIL_TO: 'admin@example.com' });
    expect(result.stdout).toContain(name === 'health-check.sh' ? 'REACHED:health@example.com' : 'REACHED:admin@example.com');
  });
});

describe('alert state is recorded only after the mail was accepted', () => {
  const driver = 'send_alert "Disk full" "details" "disk"; echo "rc=$?"; echo "undelivered=${ALERT_UNDELIVERED:-0}"\n';

  describe.each([
    ['health-check.sh', 'health-check-alerts/disk', 'ALERT SUPPRESSED (cooldown)'],
    ['ssl-monitor.sh', 'ssl-alerts/disk-<today>', 'ALERT SUPPRESSED (already sent today)'],
  ])('%s', (name, stateTemplate, suppressed) => {
    // The script runs with TZ=UTC (see runFile), so its date matches this one. Computed when a test runs,
    // not when the file is collected.
    const stateFile = () => stateTemplate.replace('<today>', new Date().toISOString().slice(0, 10));
    const run = (box: Sandbox, env: Record<string, string> = {}) => {
      const file = install(box, name, throughFunction(name, 'send_alert') + driver);
      return runFile(file, [], box, env);
    };
    const log = (box: Sandbox) => readLog(path.join(box.root, name.replace('.sh', '.log')));

    it('sends, logs ALERT SENT, starts the suppression, and suppresses the repeat', () => {
      const box = sandbox();
      const first = run(box, { EMAIL_TO: 'admin@example.com' });
      expect(first.status).toBe(0);
      expect(first.stdout).toContain('undelivered=0');
      expect(log(box)).toMatch(/ALERT SENT: .*Disk full/);
      expect(readLog(box.mailLog)).toContain('details');
      expect(existsSync(path.join(box.root, stateFile()))).toBe(true);

      // A suppressed repeat is not a failed delivery.
      expect(run(box, { EMAIL_TO: 'admin@example.com' }).stdout).toContain('undelivered=0');
      expect(log(box)).toContain(suppressed);
      expect(readLog(box.mailLog).match(/ARGS:/g)).toHaveLength(1);
    });

    it('says the alert was NOT sent, and starts no suppression, when there is no recipient', () => {
      const box = sandbox();
      expect(run(box).stdout).toContain('undelivered=1');
      expect(log(box)).toContain('ALERT NOT SENT (no recipient configured)');
      expect(log(box)).not.toContain('ALERT SENT');
      expect(existsSync(path.join(box.root, stateFile()))).toBe(false);

      // Once a recipient is configured, the next alert goes out instead of being hidden by the dropped one.
      run(box, { EMAIL_TO: 'admin@example.com' });
      expect(log(box)).toMatch(/ALERT SENT: .*Disk full/);
      expect(readLog(box.mailLog)).toContain('ARGS:');
    });

    it('says the alert was NOT sent, and starts no suppression, when mail fails', () => {
      const box = sandbox();
      expect(run(box, { EMAIL_TO: 'admin@example.com', MAIL_EXIT: '1' }).stdout).toContain('undelivered=1');
      expect(log(box)).toContain('ALERT NOT SENT (mail exited with status 1)');
      expect(log(box)).not.toContain('ALERT SENT');
      expect(existsSync(path.join(box.root, stateFile()))).toBe(false);
    });
  });

  describe('state edge cases', () => {
    const sendFrom = (box: Sandbox, name: string, env: Record<string, string> = {}) =>
      runFile(install(box, name, throughFunction(name, 'send_alert') + driver), [], box, env);

    it('health-check.sh sends again once the cooldown has passed, and refreshes the timestamp', () => {
      const box = sandbox();
      const state = path.join(box.root, 'health-check-alerts/disk');
      mkdirSync(path.dirname(state), { recursive: true });
      const stale = Math.floor(Date.now() / 1000) - 7200;
      writeFileSync(state, `${stale}\n`);

      sendFrom(box, 'health-check.sh', { EMAIL_TO: 'admin@example.com' });
      expect(readLog(box.mailLog).match(/ARGS:/g)).toHaveLength(1);
      expect(Number(readFileSync(state, 'utf8'))).toBeGreaterThan(stale + 3600);
    });

    it('health-check.sh keeps each alert type separate, so a failed send leaves another type alone', () => {
      const box = sandbox();
      const other = path.join(box.root, 'health-check-alerts/cpu');
      mkdirSync(path.dirname(other), { recursive: true });
      writeFileSync(other, '12345\n');

      sendFrom(box, 'health-check.sh', { EMAIL_TO: 'admin@example.com', MAIL_EXIT: '1' });
      expect(readFileSync(other, 'utf8')).toBe('12345\n');
      expect(existsSync(path.join(box.root, 'health-check-alerts/disk'))).toBe(false);
    });

    it('ssl-monitor.sh clears week-old state files only after a send that worked', () => {
      const old = (box: Sandbox) => {
        const file = path.join(box.root, 'ssl-alerts/disk-2000-01-01');
        mkdirSync(path.dirname(file), { recursive: true });
        writeFileSync(file, '');
        const longAgo = new Date('2000-01-01T00:00:00Z');
        utimesSync(file, longAgo, longAgo);
        return file;
      };

      const sent = sandbox();
      const oldSent = old(sent);
      sendFrom(sent, 'ssl-monitor.sh', { EMAIL_TO: 'admin@example.com' });
      expect(existsSync(oldSent)).toBe(false);

      const dropped = sandbox();
      const oldDropped = old(dropped);
      sendFrom(dropped, 'ssl-monitor.sh');
      expect(existsSync(oldDropped)).toBe(true);
    });
  });

  describe('health-monitor.sh', () => {
    const run = (box: Sandbox, env: Record<string, string> = {}) => {
      const file = install(box, 'health-monitor.sh', `${throughFunction('health-monitor.sh', 'send_alert')}${driver}`);
      return runFile(file, [], box, env);
    };
    const log = (box: Sandbox) => readLog(path.join(box.root, 'health-monitor.log'));

    it('logs the real outcome and returns it', () => {
      const sent = sandbox();
      expect(run(sent, { EMAIL_TO: 'admin@example.com' }).stdout).toContain('rc=0');
      expect(log(sent)).toContain('Alert sent: Disk full');

      const dropped = sandbox();
      expect(run(dropped).stdout).toContain('rc=3');
      expect(log(dropped)).toContain('ALERT NOT SENT (no recipient configured): Disk full');
      expect(log(dropped)).not.toContain('Alert sent');

      const failed = sandbox();
      expect(run(failed, { EMAIL_TO: 'admin@example.com', MAIL_EXIT: '1' }).stdout).toContain('rc=1');
      expect(log(failed)).toContain('ALERT NOT SENT (mail exited with status 1)');
    });

    it('no longer claims an alert was sent after a restart regardless of the mail', () => {
      // A guard on a deleted string; the behavior is covered by the logs asserted above.
      expect(source('health-monitor.sh')).not.toContain('Services restarted. Alert sent.');
    });
  });
});

/** Runs the whole of health-monitor.sh against a fake project, fake tsx, fake pm2 and a fake mail. */
describe('health-monitor.sh as cron runs it', () => {
  const SCRIPT = 'health-monitor.sh';

  interface Run {
    status: number | null;
    box: Sandbox;
    tsxArgs: string;
    failures: string | null;
    log: string;
    mail: string;
    pm2: string;
    pings: string;
    timeouts: string;
    sleeps: string;
  }

  interface MonitorOptions {
    /** The failure count already on disk. */
    failures?: number;
    /** The failure-count file's raw content instead (to test a malformed file). */
    failuresRaw?: string;
    /** Put a directory where the failure-count file should be, so that it cannot be written. */
    failuresUnwritable?: boolean;
    /** The fake check prints no "Health check FAILED" line when it exits 1 (as a crash would). */
    noMarker?: boolean;
    /** The fake check also prints "API check failed: API returned status <this>". */
    apiStatus?: string;
    /** The raw content of the deploy marker already on disk (a time in seconds, or anything else). */
    marker?: string;
    /** The deploy marker (this test process's pid and a current time) appears each time the monitor sleeps, as when a deploy starts mid-run. */
    markerOnSleep?: boolean;
    /** The raw content of the "deploy finished" file already on disk. */
    finished?: string;
    /** The check itself records a deploy finishing (the current time), as when a deploy ends while the check runs. */
    finishedDuringCheck?: boolean;
    /** Make the marker a symlink to this file (created in the sandbox) instead of a regular file. */
    markerSymlinkTo?: string;
    env?: Record<string, string>;
    box?: Sandbox;
  }

  /**
   * `codes` are the exit codes the fake health check returns on its 1st, 2nd, ... run (0 once they run
   * out); `failures` is the failure count already on disk.
   */
  function monitor(
    codes: number[],
    { failures, failuresRaw, failuresUnwritable, noMarker, apiStatus, marker, markerOnSleep, finished, finishedDuringCheck, markerSymlinkTo, env = { EMAIL_TO: 'admin@example.com' }, box = sandbox() }: MonitorOptions = {},
  ): Run {
    const project = path.join(box.root, 'project');
    const tsx = path.join(project, 'backend/node_modules/.bin/tsx');
    mkdirSync(path.dirname(tsx), { recursive: true });
    const queue = path.join(box.root, 'tsx-queue');
    writeFileSync(queue, codes.map(String).join('\n') + (codes.length ? '\n' : ''));
    writeFileSync(
      tsx,
      '#!/bin/bash\necho "$*" >> "$TSX_ARGS"\ncode="$(head -n 1 "$TSX_QUEUE")"\ntail -n +2 "$TSX_QUEUE" > "$TSX_QUEUE.next" && mv "$TSX_QUEUE.next" "$TSX_QUEUE"\necho "fake health check output"\nif [ -n "$FINISHED_ON_RUN" ]; then date +%s > "$FINISHED_ON_RUN"; fi\nif [ -n "$TSX_API_STATUS" ]; then echo "API check failed: API returned status $TSX_API_STATUS" >&2; fi\nif [ "${code:-0}" = "1" ] && [ -z "$TSX_NO_MARKER" ]; then echo "Health check FAILED." >&2; fi\nexit "${code:-0}"\n',
    );
    chmodSync(tsx, 0o755);
    const fake = (name: string, body: string) => {
      writeFileSync(path.join(box.bin, name), `#!/bin/bash\n${body}\n`);
      chmodSync(path.join(box.bin, name), 0o755);
    };
    // `restart` records the failure count on disk at that moment, and can be made to fail.
    fake('pm2', 'if [ "$1" = "jlist" ]; then echo "[]"; else echo "pm2 $* count=$(cat "$FAILURES_FILE" 2>/dev/null)" >> "$PM2_LOG"; exit "${PM2_RESTART_EXIT:-0}"; fi');
    // The real `timeout` is missing on macOS; this one records its arguments and runs the command.
    fake('timeout', 'echo "timeout $1" >> "$TIMEOUT_LOG"; shift; exec "$@"');
    fake('sleep', 'echo "$1" >> "$SLEEP_LOG"; if [ -n "$MARKER_ON_SLEEP" ]; then echo "$PID_FOR_MARKER $(date +%s)" > "$MARKER_ON_SLEEP"; fi; exit 0');
    const markerFile = path.join(box.root, 'murphys-deploy-in-progress');
    if (marker !== undefined) {
      writeFileSync(markerFile, marker);
    }
    if (markerSymlinkTo !== undefined) {
      writeFileSync(path.join(box.root, markerSymlinkTo), `${process.pid} ${Math.floor(Date.now() / 1000)}\n`);
      symlinkSync(path.join(box.root, markerSymlinkTo), markerFile);
    }
    if (finished !== undefined) {
      writeFileSync(path.join(box.root, 'murphys-deploy-finished'), finished);
    }
    fake('curl', 'echo "curl $*" >> "$CURL_LOG"');
    const failuresFile = path.join(box.root, 'health-check-failures');
    if (failuresUnwritable) {
      mkdirSync(failuresFile, { recursive: true });
    } else if (failuresRaw !== undefined) {
      writeFileSync(failuresFile, failuresRaw);
    } else if (failures !== undefined) {
      writeFileSync(failuresFile, `${failures}\n`);
    }

    // Point the script's fixed locations at the sandbox: the project (through an environment variable, so
    // install()'s /tmp rewrite cannot touch a sandbox that itself lives under /tmp) and the optional config
    // file. install() redirects the /var/log and /var/tmp ones (log, failure count, alert state, lock), and
    // the temporary files go to $TMPDIR, which is the sandbox.
    const text = source(SCRIPT)
      .replace('PROJECT_DIR="/root/murphys-laws"', 'PROJECT_DIR="$TEST_PROJECT_DIR"')
      .replace('/etc/default/health-monitor', `${box.root}/no-such-config`);
    const file = install(box, SCRIPT, text);
    const result = runFile(file, [], box, {
      TEST_PROJECT_DIR: project,
      TSX_QUEUE: queue,
      TSX_ARGS: path.join(box.root, 'tsx-args.log'),
      ...(noMarker ? { TSX_NO_MARKER: '1' } : {}),
      ...(apiStatus ? { TSX_API_STATUS: apiStatus } : {}),
      ...(finishedDuringCheck ? { FINISHED_ON_RUN: path.join(box.root, 'murphys-deploy-finished') } : {}),
      ...(markerOnSleep ? { MARKER_ON_SLEEP: markerFile, PID_FOR_MARKER: String(process.pid) } : {}),
      PM2_LOG: path.join(box.root, 'pm2.log'),
      FAILURES_FILE: failuresFile,
      TIMEOUT_LOG: path.join(box.root, 'timeout.log'),
      SLEEP_LOG: path.join(box.root, 'sleep.log'),
      CURL_LOG: path.join(box.root, 'curl.log'),
      TMPDIR: box.root,
      HEALTHCHECKS_PING_URL: 'https://ping.example/uuid',
      ...env,
    });
    const read = (name: string) => readLog(path.join(box.root, name));
    const failuresOnDisk = existsSync(path.join(box.root, 'health-check-failures')) ? read('health-check-failures').trim() : null;
    return {
      status: result.status,
      box,
      tsxArgs: read('tsx-args.log'),
      failures: failuresOnDisk,
      log: read('health-monitor.log'),
      mail: readLog(box.mailLog),
      pm2: read('pm2.log'),
      pings: read('curl.log'),
      timeouts: read('timeout.log'),
      sleeps: read('sleep.log'),
    };
  }

  it('is healthy on exit 0: resets the count, pings the dead-man switch, sends nothing', () => {
    const run = monitor([0], { failures: 2 });
    expect(run.status).toBe(0);
    expect(run.failures).toBe('0');
    expect(run.pings).toContain('https://ping.example/uuid');
    expect(run.mail).toBe('');
    expect(run.pm2).toBe('');
  });

  it('runs the health check with --no-email, so this script is the only sender', () => {
    expect(monitor([0]).tsxArgs.trim()).toBe('backend/scripts/health-check.ts --no-email');
  });

  const mails = (run: Run) => (run.mail.match(/ARGS:/g) ?? []).length;
  const stateFile = (run: Run, key: string) => path.join(run.box.root, 'health-monitor-alerts', key);

  it('treats exit 3 (healthy, with warnings) as healthy, and emails the warning once a day at most', () => {
    const first = monitor([3], { failures: 2 });
    expect(first.status).toBe(0);
    expect(first.failures).toBe('0');
    expect(first.pings).toContain('https://ping.example/uuid');
    expect(first.pm2).toBe('');
    expect(first.mail).toContain('Health Check Warning - Performance Degraded');
    expect(first.log).toContain('passed with warnings');

    const again = monitor([3], { box: first.box });
    expect(mails(again)).toBe(1);
    expect(again.log).toContain('ALERT SUPPRESSED (cooldown): Health Check Warning');

    // A day later the warning is due again.
    writeFileSync(stateFile(first, 'warnings'), `${Math.floor(Date.now() / 1000) - 86_500}\n`);
    expect(mails(monitor([3], { box: first.box }))).toBe(2);
  });

  it('does not forget the warning cooldown on a fast run, so a site that flaps does not mail every time', () => {
    const first = monitor([3]);
    monitor([0], { box: first.box });
    expect(existsSync(stateFile(first, 'warnings'))).toBe(true);
    expect(mails(monitor([3], { box: first.box }))).toBe(1);
  });

  it.each([
    ['exit 2 (the check script reported an error)', 2],
    ['exit 4 (the check script failed unexpectedly)', 4],
    ['exit 124 (it timed out)', 124],
    ['exit 127 (tsx, npx or node not found)', 127],
    ['exit 137 (killed)', 137],
  ])('on %s the check could not run: no restart, count untouched, no ping, an alert says so', (_name, code) => {
    const run = monitor([code, code, code], { failures: 2 });
    expect(run.status).toBe(2);
    expect(run.failures).toBe('2');
    expect(run.pm2).toBe('');
    expect(run.pings).toBe('');
    expect(run.mail).toContain('Health Check Could Not Run');
    expect(run.mail).toContain(`exit code ${code}`);
    expect(run.log).toContain(`could not run (exit code: ${code},`);
  });

  it('emails "could not run" once per cause every 6 hours, not on every run', () => {
    const first = monitor([2], { failures: 2 });
    expect(mails(first)).toBe(1);

    const again = monitor([2], { box: first.box });
    expect(again.status).toBe(2);
    expect(mails(again)).toBe(1);
    expect(again.log).toContain('ALERT SUPPRESSED (cooldown): Health Check Could Not Run');

    // A different cause is a different problem, so it is reported at once.
    expect(mails(monitor([127, 127, 127], { box: first.box }))).toBe(2);

    // Six hours later the same cause is reported again.
    writeFileSync(stateFile(first, 'could-not-run-2'), `${Math.floor(Date.now() / 1000) - 21_700}\n`);
    expect(mails(monitor([2], { box: first.box }))).toBe(3);
  });

  it('does not start the cooldown when the "could not run" mail was not sent, and keeps it across a healthy run', () => {
    const unsent = monitor([2], { env: {} });
    expect(unsent.log).toContain('ALERT NOT SENT (no recipient configured)');
    expect(existsSync(stateFile(unsent, 'could-not-run-2'))).toBe(false);

    const sent = monitor([2]);
    expect(existsSync(stateFile(sent, 'could-not-run-2'))).toBe(true);
    // A monitor that flaps (a problem, a healthy run, the same problem) mails once, not on every flap.
    monitor([0], { box: sent.box });
    expect(mails(monitor([2], { box: sent.box }))).toBe(1);
  });

  it('keeps the checks and restarts working when the machine has no SMTP settings at all', () => {
    // The check runs with --no-email and the mails go through `mail`, so nothing here needs SMTP.
    const run = monitor([1, 0], { failures: 2, env: { EMAIL_TO: 'admin@example.com', SMTP_HOST: '', SMTP_USER: '', SMTP_PASS: '' } });
    expect(run.status).toBe(0);
    expect(run.pm2).toContain('pm2 restart all');
    expect(run.mail).toContain('Services Restarted Due to Health Check Failures');
  });

  it('treats exit 1 without a "Health check FAILED" line (a crash or a broken install) as a problem with the check, not an outage', () => {
    const run = monitor([1, 1, 1], { failures: 2, noMarker: true });
    expect(run.status).toBe(2);
    expect(run.failures).toBe('2');
    expect(run.pm2).toBe('');
    expect(run.mail).toContain('Health Check Could Not Run');
    expect(run.mail).toContain('crash or a broken install');
  });

  describe('a check that could not run is run again before anything is mailed', () => {
    const runs = (run: Run) => run.tsxArgs.trim().split('\n').length;

    it('says nothing when the next run works, as when a deploy was replacing the dependencies (the 2026-11-13 07:40 mail)', () => {
      const run = monitor([1, 0], { failures: 2, noMarker: true });
      expect(run.status).toBe(0);
      expect(runs(run)).toBe(2);
      expect(run.mail).toBe('');
      expect(run.failures).toBe('0');
      expect(run.pm2).toBe('');
      expect(run.pings).toContain('curl');
      expect(run.log).toContain('retrying in 45s (attempt 1 of 2)');
      expect(run.log).toContain('output: fake health check output');
      expect(run.sleeps.trim()).toBe('45');
      expect(run.log).toContain('Health check passed');
    });

    it('also waits through a second failed attempt', () => {
      const run = monitor([127, 1, 0], { noMarker: true });
      expect(run.status).toBe(0);
      expect(runs(run)).toBe(3);
      expect(run.mail).toBe('');
      expect(run.log).toContain('(attempt 2 of 2)');
    });

    it('mails once, with the usual subject and the last attempt\'s output, when it still cannot run after the retries', () => {
      const run = monitor([1, 1, 1], { failures: 2, noMarker: true });
      expect(run.status).toBe(2);
      expect(runs(run)).toBe(3);
      expect(run.failures).toBe('2');
      expect(mails(run)).toBe(1);
      expect(run.mail).toContain('Health Check Could Not Run');
      expect(run.log).not.toContain('attempt 3');
    });

    it('does not retry exit 2, a configuration error that will not fix itself', () => {
      const run = monitor([2, 0]);
      expect(run.status).toBe(2);
      expect(runs(run)).toBe(1);
      expect(run.mail).toContain('Health Check Could Not Run');
    });

    it('restarts as usual when the retry finds the outage that reaches the threshold, and does not retry the retest', () => {
      const run = monitor([127, 1, 0], { failures: 2 });
      expect(run.status).toBe(0);
      expect(run.pm2).toContain('pm2 restart all');
      expect(run.mail).toContain('Services Restarted Due to Health Check Failures');
      expect(run.mail).not.toContain('Could Not Run');
      expect(runs(run)).toBe(3);
    });

    it('judges the run that finally works as usual: a real outage after a retry is counted and mailed as one', () => {
      const run = monitor([127, 1]);
      expect(run.status).toBe(1);
      expect(runs(run)).toBe(2);
      expect(run.failures).toBe('1');
      expect(run.mail).toContain('Health Check Failed (1/3)');
      expect(run.mail).not.toContain('Could Not Run');
    });
  });

  describe('an API that answers 502 is looked at again before it counts as an outage (a deploy restarts it)', () => {
    const runs = (run: Run) => run.tsxArgs.trim().split('\n').length;

    it('says nothing when the next run is healthy, as at the 2026-11-13 20:55 UTC deploy restart', () => {
      const run = monitor([1, 0], { failures: 2, apiStatus: '502' });
      expect(run.status).toBe(0);
      expect(runs(run)).toBe(2);
      expect(run.mail).toBe('');
      expect(run.failures).toBe('0');
      expect(run.pm2).toBe('');
      expect(run.sleeps.trim()).toBe('45');
      expect(run.log).toContain('Health check FAILED');
      expect(run.log).toContain('retrying in 45s (attempt 1 of 2)');
    });

    it.each(['503', '504'])('treats a %s the same way', (status) => {
      const run = monitor([1, 0], { apiStatus: status });
      expect(run.status).toBe(0);
      expect(run.mail).toBe('');
    });

    it('counts and mails the outage as usual when it is still there after the retries', () => {
      const run = monitor([1, 1, 1], { apiStatus: '502' });
      expect(run.status).toBe(1);
      expect(runs(run)).toBe(3);
      expect(run.failures).toBe('1');
      expect(mails(run)).toBe(1);
      expect(run.mail).toContain('Health Check Failed (1/3)');
    });

    it('does not retry any other failure, so a real outage is reported without delay', () => {
      const run = monitor([1, 0], { apiStatus: '500' });
      expect(run.status).toBe(1);
      expect(runs(run)).toBe(1);
      expect(run.sleeps).toBe('');
      expect(run.failures).toBe('1');
    });
  });

  describe('a deploy in progress is not an outage (the deploy writes a marker while it restarts the API)', () => {
    const now = () => Math.floor(Date.now() / 1000);
    const live = (age = 0) => `${process.pid} ${now() - age}\n`;
    const DEAD_PID = 2147483646;
    const runs = (run: Run) => run.tsxArgs.trim().split('\n').filter(Boolean).length;
    const markerGone = (run: Run) => !existsSync(path.join(run.box.root, 'murphys-deploy-in-progress'));

    it('skips the run: no check, no failure counted, no mail, no restart, no lock left behind', () => {
      const run = monitor([1], { failures: 2, apiStatus: '502', marker: live() });
      expect(run.status).toBe(0);
      expect(runs(run)).toBe(0);
      expect(run.failures).toBe('2');
      expect(run.mail).toBe('');
      expect(run.pm2).toBe('');
      expect(run.log).toMatch(/A deploy has been in progress for \d+s; skipping this health check/);
      expect(existsSync(path.join(run.box.root, 'health-monitor.lock'))).toBe(false);
      expect(markerGone(run)).toBe(false);
    });

    it('honors a marker a few seconds short of the limit and ignores one at the limit', () => {
      // The marker's age is read again after the fixture is built, so a marker 1s short of the
      // limit can cross it when the clock ticks in between. A margin keeps the test deterministic.
      expect(monitor([1], { apiStatus: '500', marker: live(890) }).status).toBe(0);
      const run = monitor([1], { apiStatus: '500', marker: live(900) });
      expect(run.status).toBe(1);
      expect(run.log).toContain('Ignoring and removing the deploy marker');
    });

    it.each([
      ['older than 15 minutes', () => live(901)],
      ['dated in the future', () => `${process.pid} ${now() + 5}\n`],
      ['empty', () => ''],
      ['a bare time with no pid', () => `${now()}\n`],
      ['not a time', () => 'deploying\n'],
      ['written by a deploy that died (its pid is gone)', () => `${DEAD_PID} ${now()}\n`],
      ['zero-padded and old', () => '0000000000 0000000000\n'],
    ])('ignores and removes a marker that is %s, so a crashed deploy cannot silence the monitor', (_name, content) => {
      const run = monitor([1], { apiStatus: '500', marker: content() });
      expect(run.status).toBe(1);
      expect(runs(run)).toBe(1);
      expect(run.failures).toBe('1');
      expect(run.log).toContain('Ignoring and removing the deploy marker');
      expect(run.mail).toContain('Health Check Failed (1/3)');
      expect(markerGone(run)).toBe(true);
    });

    it('does not trust a marker that is a symlink, which anyone with write access to /var/tmp could plant', () => {
      const run = monitor([1], { apiStatus: '500', markerSymlinkTo: 'planted' });
      expect(run.status).toBe(1);
      expect(run.log).toContain('Ignoring and removing the deploy marker');
      expect(markerGone(run)).toBe(true);
    });

    it('stops at once, without waiting, when a marker appears while it is retrying a 502', () => {
      const run = monitor([1, 1, 1], { failures: 2, apiStatus: '502', markerOnSleep: true });
      expect(run.status).toBe(0);
      expect(run.failures).toBe('2');
      expect(run.mail).toBe('');
      expect(run.pm2).toBe('');
      expect(run.log).toContain('A deploy started during the health check');
    });

    it('does the same when the check could not run (npm ci had emptied node_modules)', () => {
      const run = monitor([127, 127, 127], { failures: 2, markerOnSleep: true });
      expect(run.status).toBe(0);
      expect(run.failures).toBe('2');
      expect(run.mail).toBe('');
      expect(run.log).toContain('A deploy started during the health check');
    });

    it('does not count a failure from a run that a deploy overlapped, even when the marker is already gone', () => {
      const run = monitor([1], { failures: 2, apiStatus: '500', finishedDuringCheck: true });
      expect(run.status).toBe(0);
      expect(run.failures).toBe('2');
      expect(run.mail).toBe('');
      expect(run.log).toContain('A deploy started during the health check');
    });

    it('counts a failure when the last deploy ended before the run began, is dated in the future (the clock went back), or the finished file is unusable', () => {
      expect(monitor([1], { apiStatus: '500', finished: `${now() - 3600}\n` }).failures).toBe('1');
      expect(monitor([1], { apiStatus: '500', finished: `${now() + 3600}\n` }).failures).toBe('1');
      expect(monitor([1], { apiStatus: '500', finished: 'soon\n' }).failures).toBe('1');
    });

    it('does not change a healthy run when there is no marker, and a deploy that ended mid-run does not hide a healthy result', () => {
      const none = monitor([0]);
      expect(none.status).toBe(0);
      expect(none.log).not.toContain('deploy');
      const overlapped = monitor([0], { failures: 2, finishedDuringCheck: true });
      expect(overlapped.status).toBe(0);
      expect(overlapped.failures).toBe('0');
    });
  });

  it('runs the check under timeout, with a 120 second backstop', () => {
    expect(monitor([0]).timeouts.trim()).toBe('timeout 120');
  });

  it('says why the check could not run when it timed out', () => {
    expect(monitor([124, 124, 124]).mail).toContain('timed out after 120 seconds');
  });

  it('counts a real failure (exit 1) and alerts, without restarting before the threshold', () => {
    const run = monitor([1]);
    expect(run.status).toBe(1);
    expect(run.failures).toBe('1');
    expect(run.mail).toContain('Health Check Failed (1/3)');
    expect(run.pm2).toBe('');
  });

  it('retries the outage mail on the next failing run when the first one could not be sent, and still reports an outage that ends before the restart', () => {
    // 1st failing run: mail is unavailable (no recipient), so nothing is reported and nothing is marked.
    const first = monitor([1], { env: {} });
    expect(first.log).toContain('ALERT NOT SENT (no recipient configured): Health Check Failed (1/3)');
    expect(mails(first)).toBe(0);
    expect(existsSync(stateFile(first, 'outage-reported'))).toBe(false);

    // 2nd failing run: mail works now, so the outage is reported although failure_count is already 2.
    const second = monitor([1], { box: first.box });
    expect(second.failures).toBe('2');
    expect(mails(second)).toBe(1);
    expect(second.mail).toContain('Health Check Failed (2/3)');
    expect(existsSync(stateFile(first, 'outage-reported'))).toBe(true);

    // 3rd run: the site has recovered before the restart. No restart, and the mark is cleared.
    const third = monitor([0], { box: first.box });
    expect(third.status).toBe(0);
    expect(third.pm2).toBe('');
    expect(mails(third)).toBe(1);
    expect(existsSync(stateFile(first, 'outage-reported'))).toBe(false);

    // A later outage is reported again.
    expect(mails(monitor([1], { box: first.box }))).toBe(2);
  });

  it('emails only the first failure, then the restart, and not the runs in between', () => {
    const first = monitor([1]);
    expect(mails(first)).toBe(1);

    const second = monitor([1], { box: first.box });
    expect(second.failures).toBe('2');
    expect(mails(second)).toBe(1);
    expect(second.log).toContain('ALERT SUPPRESSED (this outage was already emailed)');

    const third = monitor([1, 0], { box: first.box });
    expect(third.pm2).toContain('pm2 restart all');
    expect(mails(third)).toBe(2);
    expect(third.mail).toContain('Services Restarted Due to Health Check Failures');
  });

  it('restarts services on the third failure, and is healthy again when the retest passes', () => {
    const run = monitor([1, 0], { failures: 2 });
    expect(run.status).toBe(0);
    expect(run.pm2).toContain('pm2 restart all');
    expect(run.mail).toContain('Services Restarted Due to Health Check Failures');
    expect(run.failures).toBe('0');
    expect(run.pings).toContain('https://ping.example/uuid');
  });

  it('sends a critical alert and exits 1 when the retest after a restart still fails', () => {
    const run = monitor([1, 1], { failures: 2 });
    expect(run.status).toBe(1);
    expect(run.pm2).toContain('pm2 restart all');
    expect(run.mail).toContain('CRITICAL: Services Still Failing After Restart');
  });

  it('says the check could not run, instead of "still failing", when the retest cannot run', () => {
    const run = monitor([1, 127], { failures: 2 });
    expect(run.status).toBe(2);
    expect(run.mail).toContain('Health Check Could Not Run After Restart');
    expect(run.mail).not.toContain('CRITICAL');
  });

  it('gives the post-restart "could not run" mail its own cooldown, so an earlier "could not run" mail cannot silence it', () => {
    const first = monitor([2]);
    const second = monitor([1, 2], { box: first.box, failures: 2 });
    expect(second.pm2).toContain('pm2 restart all');
    expect(mails(second)).toBe(3);
    expect(second.mail).toContain('Health Check Could Not Run After Restart');
  });

  it('resets the failure count before it restarts, so a run killed during the restart cannot restart again at once', () => {
    expect(monitor([1, 0], { failures: 2 }).pm2).toContain('pm2 restart all count=0');
  });

  it('says so, in the log and the mail, when pm2 restart fails', () => {
    const run = monitor([1, 1], { failures: 2, env: { EMAIL_TO: 'admin@example.com', PM2_RESTART_EXIT: '1' } });
    expect(run.log).toContain('pm2 restart FAILED (exit code: 1)');
    expect(run.mail).toContain('Services Restart FAILED After Health Check Failures');
    expect(run.mail).toContain('the services may still be down');
  });

  it('mails an outage again when the earlier outage mail is older than its 6 hour window', () => {
    const first = monitor([1]);
    expect(mails(monitor([1], { box: first.box }))).toBe(1);
    // The mark left by an outage whose recovery no run ever saw expires on its own.
    writeFileSync(stateFile(first, 'outage-reported'), `${Math.floor(Date.now() / 1000) - 21_700}\n`);
    expect(mails(monitor([1], { box: first.box, failures: 0 }))).toBe(2);
  });

  describe('state files it cannot trust', () => {
    it.each([
      ['a leading zero (an invalid octal number)', '09\n'],
      ['text', 'not a time\n'],
      ['a time in the future (the clock went back)', `${Math.floor(Date.now() / 1000) + 86_400}\n`],
    ])('treats a cooldown file holding %s as due, and finishes normally', (_name, content) => {
      const first = monitor([0]);
      mkdirSync(path.dirname(stateFile(first, 'x')), { recursive: true });
      writeFileSync(stateFile(first, 'could-not-run-2'), content);
      const run = monitor([2], { box: first.box });
      expect(run.status).toBe(2);
      expect(mails(run)).toBe(1);
      expect(run.mail).toContain('Health Check Could Not Run');
    });

    it('counts from 0 when the failure-count file holds something that is not a number', () => {
      expect(monitor([1], { failuresRaw: '1 2\n' }).failures).toBe('1');
    });

    it('says so, and mails once, when it cannot save the failure count (it could never reach the restart threshold)', () => {
      const run = monitor([1], { failuresUnwritable: true });
      expect(run.log).toContain('could not save the failure count');
      expect(run.mail).toContain('Health Monitor Cannot Save Its State');
      expect(run.pm2).toBe('');
    });
  });

  describe('one run at a time, and no leftovers', () => {
    const lockDir = (box: Sandbox) => path.join(box.root, 'health-monitor.lock');
    const holdLock = (box: Sandbox, pid: number, startedSecondsAgo: number) => {
      mkdirSync(lockDir(box), { recursive: true });
      writeFileSync(path.join(lockDir(box), 'pid'), `${pid}\n`);
      writeFileSync(path.join(lockDir(box), 'started'), `${Math.floor(Date.now() / 1000) - startedSecondsAgo}\n`);
    };

    it('skips the run, without checking anything, while another run is still in progress', () => {
      const box = sandbox();
      holdLock(box, process.pid, 5); // this test process is alive
      const run = monitor([1], { box });
      expect(run.status).toBe(0);
      expect(run.log).toContain(`Another health monitor run (pid ${process.pid}) is still in progress`);
      expect(run.tsxArgs).toBe('');
      expect(existsSync(lockDir(box))).toBe(true);
    });

    it.each([
      ['its owner is gone', 2_147_483_646, 5],
      ['it is older than 15 minutes, even if its owner exists', process.pid, 2_000],
    ])('takes over a lock when %s, and releases it afterwards', (_name, pid, age) => {
      const box = sandbox();
      holdLock(box, pid, age);
      const run = monitor([0], { box });
      expect(run.status).toBe(0);
      expect(run.log).toContain('Taking over a stale health monitor lock');
      expect(run.tsxArgs).not.toBe('');
      expect(existsSync(lockDir(box))).toBe(false);
    });

    it('leaves no lock and no temporary file behind, however the run ends', () => {
      for (const codes of [[0], [3], [2], [1], [1, 0]]) {
        const box = sandbox();
        monitor(codes, { box, failures: codes.length > 1 ? 2 : undefined });
        expect(existsSync(lockDir(box)), `lock after ${codes}`).toBe(false);
        expect(readdirSync(box.root).filter((name) => /^health-monitor\.[A-Za-z0-9]{6}$/.test(name)), `temp files after ${codes}`).toEqual([]);
      }
    });
  });

  it('exits 2, so cron notices, when the restart alert could not be delivered although the retest passed', () => {
    const run = monitor([1, 0], { failures: 2, env: {} });
    expect(run.status).toBe(2);
    expect(run.log).toContain('ALERT NOT SENT (no recipient configured)');
  });
});

describe('health-check.sh check_http_endpoint', () => {
  // A curl that behaves like the real one where it matters here: only the LAST -w format is used, so a
  // script that passes two never sees the first, and the error text appears only with -S (-s alone hides it).
  // The status, timing, exit code and error text come from the environment; FAKE_RAW replaces the whole output.
  const FAKE_CURL = [
    '#!/bin/bash',
    'format=""; show_error=""',
    'while [ $# -gt 0 ]; do',
    '  case "$1" in',
    '    -w) format="$2"; shift ;;',
    '    --show-error) show_error=1 ;;',
    '    --*) ;;',
    '    -*S*) show_error=1 ;;',
    '  esac',
    '  shift',
    'done',
    '[ -n "$FAKE_ERR" ] && [ -n "$show_error" ] && echo "$FAKE_ERR" >&2',
    'if [ "${FAKE_RAW+set}" = set ]; then printf "%s" "$FAKE_RAW"; else',
    '  printf "%s" "$format" | sed -e "s/%{http_code}/$FAKE_CODE/" -e "s/%{time_total}/$FAKE_TIME/"',
    'fi',
    'exit "${FAKE_EXIT:-0}"',
    '',
  ].join('\n');

  interface Fake {
    code?: string;
    time?: string;
    raw?: string;
    exit?: number;
    err?: string;
    brokenMktemp?: boolean;
    runs?: number;
    box?: Sandbox;
  }

  const check = (fake: Fake) => {
    const box = fake.box ?? sandbox();
    writeFileSync(path.join(box.bin, 'curl'), FAKE_CURL);
    chmodSync(path.join(box.bin, 'curl'), 0o755);
    if (fake.brokenMktemp) {
      writeFileSync(path.join(box.bin, 'mktemp'), '#!/bin/bash\necho "mktemp: failed to create file" >&2\nexit 1\n');
      chmodSync(path.join(box.bin, 'mktemp'), 0o755);
    }
    // Temporary files go to a directory of their own, so a leftover one is visible.
    const tmp = path.join(box.root, 'tmp');
    mkdirSync(tmp, { recursive: true });
    const driver = 'check_http_endpoint "https://example.test" Frontend\necho "RC=$?"\n'.repeat(fake.runs ?? 1);
    const file = install(box, 'health-check.sh', throughFunction('health-check.sh', 'check_http_endpoint') + driver);
    const result = runFile(file, [], box, {
      EMAIL_TO: 'admin@example.com',
      TMPDIR: tmp,
      FAKE_CODE: fake.code ?? '200',
      FAKE_TIME: fake.time ?? '0.100',
      FAKE_EXIT: String(fake.exit ?? 0),
      FAKE_ERR: fake.err ?? '',
      ...(fake.raw === undefined ? {} : { FAKE_RAW: fake.raw }),
    });
    return { result, mail: readLog(box.mailLog), box, tmp };
  };

  it('treats a 200 as healthy and reports the response time, without sending anything', () => {
    const { result, mail } = check({ code: '200', time: '0.148' });
    expect(result.stdout).toContain('Frontend OK - 148ms (HTTP 200)');
    expect(result.stdout).toContain('RC=0');
    expect(mail).toBe('');
  });

  it.each([
    ['a response faster than a millisecond', '0.0004', '0ms'],
    ['curl\'s six-decimal timing', '0.000364', '0ms'],
    ['a whole number of seconds', '2', '2000ms'],
    ['a long fraction, cut rather than rounded', '1.2349999', '1234ms'],
  ])('reads %s as whole milliseconds without needing bc', (_label, time, expected) => {
    const { result, mail } = check({ code: '200', time });
    expect(result.stdout).toContain(`Frontend OK - ${expected} (HTTP 200)`);
    expect(result.stderr).toBe('');
    expect(mail).toBe('');
  });

  it('alerts with the real status code and response time when the endpoint answers with an error', () => {
    const { result, mail } = check({ code: '503', time: '0.078' });
    expect(result.stdout).toContain('RC=1');
    expect(mail).toContain('[CRITICAL] Frontend Error - HTTP 503');
    expect(mail).toContain('HTTP Status: 503');
    expect(mail).toContain('Response Time: 78ms');
  });

  it.each(['301', '404', '204'])('treats HTTP %s as an error, since only a 200 is healthy and redirects are not followed', (code) => {
    const { result, mail } = check({ code });
    expect(result.stdout).toContain('RC=1');
    expect(mail).toContain(`[CRITICAL] Frontend Error - HTTP ${code}`);
  });

  it('alerts that the endpoint is down, with curl\'s exit code, when curl cannot connect', () => {
    const { result, mail, box } = check({ code: '000', time: '0.000', exit: 7 });
    expect(result.stdout).toContain('RC=1');
    expect(mail).toContain('[CRITICAL] Frontend Down');
    expect(mail).toContain('Error: curl exit code 7');
    expect(mail).not.toContain('Error - HTTP');
    // A failed connection is filed under its own key, so it cannot use up the cooldown of the HTTP-error alert.
    expect(existsSync(path.join(box.root, 'health-check-alerts/Frontend_down'))).toBe(true);
    expect(existsSync(path.join(box.root, 'health-check-alerts/Frontend_error'))).toBe(false);
  });

  it('says why curl failed, in the log and in the alert, instead of only its exit code', () => {
    const err = 'curl: (6) Could not resolve host: example.test';
    const { result, mail } = check({ code: '000', time: '0.000', exit: 6, err });
    expect(result.stdout).toContain(`FAILED - curl error code: 6 (${err})`);
    expect(mail).toContain(`Error: curl exit code 6 (${err})`);
  });

  it('keeps only the first 300 bytes of curl\'s error text, on one line', () => {
    const err = `first line\n${'x'.repeat(1000)}`;
    const { mail } = check({ code: '000', time: '0.000', exit: 35, err });
    const line = mail.split('\n').find((l) => l.startsWith('Error: curl exit code 35')) ?? '';
    expect(line).toContain('first line xxx');
    expect(line.match(/x/g)?.length).toBeLessThanOrEqual(300);
    expect(line.endsWith(')')).toBe(true);
  });

  it('reports a check that got no usable status from curl as a failed check, never as healthy or as an HTTP error', () => {
    for (const raw of ['', '<html>200 0.1', 'garbage']) {
      const { result, mail } = check({ raw });
      expect(result.stdout, `raw '${raw}'`).toContain('RC=1');
      expect(result.stdout).not.toContain('Frontend OK');
      expect(mail).toContain('[CRITICAL] Frontend Check Failed');
      expect(mail).not.toContain('Error - HTTP');
    }
  });

  it('does not run, and does not claim the site is down, when no temporary file can be made', () => {
    const { result, mail } = check({ brokenMktemp: true });
    expect(result.stdout).toContain('could not create a temporary file, so the check was not run');
    expect(result.stdout).toContain('RC=1');
    expect(mail).toBe('');
  });

  it('leaves no temporary file behind, whether curl succeeds or fails', () => {
    for (const fake of [{ code: '200' }, { code: '000', exit: 7, err: 'curl: (7) refused' }]) {
      const { tmp } = check(fake);
      expect(readdirSync(tmp)).toEqual([]);
    }
  });

  it('shows the response time as unknown, and says so, when curl\'s timing cannot be read', () => {
    const ok = check({ code: '200', time: 'abc' });
    expect(ok.result.stdout).toContain("could not read the response time from curl ('abc')");
    expect(ok.result.stdout).toContain('Frontend OK (HTTP 200) - response time unknown, slow-response check skipped');
    expect(ok.result.stdout).not.toContain('OK - 0ms');
    expect(ok.result.stdout).toContain('RC=0');
    expect(ok.mail).toBe('');

    const bad = check({ code: '502', time: '' });
    expect(bad.mail).toContain('[CRITICAL] Frontend Error - HTTP 502');
    expect(bad.mail).toContain('Response Time: unknown');
  });

  it('warns, but still succeeds, when a healthy endpoint is slower than the threshold', () => {
    const { result, mail } = check({ code: '200', time: '6.200' });
    expect(result.stdout).toContain('RC=0');
    expect(mail).toContain('[WARNING] Frontend Slow Response');
    expect(mail).toContain('Response Time: 6200ms');
  });

  it('sends the same alert once per cooldown, and a different kind of failure is not suppressed by it', () => {
    const box = sandbox();
    const first = check({ box, code: '503', runs: 2 });
    expect(first.result.stdout).toContain('ALERT SENT: [CRITICAL] Frontend Error - HTTP 503');
    expect(first.result.stdout).toContain('ALERT SUPPRESSED (cooldown): [CRITICAL] Frontend Error - HTTP 503');
    expect(existsSync(path.join(box.root, 'health-check-alerts/Frontend_error'))).toBe(true);
    // The endpoint then stops answering: that is a different alert, so it is sent despite the 503's cooldown.
    const down = check({ box, code: '000', exit: 7 });
    expect(down.result.stdout).toContain('ALERT SENT: [CRITICAL] Frontend Down');
  });
});

describe('scripts run end to end with a fake mail', () => {
  it('cost-optimization-report.sh (set -euo pipefail) emails the report, and says so when there is no recipient or mail fails', () => {
    const run = (box: Sandbox, args: string[], env: Record<string, string> = {}) => {
      // The script reads host state (memory, load, cores); fixed answers make macOS and Linux behave alike.
      const fake = (name: string, body: string) => {
        writeFileSync(path.join(box.bin, name), `#!/bin/bash\n${body}\n`);
        chmodSync(path.join(box.bin, name), 0o755);
      };
      fake('free', 'if [ "$2" = "-m" ] || [ "$1" = "-m" ]; then echo "              total        used        free      shared  buff/cache   available"; echo "Mem:           1000         400         100           0         500         600"; echo "Swap:             0           0           0"; fi');
      fake('nproc', 'echo 2');
      fake('uptime', 'echo " 10:00:00 up 1 day,  1 user,  load average: 0.50, 0.40, 0.30"');
      fake('bc', 'cat >/dev/null; echo 10.0');
      const file = install(box, 'cost-optimization-report.sh', source('cost-optimization-report.sh'));
      return runFile(file, args, box, {
        METRICS_DIR: path.join(box.root, 'metrics'),
        INVENTORY_FILE: path.join(box.root, 'no-inventory.json'),
        ...env,
      });
    };

    const sent = sandbox();
    const ok = run(sent, [], { EMAIL_TO: 'admin@example.com' });
    expect(ok.status).toBe(0);
    expect(ok.stderr).toContain('Report emailed to admin@example.com');
    expect(readLog(sent.mailLog)).toContain(
      "ARG<-s>\nARG<[Murphy's Laws] Monthly Cost Optimization Report>\nARG<-->\nARG<admin@example.com>\n",
    );

    const suppressed = sandbox();
    expect(run(suppressed, ['--no-email'], { EMAIL_TO: 'admin@example.com' }).status).toBe(0);
    expect(readLog(suppressed.mailLog)).toBe('');

    const dropped = sandbox();
    const noRecipient = run(dropped, []);
    // Nothing could be delivered, so cron is told with exit code 2.
    expect(noRecipient.status).toBe(2);
    expect(noRecipient.stderr).toContain('Report NOT emailed (no recipient configured)');

    const failing = sandbox();
    const failed = run(failing, [], { EMAIL_TO: 'admin@example.com', MAIL_EXIT: '1' });
    expect(failed.status).toBe(2);
    expect(failed.stderr).toContain('Report NOT emailed (mail exited with status 1)');
  }, 60_000); // runs the whole script four times

  it('test-backup-restore.sh emails its report, and says so when it could not', () => {
    const run = (box: Sandbox, env: Record<string, string> = {}) => {
      // Point the script at an empty sandbox instead of the host's real /root/backups and database.
      const text = source('test-backup-restore.sh')
        .replaceAll('/root/backups/', `${box.root}/backups/`)
        .replaceAll('/root/murphys-laws/backend/murphys.db', `${box.root}/murphys.db`);
      const file = install(box, 'test-backup-restore.sh', text);
      return runFile(file, [], box, env);
    };
    const log = (box: Sandbox) => readLog(path.join(box.root, 'backup-restore-test.log')) || '';

    const sent = sandbox();
    const result = run(sent, { EMAIL_TO: 'admin@example.com' });
    expect(readLog(sent.mailLog)).toContain('-s [Murphy\'s Laws] Backup Restore Test');
    expect(readLog(sent.mailLog)).toContain('-- admin@example.com');
    expect(readLog(sent.mailLog)).toContain('FAIL: No database backup found');
    // The exit code is the test result (no backups exist here, so it failed), never the mail result.
    expect(result.status).toBe(1);

    const dropped = sandbox();
    const noRecipient = run(dropped);
    expect(readLog(dropped.mailLog)).toBe('');
    expect(`${noRecipient.stdout}${noRecipient.stderr}${log(dropped)}`).toContain('Report NOT emailed (no recipient configured)');
    expect(noRecipient.status).toBe(1);
  });

  // The first law (lowest id) is what the sample line shows. A second, titled law is inserted first so the
  // test also fails if the ORDER BY or the COALESCE arguments are removed or swapped. The newline rows pin
  // that line breaks are replaced before the 120-character cut, and the expected values keep the spaces
  // that replacement leaves behind (a CRLF becomes two).
  it.each([
    ['has no title', null, 'Radio clocks never go off.', 'Radio clocks never go off.'],
    ['has an empty title', '', 'Radio clocks never go off.', 'Radio clocks never go off.'],
    ['has a title', 'Elevator law', 'The last man in goes to the lowest floor.', 'Elevator law'],
    ['has very long text and no title', null, 'x'.repeat(300), 'x'.repeat(120)],
    ['has a newline in its text', null, 'First line\nsecond line', 'First line second line'],
    ['has a carriage return and newline in its title', 'Title\r\nsplit', 'Unused text', 'Title  split'],
    ['has a newline just before the 120-character cut', null, `${'y'.repeat(119)}\nz`, `${'y'.repeat(119)} `],
  ])('test-backup-restore.sh names a sample law when the first law %s', (_case, title, lawText, expected) => {
    // The script shells out to the real sqlite3 CLI; fail with a clear reason if a machine lacks it.
    expect(existsSync('/usr/bin/sqlite3'), 'the sqlite3 CLI must be installed at /usr/bin/sqlite3').toBe(true);

    const box = sandbox();
    mkdirSync(path.join(box.root, 'backups'));
    const backup = path.join(box.root, 'backups', 'murphys_db_20260101_000000.db');
    const db = new Database(backup);
    try {
      db.exec('CREATE TABLE laws (id INTEGER PRIMARY KEY, title TEXT, text TEXT NOT NULL)');
      db.prepare('INSERT INTO laws (id, title, text) VALUES (?, ?, ?)').run(2, 'Second law', 'Second law text');
      db.prepare('INSERT INTO laws (id, title, text) VALUES (?, ?, ?)').run(1, title, lawText);
    } finally {
      db.close();
    }
    // The script compares the backup's row count with the production database's, so give it one.
    copyFileSync(backup, path.join(box.root, 'murphys.db'));

    const text = source('test-backup-restore.sh')
      .replaceAll('/root/backups/', `${box.root}/backups/`)
      .replaceAll('/root/murphys-laws/backend/murphys.db', `${box.root}/murphys.db`);
    const result = runFile(install(box, 'test-backup-restore.sh', text), [], box, { EMAIL_TO: 'admin@example.com' });

    expect(result.stdout).not.toContain('FAIL: Cannot query');
    expect(result.stdout).toContain('PASS: Can query restored database');
    expect(result.stdout).toContain(`Sample law: ${expected}\n`);
  });

  /** Runs the whole script against a backup built by `build`, and returns its output. */
  const runAgainstBackup = (build: (db: Database.Database) => void) => {
    const box = sandbox();
    mkdirSync(path.join(box.root, 'backups'));
    const backup = path.join(box.root, 'backups', 'murphys_db_20260101_000000.db');
    const db = new Database(backup);
    try {
      build(db);
    } finally {
      db.close();
    }
    copyFileSync(backup, path.join(box.root, 'murphys.db'));
    const text = source('test-backup-restore.sh')
      .replaceAll('/root/backups/', `${box.root}/backups/`)
      .replaceAll('/root/murphys-laws/backend/murphys.db', `${box.root}/murphys.db`);
    return runFile(install(box, 'test-backup-restore.sh', text), [], box, { EMAIL_TO: 'admin@example.com' });
  };

  it('test-backup-restore.sh fails a restore whose laws table is empty instead of showing a blank sample', () => {
    const result = runAgainstBackup((db) => {
      db.exec('CREATE TABLE laws (id INTEGER PRIMARY KEY, title TEXT, text TEXT NOT NULL)');
    });

    expect(result.stdout).toContain('FAIL: Restored database has no laws to sample');
    expect(result.stdout).not.toContain('PASS: Can query restored database');
    expect(result.status).toBe(1);
  });

  it("test-backup-restore.sh reports sqlite3's own error when the restored database cannot be queried", () => {
    const result = runAgainstBackup((db) => {
      db.exec('CREATE TABLE not_laws (id INTEGER PRIMARY KEY)');
    });

    expect(result.stdout).toContain('FAIL: Cannot query restored database: ');
    expect(result.stdout).toMatch(/Cannot query restored database: .*no such table: laws/);
    expect(result.status).toBe(1);
  });
});

describe('deploy wiring', () => {
  const targets = [
    // The workflow installs the scripts with this one (see the tests below for how it is called)
    ['the GitHub workflow\'s installer (install-maintenance-scripts.sh)', path.join(scriptsDir, 'install-maintenance-scripts.sh')],
    ['npm run deploy (deploy.ts)', path.join(scriptsDir, 'deploy.ts')],
  ] as const;
  // Scripts that source the helper and are installed individually (health-check.sh is run from the repo).
  // The deploy does not install health-check.sh, nor the security monitor (installed by hand)
  const installed = MAILING_SCRIPTS.filter((script) => !['health-check.sh', 'enhanced-security-monitor.sh'].includes(script));

  describe.each(targets)('%s', (_label, file) => {
    const lines = readFileSync(file, 'utf8').split('\n');
    const copiesHelper = (line: string) => line.includes('alert-email.sh') && line.includes('cp ');
    // The line that installs a script: its own cp line, or the workflow's `for script in ...` loop.
    // (the last match: the workflow also names these scripts in an earlier check that they were uploaded)
    const installLine = (name: string) =>
      lines.reduce(
        (found, line, index) =>
          (line.includes(`/${name}`) && line.includes('cp ')) ||
          (line.includes('for script in') && line.includes(name.replace('.sh', '')))
            ? index
            : found,
        -1,
      );

    it('installs the helper into /usr/local/bin on an earlier line than every script that sources it', () => {
      const helperLine = lines.findIndex(copiesHelper);
      expect(helperLine).toBeGreaterThan(-1);
      for (const name of installed) {
        const line = installLine(name);
        expect(line, `${name} is installed`).toBeGreaterThan(-1);
        expect(line, `${name} comes after the helper`).toBeGreaterThan(helperLine);
      }
    });

    it('does not hide a failed install of the helper or of any script that now loads it', () => {
      const installing = lines.filter(
        (line) =>
          (line.includes('cp ') && (copiesHelper(line) || line.includes('$script.sh'))) ||
          installed.some((name) => line.includes('cp ') && line.includes(`/${name}`)),
      );
      expect(installing.length).toBeGreaterThanOrEqual(2);
      for (const line of installing) {
        expect(line).not.toContain('|| true');
        expect(line).not.toContain('2>/dev/null');
      }
    });
  });

  const workflow = () => readFileSync(root('.github/workflows/deploy.yml'), 'utf8');

  /** The `run: |` script of a workflow step, de-indented, found by the step's name. */
  const stepScript = (name: string): string => {
    const lines = workflow().split('\n');
    const start = lines.findIndex((line) => line.trim() === `- name: ${name}`);
    expect(start, `step "${name}" exists`).toBeGreaterThan(-1);
    const runAt = lines.findIndex((line, index) => index > start && line.trim() === 'run: |');
    expect(runAt, `step "${name}" has a run script`).toBeGreaterThan(-1);
    const indent = lines[runAt + 1].length - lines[runAt + 1].trimStart().length;
    const body: string[] = [];
    for (let index = runAt + 1; index < lines.length; index += 1) {
      const line = lines[index];
      if (line.trim() !== '' && line.length - line.trimStart().length < indent) {
        break;
      }
      body.push(line.slice(indent));
    }
    return `${body.join('\n')}\n`;
  };

  it('the workflow stops the deploy, with a message, when the helper cannot be installed', () => {
    const installer = readFileSync(path.join(scriptsDir, 'install-maintenance-scripts.sh'), 'utf8');
    expect(installer).toMatch(/alert-email\.sh[^\n]*\\\n[^\n]*chmod \+x "\$BIN_DIR\/alert-email\.sh"[^\n]*\\\n[^\n]*test -f "\$BIN_DIR\/alert-email\.sh"[^\n]*\\\n[^\n]*exit 1/);
    expect(installer).toContain('could not install $BIN_DIR/alert-email.sh');
    // and the workflow stops the deploy with the status of the installer
    expect(workflow()).toMatch(/install-maintenance-scripts\.sh" "\$TARGET_DIR" <\/dev\/null \|\| exit \$\?/);
  });

  it('the workflow stops the deploy when a monitoring script cannot be installed', () => {
    const installer = readFileSync(path.join(scriptsDir, 'install-maintenance-scripts.sh'), 'utf8');
    expect(installer).toMatch(/for script in [^\n]*; do\n[^\n]*cp [^\n]*\\\n[^\n]*chmod \+x [^\n]*\\\n[^\n]*exit 1[^\n]*\n\s*done/);
  });

  describe('the early "Check monitoring recipient secrets" step, run for real', () => {
    const check = (env: Record<string, string>) => {
      const box = sandbox();
      const file = path.join(box.root, 'check.sh');
      writeFileSync(file, stepScript('Check monitoring recipient secrets'));
      return runFile(file, [], box, env);
    };

    it.each([
      ['both set', { ALERT_EMAIL: 'alerts@example.com', EMAIL_TO: 'admin@example.com' }],
      ['only ALERT_EMAIL set', { ALERT_EMAIL: 'alerts@example.com', EMAIL_TO: '' }],
      ['only EMAIL_TO set', { ALERT_EMAIL: '', EMAIL_TO: 'admin@example.com' }],
    ])('lets the deploy continue when %s', (_name, env) => {
      expect(check(env).status).toBe(0);
    });

    it.each([
      ['both empty', { ALERT_EMAIL: '', EMAIL_TO: '' }],
      ['both whitespace-only', { ALERT_EMAIL: '  ', EMAIL_TO: '\n' }],
    ])('stops the deploy with an error annotation when %s', (_name, env) => {
      const result = check(env);
      expect(result.status).toBe(1);
      expect(result.stdout).toContain('::error::');
    });

    it('runs before anything is uploaded to the server', () => {
      const deploy = workflow();
      expect(deploy.indexOf('- name: Check monitoring recipient secrets')).toBeLessThan(deploy.indexOf('- name: Upload build artifacts'));
    });
  });

  it('the server script checks that the monitoring scripts arrived before it changes anything live', () => {
    const deploy = workflow();
    const preflight = deploy.indexOf('is missing from the uploaded release');
    expect(preflight).toBeGreaterThan(-1);
    expect(preflight).toBeLessThan(deploy.indexOf('sudo rsync -a --delete "$STAGING_DIR/web/dist/"'));
  });

  it('npm run deploy checks its scripts exist before the first sync', () => {
    const text = readFileSync(path.join(scriptsDir, 'deploy.ts'), 'utf8');
    expect(text.indexOf('nothing was changed on the server')).toBeGreaterThan(-1);
    // The first change to the server is now the upload of nginx.conf, and the syncs sit in a function that deploy() calls.
    expect(text.indexOf('nothing was changed on the server')).toBeLessThan(text.indexOf("'Uploading nginx config'"));
    expect(text.indexOf('nothing was changed on the server')).toBeLessThan(text.indexOf('await syncReleaseAndReloadNginx()'));
  });

  it('the workflow writes the recipient secrets to the server .env, and the cleanup removes only the empty optional ones', () => {
    const deploy = workflow();
    expect(deploy).toContain("EMAIL_TO=${{ secrets['EMAIL_TO'] }}");
    expect(deploy).toContain("ALERT_EMAIL=${{ secrets['ALERT_EMAIL'] }}");
    expect(deploy).toContain("HEALTH_CHECK_EMAIL_TO=${{ secrets['HEALTH_CHECK_EMAIL_TO'] }}");

    // Run the cleanup's own sed expressions (the workflow uses GNU `sed -i`; here they filter stdin).
    const cleanup = deploy.match(/sed -i (-e '[^']+' )+\.env/);
    expect(cleanup, 'the sed cleanup is in the workflow').not.toBeNull();
    const expressions = cleanup![0].replace(/^sed -i /, '').replace(/ \.env$/, '');
    const box = sandbox();
    const input = path.join(box.root, 'in.env');
    writeFileSync(input, 'EMAIL_TO=\nALERT_EMAIL=\nHEALTH_CHECK_EMAIL_TO=\nSMTP_HOST=smtp.example.com\n');
    const file = path.join(box.root, 'cleanup.sh');
    writeFileSync(file, `sed ${expressions} < "$ENV_IN"\n`);
    expect(runFile(file, [], box, { ENV_IN: input }).stdout).toBe('EMAIL_TO=\nSMTP_HOST=smtp.example.com\n');

    writeFileSync(input, 'EMAIL_TO=admin@example.com\nALERT_EMAIL=alerts@example.com\nHEALTH_CHECK_EMAIL_TO=h@example.com\n');
    expect(runFile(file, [], box, { ENV_IN: input }).stdout).toBe('EMAIL_TO=admin@example.com\nALERT_EMAIL=alerts@example.com\nHEALTH_CHECK_EMAIL_TO=h@example.com\n');
  });

  it('installs tsx where health-monitor.sh looks for it: a runtime dependency, installed by npm ci without --omit=dev', () => {
    const backendPackage = JSON.parse(readFileSync(path.join(scriptsDir, '../package.json'), 'utf8')) as { dependencies: Record<string, string> };
    expect(backendPackage.dependencies).toHaveProperty('tsx');
    expect(source('health-monitor.sh')).toContain('backend/node_modules/.bin/tsx');
    const installs = [workflow(), readFileSync(path.join(scriptsDir, 'deploy.ts'), 'utf8')].join('\n').split('\n').filter((line) => /npm (ci|install)/.test(line));
    expect(installs.length).toBeGreaterThan(0);
    for (const line of installs) {
      expect(line).not.toMatch(/--omit=dev|--production/);
    }
  });
});

describe('the scripts themselves', () => {
  it.each(MAILING_SCRIPTS)('%s uses the shared helper, never calls mail directly, and has valid syntax', (name) => {
    const text = source(name);
    expect(text).toContain('source "$_alert_helper"');
    expect(text).toContain('FATAL: cannot load alert-email.sh');
    expect(text).toMatch(/ALERT_EMAIL="\$\(resolve_alert_email[^)]*\)"/);
    expect(text).toMatch(/send_alert_mail /);
    expect(text).not.toMatch(/\bmail -s/);
    const box = sandbox();
    expect(bash(`bash -n "$SCRIPT_UNDER_TEST"`, box, { SCRIPT_UNDER_TEST: path.join(scriptsDir, name) }).status).toBe(0);
  });

  // Structure checks. The behavior itself is tested above (the state, exit-code and flow tests); these only
  // catch a script that grows an exit path which would skip the delivery check.
  // `exit 0` before any mail can have been sent is fine: --json mode in the cost report, the healthy path
  // (health-monitor.sh's is skipping a run because another one holds the lock).
  it.each([
    ['cost-optimization-report.sh', 1],
    ['enhanced-security-monitor.sh', 0],
    ['health-check.sh', 0],
    ['health-monitor.sh', 1],
    ['ssl-monitor.sh', 0],
    ['test-backup-restore.sh', 0],
  ])('%s: every exit is a failure code or goes through delivery_exit_code (%i plain exit 0 allowed)', (name, plainZero) => {
    const exits = source(name)
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => /^exit\b/.test(line));
    const unchecked = exits.filter((line) => !/^exit [12]$/.test(line) && !line.includes('delivery_exit_code'));
    expect(unchecked.filter((line) => line !== 'exit 0')).toEqual([]);
    expect(unchecked.filter((line) => line === 'exit 0')).toHaveLength(plainZero);
    expect(exits.some((line) => line.includes('delivery_exit_code'))).toBe(true);
  });

  it.each(MAILING_SCRIPTS)('%s: every "not sent" log line is followed by ALERT_UNDELIVERED=1', (name) => {
    const lines = source(name).split('\n');
    const notSent = lines.flatMap((line, index) => (/NOT SENT \(|NOT emailed \(/.test(line) ? [index] : []));
    expect(notSent.length).toBeGreaterThan(0);
    for (const index of notSent) {
      expect(lines[index + 1], `${name}:${index + 1}`).toContain('ALERT_UNDELIVERED=1');
    }
  });

  it('vulnerability-scanner.sh sends no mail and loads no mail helper (the daily report mails its output)', () => {
    const text = source('vulnerability-scanner.sh');
    expect(text).not.toMatch(/\bmail\b|ALERT_EMAIL|alert-email/);
  });

  it('no script or source file hard-codes an email address, other than example addresses and the site\'s own', () => {
    const backendRoot = path.resolve(scriptsDir, '..');
    const walk = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
        entry.isDirectory() ? walk(path.join(dir, entry.name)) : /\.(sh|ts|mjs|js)$/.test(entry.name) ? [path.join(dir, entry.name)] : [],
      );
    const allowed = /@(example\.(com|org)|murphys-laws\.com)$/i;
    const offenders: string[] = [];
    for (const file of [...walk(scriptsDir), ...walk(path.join(backendRoot, 'src'))]) {
      for (const address of readFileSync(file, 'utf8').match(/[\w.+-]+@[\w-]+(\.[\w-]+)*\.[a-z]{2,}/gi) ?? []) {
        if (!allowed.test(address)) {
          offenders.push(`${path.relative(backendRoot, file)}: ${address}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe('vulnerability-scanner.sh fail2ban section', () => {
  /**
   * Runs just the fail2ban block of the script against fake systemctl and fail2ban-client commands. The block is
   * found between the script's "# 6. Fail2ban Status" and "# 7. Open Ports" comments, so renaming those breaks this.
   */
  const report = (statusByJail: Record<string, string>, active = true) => {
    const box = sandbox();
    const fake = (name: string, body: string) => {
      writeFileSync(path.join(box.bin, name), `#!/bin/bash\n${body}\n`);
      chmodSync(path.join(box.bin, name), 0o755);
    };
    fake('systemctl', active ? 'exit 0' : 'exit 3');
    const cases = Object.entries(statusByJail)
      .map(([jail, status]) => `  ${jail}) printf '%s\\n' '${status}'; exit 0 ;;`)
      .join('\n');
    fake('fail2ban-client', `[ "$1" = status ] || exit 1\ncase "$2" in\n${cases}\n  *) echo "Sorry but the jail '$2' does not exist"; exit 255 ;;\nesac`);
    const text = source('vulnerability-scanner.sh');
    const from = text.indexOf('# 6. Fail2ban Status');
    const to = text.indexOf('# 7. Open Ports');
    expect(from, 'the "# 6. Fail2ban Status" marker moved').toBeGreaterThanOrEqual(0);
    expect(to, 'the "# 7. Open Ports" marker moved').toBeGreaterThan(from);
    const result = bash(`log() { :; }\nREPORT=""\n${text.slice(from, to)}\nprintf '%b' "$REPORT"`, box, {}, '', { prelude: '' });
    expect(result.status).toBe(0);
    return result.stdout;
  };
  const status = (current: number, total: number) =>
    `|- Currently banned:\t${current}\n\`- Total banned:\t${total}`;

  it('reports the bans from the SSH jail and the scanner jail, SSH first', () => {
    const out = report({ sshd: status(1, 4), 'nginx-scanner': status(2, 8) });

    expect(out).toContain('Fail2ban: Active');
    expect(out).toContain('SSH (sshd): currently banned 1, total bans 4');
    expect(out).toContain('scanners (nginx-scanner): currently banned 2, total bans 8');
    expect(out.indexOf('SSH (sshd)')).toBeLessThan(out.indexOf('scanners (nginx-scanner)'));
  });

  it('counts banned and total with more than one digit', () => {
    expect(report({ sshd: status(12, 1234), 'nginx-scanner': status(0, 0) })).toContain(
      'SSH (sshd): currently banned 12, total bans 1234',
    );
  });

  it('lists the scanner jail as not running, with fail2ban\'s reason, when only SSH answers', () => {
    const out = report({ sshd: status(0, 0) });

    expect(out).toContain('SSH (sshd): currently banned 0, total bans 0');
    expect(out).toContain("scanners (nginx-scanner): not running or unreadable: Sorry but the jail 'nginx-scanner' does not exist");
  });

  it('still reports the scanner jail when the SSH jail is not running', () => {
    const out = report({ 'nginx-scanner': status(2, 8) });

    expect(out).toContain("SSH (sshd): not running or unreadable: Sorry but the jail 'sshd' does not exist");
    expect(out).toContain('scanners (nginx-scanner): currently banned 2, total bans 8');
  });

  it('lists both jails as not running when neither answers, instead of printing nothing', () => {
    const out = report({});

    expect(out).toContain('Fail2ban: Active');
    expect(out).toContain('SSH (sshd): not running or unreadable');
    expect(out).toContain('scanners (nginx-scanner): not running or unreadable');
  });

  it('says so when a jail answers with output that has no counts', () => {
    const out = report({ sshd: 'garbage', 'nginx-scanner': status(2, 8) });

    expect(out).toContain('SSH (sshd): status could not be read');
    expect(out).not.toContain('currently banned ,');
  });

  it('says fail2ban is inactive without listing jails', () => {
    const out = report({ sshd: status(1, 1) }, false);

    expect(out).toContain('Fail2ban: Inactive');
    expect(out).not.toContain('sshd');
  });
});
