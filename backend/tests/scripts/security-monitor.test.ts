import { chmodSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { install, readLog, runFile, sandbox, type Sandbox, scriptsDir } from '../helpers/shell-sandbox.ts';

// Runs both security monitors whole, with /var/log redirected into the sandbox and fake systemctl, df,
// openssl, pm2 and mail on the PATH.

const script = (name: string) => readFileSync(path.join(scriptsDir, name), 'utf8');
const cronFile = (name: string) => readFileSync(path.join(scriptsDir, '../config/cron.d', name), 'utf8');

const HEAD = '2026-12-26T12:00:00.000000+00:00 web-1';
const ROOT_PASSWORD = `${HEAD} sshd[10]: Accepted password for root from 203.0.113.7 port 50000 ssh2`;
const ROOT_KEY = `${HEAD} sshd-session[11]: Accepted publickey for root from 203.0.113.7 port 50001 ssh2`;
const SUDO_SEARCH = `${HEAD} sudo:  admin : USER=root ; COMMAND=/usr/bin/grep 'Accepted password for root' /var/log/auth.log`;
const DIGITALOCEAN = `${HEAD} sshd[12]: Accepted publickey for root from 162.243.0.5 port 50002 ssh2`;

interface Fakes {
  disk?: number;
  inactive?: string;
  pm2?: string;
  pm2Exit?: number;
  /** Seconds left on the certificate */
  certSeconds?: number;
  badCert?: boolean;
  /** A log file that is not there */
  missing?: string;
}

function setup(name: string, authLines: string[], fakes: Fakes = {}) {
  const box = sandbox();
  const { disk = 40, inactive = '', pm2 = '| murphys-api | online |', pm2Exit = 0, certSeconds = 90 * 86400, badCert = false, missing } = fakes;
  const fake = (command: string, body: string) => {
    const file = path.join(box.bin, command);
    writeFileSync(file, `#!/bin/bash\n${body}\n`);
    chmodSync(file, 0o755);
  };
  fake('df', `echo "Filesystem 1024-blocks Used Available Capacity Mounted"; echo "/dev/vda1 24 1 1 ${disk}% /"`);
  fake('systemctl', `[ "\${@: -1}" != "${inactive}" ]`);
  fake('pm2', `echo "${pm2}"; exit ${pm2Exit}`);
  fake('openssl', `[ "$2" = -checkend ] || exit ${badCert ? 1 : 0}; [ ${certSeconds} -gt "$3" ]`);
  const cert = path.join(box.root, 'cert.pem');
  writeFileSync(cert, '');
  writeFileSync(path.join(box.root, 'auth.log'), authLines.map((line) => `${line}\n`).join(''));
  writeFileSync(path.join(box.root, 'fail2ban.log'), '');
  if (missing) rmSync(path.join(box.root, missing));
  const file = install(box, name, script(name));
  const run = (env: Record<string, string> = {}) =>
    runFile(file, [], box, { CERT_FILE: cert, EMAIL_TO: 'admin@example.com', ...env });
  return { box, run };
}

const logged = (box: Sandbox) => readLog(path.join(box.root, 'security-monitor.log'));

describe('security-monitor.sh', () => {
  it('logs a root login that sshd accepted with a password', () => {
    const { box, run } = setup('security-monitor.sh', [ROOT_PASSWORD]);
    expect(run().status).toBe(0);
    expect(logged(box)).toContain('CRITICAL: Root login detected!');
    expect(logged(box)).toContain('from 203.0.113.7');
  });

  it('ignores a sudo line that quotes the text it looks for', () => {
    const { box, run } = setup('security-monitor.sh', [SUDO_SEARCH]);
    const result = run();
    expect(result.status).toBe(0);
    expect(result.stderr).toBe('');
    expect(logged(box)).not.toContain('CRITICAL');
    expect(logged(box)).toContain('Monitor Complete');
  });

  it('logs a root login by key', () => {
    const { box, run } = setup('security-monitor.sh', [ROOT_KEY]);
    run();
    expect(logged(box)).toContain('CRITICAL: Root login detected!');
  });

  it.each(['auth.log', 'fail2ban.log'])('says so when %s cannot be read', (missing) => {
    const { box, run } = setup('security-monitor.sh', [], { missing });
    run();
    expect(logged(box)).toContain(`${missing}; its check did not run`);
  });

  it('counts fail2ban bans and warns about a full disk, and sends no mail', () => {
    const { box, run } = setup('security-monitor.sh', [], { disk: 85 });
    writeFileSync(path.join(box.root, 'fail2ban.log'), 'NOTICE [sshd] Ban 203.0.113.7\n');
    run();
    expect(logged(box)).toContain('1 IP(s) banned by fail2ban');
    expect(logged(box)).toContain('Disk usage is at 85%');
    expect(readLog(box.mailLog)).toBe('');
  });
});

describe('enhanced-security-monitor.sh', () => {
  const run = (authLines: string[] = [], fakes: Fakes = {}, env: Record<string, string> = {}) => {
    const { box, run: start } = setup('enhanced-security-monitor.sh', authLines, fakes);
    const result = start(env);
    return { result, log: logged(box), mail: readLog(box.mailLog) };
  };

  it('sends nothing on a healthy server', () => {
    const { result, log, mail } = run();
    expect(result.status).toBe(0);
    expect(log).not.toMatch(/CRITICAL|WARNING/);
    expect(mail).toBe('');
  });

  it('mails the configured recipient about a root login by key', () => {
    const { log, mail } = run([ROOT_KEY]);
    expect(log).toContain('Unauthorized root login detected!');
    expect(mail).toContain('ARG<admin@example.com>');
    expect(mail).toContain('CRITICAL Security Alert');
  });

  it('does not report a sudo line that quotes the text', () => {
    const { log, mail } = run([SUDO_SEARCH]);
    expect(log).not.toContain('CRITICAL');
    expect(mail).toBe('');
  });

  it('logs, and does not mail, a login from a DigitalOcean range', () => {
    const { log, mail } = run([DIGITALOCEAN]);
    expect(log).toContain('[WARNING] Root login from a DigitalOcean range');
    expect(mail).toBe('');
  });

  it('mails each login once, with its log line, and a later one again', () => {
    const { box, run: start } = setup('enhanced-security-monitor.sh', [ROOT_KEY]);
    start();
    start();
    expect(readLog(box.mailLog).match(/ARGS:/g)).toHaveLength(1);
    expect(readLog(box.mailLog)).toContain('from 203.0.113.7 port 50001');
    writeFileSync(path.join(box.root, 'auth.log'), `${ROOT_KEY}\n${ROOT_KEY.replace('T12:00', 'T13:00')}\n`);
    start();
    expect(readLog(box.mailLog).match(/ARGS:/g)).toHaveLength(2);
  });

  it('reports every new login, however many there are, before marking them reported', () => {
    const lines = Array.from({ length: 11 }, (_, index) => ROOT_KEY.replace('port 50001', `port ${60000 + index}`));
    const { mail, log } = run(lines);
    for (let index = 0; index < 11; index += 1) {
      expect(mail).toContain(`port ${60000 + index}`);
      expect(log).toContain(`port ${60000 + index}`);
    }
  });

  it('tries an undelivered login alert again', () => {
    const { box, run: start } = setup('enhanced-security-monitor.sh', [ROOT_KEY]);
    start({ MAIL_EXIT: '1' });
    start();
    expect(readLog(box.mailLog).match(/ARGS:/g)).toHaveLength(2);
  });

  it('reads the rotated log too', () => {
    const { box, run: start } = setup('enhanced-security-monitor.sh', []);
    writeFileSync(path.join(box.root, 'auth.log.1'), `${ROOT_KEY}\n`);
    start();
    expect(readLog(box.mailLog)).toContain('Unauthorized root login detected!');
  });

  it.each([
    ['a stopped service', { inactive: 'nginx' }, 'Service nginx is not running!'],
    ['a stopped PM2 process', { pm2: 'murphys-api stopped' }, '1 PM2 process(es) stopped or errored!'],
    ['an errored PM2 process', { pm2: 'murphys-api errored' }, '1 PM2 process(es) stopped or errored!'],
    ['a certificate with under 7 days left', { certSeconds: 86400 }, 'SSL certificate expires within 7 days!'],
    ['a nearly full disk', { disk: 95 }, 'Disk usage at 95%'],
    ['a PM2 list without the app', { pm2: '' }, 'murphys-api is not online in PM2!'],
    ['PM2 that cannot be listed', { pm2Exit: 1 }, 'Could not list the PM2 processes'],
    ['a certificate it cannot read', { badCert: true }, 'Cannot read the SSL certificate'],
    ['a missing auth log', { missing: 'auth.log' }, 'its check did not run'],
    ['a missing fail2ban log', { missing: 'fail2ban.log' }, 'its check did not run'],
  ])('mails about %s', (_label, fakes: Fakes, message) => {
    expect(run([], fakes).mail).toContain(message);
  });

  it('only logs a warning for a certificate with under 30 days left', () => {
    const { log, mail } = run([], { certSeconds: 20 * 86400 });
    expect(log).toContain('expires within 30 days');
    expect(mail).toBe('');
  });

  it('exits 2 when an alert could not be delivered', () => {
    const { result, log } = run([ROOT_KEY], {}, { MAIL_EXIT: '1' });
    expect(result.status).toBe(2);
    expect(log).toContain('ALERT NOT SENT');
  });
});

describe.each(['security-monitor', 'enhanced-security-monitor'])('cron.d/%s', (name) => {
  it('runs the installed script as root every 6 hours, quietly, and ends with a newline', () => {
    const text = cronFile(name);
    expect(text).toContain(`\n0 */6 * * * root /usr/local/bin/${name}.sh > /dev/null 2>> /var/log/security-monitor.log\n`);
    expect(text.endsWith('\n')).toBe(true);
  });
});
