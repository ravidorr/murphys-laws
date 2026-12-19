# Deployment Guide

## Overview

This guide explains how to safely deploy Murphy's Laws to the production droplet without causing CPU/memory issues.

## Problem We Fixed

**Previous issue:** Running `npm run preview` on the droplet triggered `vite build` every time, causing:
- Multiple concurrent builds (33+ restarts)
- 100% CPU usage
- Out of memory (OOM) on 1GB droplet
- System crash/freeze

**Solution:** Build locally, deploy only `dist/` folder, serve pre-built files.

---

## One-Time Setup (Already Done)

These steps have been completed but are documented for reference:

### On Droplet (167.99.53.90)

1. **Add swap space** (critical for 1GB droplet):
```bash
fallocate -l 2G /swapfile
chmod 600 /swapfile
mkswap /swapfile
swapon /swapfile
echo '/swapfile none swap sw 0 0' >> /etc/fstab
```

1. **Create PM2 ecosystem config** (`ecosystem.config.cjs`):
```javascript
module.exports = {
 apps: [
 {
 name: 'murphys-api',
 script: './node_modules/tsx/dist/cli.mjs',
 args: './src/server/api-server.ts',
 interpreter: '/root/.nvm/versions/node/v22.20.0/bin/node',
 cwd: '/root/murphys-laws/backend',
 // ... config ...
 }
 ]
};
```

**Note:** Frontend is served directly by Nginx from `/root/murphys-laws/web/dist/`. No Vite preview server or PM2 process is needed for the frontend.

1. **Enable PM2 auto-start**:
```bash
pm2 startup systemd
# Run the command it outputs
pm2 save
```

1. **Configure Nginx**:
```bash
# Copy nginx config from repo
sudo cp /root/murphys-laws/nginx.conf /etc/nginx/sites-available/murphys-laws

# Enable the site
sudo ln -sf /etc/nginx/sites-available/murphys-laws /etc/nginx/sites-enabled/

# Test nginx config
sudo nginx -t

# Reload nginx
sudo systemctl reload nginx
```

**IMPORTANT:** Nginx configuration details:
- Frontend is served as static files from `/root/murphys-laws/web/dist/`
- API proxy points to port **8787** (Node.js API server)
- No Vite preview server is used in production
- Canonical host is `https://murphys-laws.com`. Configure Nginx to redirect
  `https://www.murphys-laws.com` to the apex host with a permanent redirect so
  search engines do not split ranking signals across both hosts.
- **Custom 404 Page:** Configured via `error_page 404 /404.html;` to serve the styled `404.html` while returning the correct 404 status code (critical for AdSense). The PWA excludes `404.html` from service worker precache so install does not fail when GET `/404.html` returns 404 (e.g. when the file is only served as fallback). PWA `navigateFallback` is `/index.html` (app shell) so non-precached routes get the SPA and the client router can run; `offline.html` is used only for offline/catch handling.
- **AdSense:** The build includes deferred AdSense loading to prevent "No Content" violations.

---

## Port Configuration

### API Port

The API server runs on port **8787**. This is configured in:
- `backend/src/server/api-server.ts` (default port)
- `nginx.conf` (proxy_pass to API)

### Port Validation

Before deploying, validate port consistency:

```bash
npm run validate-ports
```

This ensures the API port is consistent across all configuration files.

---

## Deployment Workflow

### Option 1: Automated Deployment (Recommended)

From your local machine:

```bash
npm run deploy
```

This script:
1. Validates port configuration (`npm run validate-ports`)
2. Builds project locally (`npm run build`)
3. Syncs `dist/` to droplet via rsync
4. Restarts PM2 services
5. Shows service status

### Option 2: Manual Deployment

```bash
# 1. Build locally
npm run build

# 2. Sync to droplet
rsync -avz --delete web/dist/ ravidor@167.99.53.90:/root/murphys-laws/web/dist/

# 3. Restart services
ssh ravidor@167.99.53.90 "cd /root/murphys-laws/backend && pm2 restart ecosystem.config.cjs"

# 4. Check status
ssh ravidor@167.99.53.90 "pm2 list"
```

---

## Compression and HTTP/2

`nginx.conf` compresses text responses (`gzip_types`: CSS, JavaScript, JSON, XML, SVG and plain text). Both TLS listeners serve HTTP/2
(`listen 443 ssl http2;`, the syntax of nginx 1.24; `http2 on;` only exists from 1.25.1), and so do the two of the backend sample
configuration. It needs a build that fixes the critical nginx flaws CVE-2026-123007 and CVE-2026-123633: Ubuntu 24.04's
`nginx 1.24.0-2ubuntu7.20` or later (USN-9159-1), or upstream nginx 1.30.7 / 1.31.9 or later. Ubuntu keeps the version string 1.24.0, so
`nginx -v` cannot show the fix there: read the package revision with `dpkg -l nginx` or `apt policy nginx`, and compare the Version
field with `dpkg --compare-versions <installed> ge 1.24.0-2ubuntu7.20` (it prints nothing; exit status 0 means the build is new enough).
If a server ever runs an older build, drop the `http2` parameter from both listeners of `nginx.conf` and of the backend sample; the test in
`web/tests/nginx-performance.test.ts` expects the parameter, so change it in the same commit. A `certbot --nginx` run can rewrite a `listen 443 ssl`
line, so check HTTP/2 again after one.

Check HTTP/2 after a deploy with `curl --http2 -o /dev/null -w '%{http_version}' https://murphys-laws.com/`, which prints `2`.
The deploy reloads nginx, and a reload lets the
old workers finish their open connections (no `worker_shutdown_timeout` is set), so right after a deploy `ps aux | grep nginx` can
still show a "shutting down" worker holding an open connection for a short while; once it is gone only the new workers remain.

`npm run build` ends with `web/scripts/precompress-assets.ts`, which writes a `.gz` (level 9) and a `.br` (quality 11)
copy next to every `.js`, `.css` and `.svg` file in `web/dist/assets/` when the copy is smaller than the original. nginx
serves the `.br` copy of the content-hashed files with `brotli_static` to clients that accept brotli and the `.gz` copy
with `gzip_static` to the others, so the server does no compression work for them. The deploy
workflow uploads all of `web/dist/`, so the copies reach the server with the rest of the build. A `.gz` or `.br` file
belongs to its original. Both deploy paths replace `web/dist/` with `rsync --delete`, so the copies follow their originals;
if you prune files by hand on the server, remove the matching `.gz` and `.br` files too.

### A rejected nginx configuration

A `nginx.conf` that nginx would reject is stopped twice: in CI, and before either deploy replaces anything.

**In CI.** The `nginx config` job of `.github/workflows/lockfile-sync.yml` (part of the required `lockfile-sync` check, so a
failure blocks the merge) runs `scripts/check-nginx-config.sh` in an `ubuntu:24.04` container: the distribution nginx 1.24
with `libnginx-mod-http-brotli-static`, the file installed as `sites-available/murphys-laws` and enabled through
`sites-enabled` with the stock default site removed, and throwaway stand-ins for the certificate, the key, the
Diffie-Hellman parameters and Certbot's `options-ssl-nginx.conf`. It then runs `nginx -t`. An unknown directive, a syntax
error or a directive of a module that the job does not install fails it. The job installs the brotli package itself, so it
does not say whether the production server has it (see "Brotli for the precompressed assets" below). The container pins
the nginx release to the server's; when the server moves to another Ubuntu release, change the image there as well. To
run the same check by hand, see the header of the script (a `docker run` of `ubuntu:24.04`); it writes under `/etc`, and
refuses to run where a certificate or the site file already exists, so never run it on a server.

**In the deploy.** Both deploys install and test the new site file first, then replace the release, then reload nginx:

- The GitHub Actions deploy copies the uploaded `nginx.conf` from the staging directory into
  `/etc/nginx/sites-available/murphys-laws` (keeping the previous file) and runs `nginx -t` before the first `rsync`.
  When nginx rejects it, the previous site file is put back and the deploy fails at that step: the live tree (`web/dist`,
  the backend, the scripts, the config), the pruning of old assets, the migrations and the PM2 restart are all untouched,
  and the running nginx keeps its configuration. When nginx accepts it, the previous file stays as a backup while the
  release is copied; if a sync, the installs or the reload then fail, the deploy puts the previous site file back
  (an exit trap), so on any failure the script can see, the new file does not wait on disk for an unrelated reload (a
  Certbot renewal, a package upgrade, a reboot) to load it next to a half-copied release. A killed connection skips
  the trap: the previous copy is then in the `mktemp` file that the log names, and the new file is the live site file. Nginx is reloaded after the release is in place (the rsyncs, the
  installs, the pruning), so it does not serve the new configuration next to the old web build; the backend keeps running
  its old process until the PM2 restart further down. Once nginx has reloaded, the backup is removed (a backup that
  cannot be removed only warns), and a later failure (migrations, PM2) does not touch the site file: nginx is already
  running the new one. The repository copy `/root/murphys-laws/nginx.conf` is installed with the rest of the release, so after
  a failed deploy it can be the new file while the site file is the previous one; nothing reads it during a deploy.
- `npm run deploy` follows the same order: it uploads `nginx.conf` as `nginx.conf.next`, then one `ssh` command backs up the site
  file to `nginx.site.previous` (both next to the release in `/root/murphys-laws`), installs the upload and runs
  `nginx -t`. On rejection it puts the previous file back (or removes the new one on a server that had none), deletes
  the upload and fails, before the first sync. On acceptance the backup and the upload stay while the release is synced;
  a failure before the reload restores the previous file the same way (the repository copy `nginx.conf` is
  replaced only after the reload). After the reload the upload becomes the repository copy and the backup is removed; if
  that fails the deploy only warns and goes on. An interrupted `npm run deploy` (Ctrl-C) skips the restore, and the next
  run starts by deleting `nginx.site.previous`: copy it back first if the site must return to the previous file. If the previous file cannot be put back, the error says
  where its copy is.

A typical cause of a rejection is a directive from a module that the server does not have: install the module or correct
the file and deploy again. A manual `cp` (the runbook steps above and in `shared/docs/DEPLOY-MONITORING.md`) is not
protected: after a failed `nginx -t` there, copy the old file back before anything reloads or restarts nginx. An
`nginx -t` that passes does not prove the reload took effect: `systemctl reload` only signals nginx, so look at
`/var/log/nginx/error.log` after a release that changes the listeners. The test reads the file through
`sites-enabled/murphys-laws`, which must be the symbolic link to the `sites-available` file (the setup in
`shared/docs/DISASTER-RECOVERY.md`); with a regular copy there, `nginx -t` tests the copy and not the new file.

### Root's crontab during a deploy

The vulnerability scanner runs from the daily report, so the GitHub Actions deploy removes any standalone
`vulnerability-scanner.sh` entry from root's crontab, with `backend/scripts/remove-scanner-cron.sh`. This is housekeeping and never blocks a release: it reads the
crontab first, writes it back only from a read that succeeded, only when such a line was there and only when something
other than blank lines remains, and every problem only prints a `WARNING:` line in the deploy log while the deploy goes
on. A server with no crontab for root is left alone. A failed read (for example a permissions error), a failing `grep`,
a temporary file that cannot be created or a failed write leaves the crontab exactly as it was (a temporary file that
cannot be removed only warns), and so does a crontab
whose only entry is the scanner line (an empty crontab is never written). So a failed read can no longer delete the
other scheduled jobs. If the log shows one of these warnings, run `sudo crontab -l` on the server to see why; the
standalone entry, if it is still there, would run the scan a second time next to the daily report.

### The length of the deploy script

The `script:` of the "Deploy and restart services" step in `.github/workflows/deploy.yml` holds `${{ secrets[...] }}`
expressions, so GitHub compiles the whole script into one expression, and a workflow whose expression is over 21,000
characters is refused: every run fails with no job and no deploy can start. `actionlint` and a green pull request do not
show it. `scripts/deploy-workflow.test.ts` prints a warning (in its output and in the job summary of the run) above 18,000 characters and fails above 20,000.
Past the warning, move a block of the script into a file under `backend/scripts/` (the deploy uploads and syncs that
directory) and call it from the step, as `install-maintenance-scripts.sh`, `remove-scanner-cron.sh`,
`install-law-of-day-cron.sh` and `prune-stale-assets.mjs` are. After merging a change to a workflow, check that the run
started jobs (`gh api repos/ravidorr/murphys-laws/actions/runs/<id>/jobs --jq .total_count` is not 0).

### Brotli for the precompressed assets

nginx serves the `.br` copy of the hashed JS, CSS and SVG files with `brotli_static on;` (next to `gzip_static on;` in the
`location ~* "^/assets/..."` block of `nginx.conf`) to clients that send `Accept-Encoding: br`, the `.gz` copy to
clients that only accept gzip, and the plain file to the rest. There is no dynamic brotli (`brotli on`): every other
response keeps gzip. The `Vary: Accept-Encoding` header of the `.br` and `.gz` responses, which keeps a shared cache from
handing a brotli body to a client that cannot decode it, comes from `gzip_vary on;` in the server block (with it off,
neither static module sends `Vary`), so keep that directive.

`brotli_static` comes from the `libnginx-mod-http-brotli-static` package (Ubuntu 24.04 universe, built for the
distribution's nginx 1.24; `libnginx-mod-http-brotli-filter` is only needed for dynamic brotli, which is not used). The
package is installed on the production droplet (since 2026-11-13, version `1.0.0~rc-5build1`, with
`/etc/nginx/modules-enabled/50-mod-http-brotli-static.conf` in place). It must be installed on a server before a
release containing `brotli_static` is deployed to it: without it `nginx -t` rejects the file as an unknown directive (see
"A rejected nginx configuration" above for what the deploy does then; the CI job installs the package itself, so it
cannot tell you whether a server has it). The same holds on a new droplet and after a
rollback that removed the package, and an nginx that does not come from the Ubuntu archive cannot load the Ubuntu
module either.

On a new droplet install the package with nginx (`shared/docs/DISASTER-RECOVERY.md`). To install it on a running server:

1. `sudo apt-get install libnginx-mod-http-brotli-static`
2. `ls /etc/nginx/modules-enabled | grep brotli`, then `sudo nginx -t && sudo systemctl reload nginx` (the package
   install may already have reloaded nginx; a reload is enough, no restart is needed)
3. Verify a deployed release with the header a browser sends, over HTTP/2 the names are lower case:
   `curl -sI -H 'Accept-Encoding: gzip, deflate, br' https://murphys-laws.com/assets/<file>` shows
   `content-encoding: br`, one `cache-control` and `vary: Accept-Encoding`; with `Accept-Encoding: gzip` it shows
   `content-encoding: gzip`. A `gzip` answer to the browser header means `gzip_static` is shadowing `brotli_static`.

To roll back, revert the pull request and deploy first. Only then remove the package
(`sudo apt-get remove libnginx-mod-http-brotli-static`, then `sudo nginx -t` and `sudo systemctl reload nginx`). While
the live `nginx.conf` still contains `brotli_static`, removing the module makes the next reload fail and a restart or
reboot leave nginx down.

---

## Browser caching

The static files nginx serves from `web/dist/` are governed by four caching rules (the nested locations of `location /` in
`nginx.conf`, first match wins; `web/tests/nginx-performance.test.ts` pins the table). Everything else sends no
`Cache-Control` at all: the pages, `ads.txt`, `llms.txt`, `llms-full.txt`, `offline.html`, `.webp` images, unhashed `.woff2`
fonts and source maps.

| Files | `Cache-Control` |
| --- | --- |
| Content-hashed files under `/assets/` (`index-DZClfRb6.js`) | `public, max-age=31536000, immutable` |
| Other `.js` and `.css`, including `/sw.js`, `/offline.js` and `/styles/*` | `no-cache` |
| `/manifest.webmanifest`, `/robots.txt`, `/sitemap.xml`, `/image-sitemap.xml` | `no-cache` |
| Images (`.png`, `.jpg`, `.jpeg`, `.gif`, `.ico`, `.svg`) | `max-age=31536000` and `public, no-transform` (`expires 1y` plus `add_header`) |

`no-cache` means the browser may store the file but must revalidate it before every use; nginx answers with a `304` from the
`ETag` and `Last-Modified` it already sends. A script, stylesheet or data file that keeps its URL while its content changes
belongs in the `no-cache` rows: a script or stylesheet without a hash that is added later lands there by default. Images are
a deliberate exception: they rarely change and are not content-hashed, so they keep the one-year lifetime, and a changed
image can stay stale in browsers for up to a year. The service worker precaches the unhashed scripts, stylesheets and the
manifest with `cache: 'reload'`, so a new worker never takes an old copy from the browser's HTTP cache. A `location` that sets its own `add_header` drops the
ones inherited from above, so give each location exactly one `add_header Cache-Control`. Do not add `expires` to it unless
you want the second header on purpose, as the image rule does (`expires 1y` sends `max-age` and an `Expires` date).

To check a change against a real nginx 1.24 without touching the server, run the `nginx:1.24` image with `nginx.conf`
mounted as `/etc/nginx/conf.d/site.conf` (an empty file over `default.conf`), a built `web/dist` mounted at
`/root/murphys-laws/web/dist` (run `chmod 755 /root` in the container so the worker can read it), and a throwaway
self-signed certificate plus the `options-ssl-nginx.conf` and `ssl-dhparams.pem` paths the file includes under
`/etc/letsencrypt/`. Then `nginx -t` and `curl -skI --resolve murphys-laws.com:<port>:127.0.0.1 https://murphys-laws.com:<port>/sw.js`.

---

## Monitoring

### Check Service Status

```bash
ssh ravidor@167.99.53.90 "pm2 list"
```

### View Logs

```bash
# PM2 logs
ssh root@167.99.53.90 "pm2 logs"

# API logs
ssh root@167.99.53.90 "tail -f /root/murphys-laws/backend/logs/api-out.log"

# Nginx access logs
ssh root@167.99.53.90 "tail -f /var/log/nginx/access.log"

# Nginx error logs
ssh root@167.99.53.90 "tail -f /var/log/nginx/error.log"
```

### Check System Resources

```bash
ssh ravidor@167.99.53.90 "free -h && top -b -n 1 | head -15"
```

---

## Troubleshooting

### Services Won't Start

```bash
# Check PM2 logs
ssh root@167.99.53.90 "pm2 logs --err --lines 50"

# Check if API port is in use
ssh root@167.99.53.90 "lsof -i :8787"

# Restart services
ssh root@167.99.53.90 "cd /root/murphys-laws/backend && pm2 restart all"
```

### High CPU/Memory Usage

```bash
# Check what's running
ssh root@167.99.53.90 "ps aux | grep -E 'node|npm' | grep -v grep"

# Check PM2 process memory
ssh root@167.99.53.90 "pm2 list"

# Restart PM2 properly
ssh root@167.99.53.90 "cd /root/murphys-laws/backend && pm2 restart ecosystem.config.cjs"
```

### Frontend Not Loading (404 or 502 errors)

```bash
# Check Nginx is serving the correct directory
ssh root@167.99.53.90 "ls -la /root/murphys-laws/web/dist/"

# Check Nginx configuration
ssh root@167.99.53.90 "grep 'root /root' /etc/nginx/sites-available/murphys-laws"

# Check Nginx error logs
ssh root@167.99.53.90 "tail -50 /var/log/nginx/error.log"

# Verify permissions
ssh root@167.99.53.90 "namei -l /root/murphys-laws/web/dist/index.html"
```

---

## Important Notes

- **DO** build locally and deploy `web/dist/` folder
- **DO** use `npm run deploy` for deployments
- **DO** ensure Nginx has proper permissions to read `/root/murphys-laws/web/dist/`
- **DON'T** run `vite build` on the droplet (build locally)
- **DON'T** disable swap space
- **DON'T** run a Vite preview server in production (Nginx serves static files directly)

---

## IndexNow

After each production deploy the site tells IndexNow (Bing, Yandex, Seznam, Naver and the other taking part engines; Google does not take part, so Search Console stays as it is) which pages are new or changed. The script is `web/scripts/indexnow.ts`, the key is the one constant in `web/scripts/indexnow-key.ts`, and the key file `web/public/<key>.txt` is served at the site root (the key is public by design: it only proves the site is ours).

- **Which pages:** the deploy saves the live `sitemap.xml` before it replaces it, and after the deploy the script compares that copy with the sitemap that is live then (so a deploy that failed before the rsync sends nothing, and one that failed after it still sends its pages). A page is sent when its `<loc>` is new or its `<lastmod>` differs. That covers laws (`/law/<slug>`), categories, hubs, content pages and the eight locale versions, with no stored state. The HTML is not hashed because every page names hashed bundle files, so any code change would look like a change to every page. Only `https://murphys-laws.com` URLs are sent, deduplicated, never a numeric `/law/<id>` address, in requests of at most 10,000 URLs; a 429 is retried once. Nothing but the host, the key, the key location and URLs leaves the runner.
- **Known gaps:** a URL that IndexNow did not receive is not offered again by the next deploy (its baseline is the sitemap this deploy published), and neither are the changes of a run that is re-run after the rsync ("Re-run failed jobs" saves the already-live sitemap). The log lists the unsent URLs and the run gets a warning annotation; send them again with `--all`. `lastmod` is a date, so a same-day edit after that day's earlier deploy waits for the next day's deploy; pages that were removed are not sent. A law published by `review-laws` without a deploy gets its page, and its sitemap entry, at the next deploy, and is sent then.
- **First run:** with no previous sitemap (the fetch failed, or the file is empty) only the 50 newest URLs are sent, never the whole site.
- **Never fails the deploy:** both workflow steps are `continue-on-error`, the script exits 0 whatever IndexNow answers, and the result is in the job summary of the deploy run. Problems are `::warning::` annotations and lines in the job summary. If the key file is not served with the key (for example an nginx rule blocks it), the submission is skipped and the reason is named.
- **Dry run** (sends nothing, prints the URLs, the new sitemap is `web/dist/sitemap.xml` of the last `npm run build:web`, and `previous-sitemap.xml` is a saved copy of the live one, relative to `web/`; leave `--previous` out to see the first-run list):

```bash
npm run indexnow --workspace web -- --dry-run --previous previous-sitemap.xml
```

- **Deliberate full resubmit** of every URL of the live sitemap (about 2,700), for example after changing the key or a site-wide change:

```bash
npm run indexnow --workspace web -- --all --sitemap https://murphys-laws.com/sitemap.xml
```

## Scheduled Jobs (Cron)

### Law of the Day Selection

A daily job picks the day's Law of the Day at midnight UTC, so it is chosen on a schedule and not by the first visitor of the day. **The deploy installs it; do not add it to a crontab by hand.** The schedule is the repository file `backend/config/cron.d/murphys-laws-law-of-day`, and both `deploy.yml` and `npm run deploy` run `backend/scripts/install-law-of-day-cron.sh` after the dependencies are installed and the migrations ran, on every deploy (it is safe to repeat). Despite its name it installs every `backend/config/cron.d/murphys-laws-*` file (the Law of the Day pick and the daily email and push, below), all or nothing: when one file fails its checks none is installed and the ones already installed stay as they were. It:
- stops with an error, before changing anything, when the job could not start: a schedule file, `backend/scripts/run-cron-job.sh` (which must be executable) or the script a job runs, `backend/node_modules/tsx`, `.nvmrc` or `crontab` is missing, or the node that the job runs is missing, cannot report its version, is not the major Node version of `.nvmrc` or cannot load `better-sqlite3` (that node is the one the deploy itself runs with, the nvm node of `.nvmrc`, which `better-sqlite3` was built for: both deploy paths pass it as `LAW_OF_DAY_NODE_BIN` and the installer writes its absolute path into the job, so the next deploy follows a Node upgrade; if the variable is not set at all the installer uses `/usr/bin/node`, which should then be a symlink to the nvm node, see `PREVENTING-502-ERRORS.md`; on the production server it is a symlink to the same nvm node, see "Verified server facts" below)
- replaces each `/etc/cron.d/murphys-laws-*` file (`murphys-laws-law-of-day` and `murphys-laws-daily-notifications`) in one step (a temporary file in `/etc/cron.d`, then a rename), mode 644 and owned by root, as cron requires; cron ignores a file there whose name contains a dot, so the name has none, and any edit made on the server is overwritten
- creates `backend/logs`, which the job's log is in (the deploy's cleanup of old root-level files removes `/root/murphys-laws/logs`, not this one)
- removes the old `select-law-of-day.mjs` line from root's crontab, so the job does not run twice, and then the old `.mjs` script, only after the new job is installed and the old line is gone (the deploys' `rsync --delete` leaves that one script alone, so a refused install, or an old line that could not be removed, leaves the line and its file as they were). The crontab is read into a variable and written back only from a successful read, only when that line was there and only when something other than blank lines remains: root's crontab is never emptied, and when the old line is its only entry it stays and the deploy prints a warning
- warns when the server's time zone is not UTC: the Debian and Ubuntu `cron` package, which the production server runs, ignores the `CRON_TZ=UTC` line of the file (its `crontab(5)` documents only `TZ`, which sets the job's environment and not its schedule, and its Debian changelog carries a `No-multiple-timezones.patch`), so the job runs in the server's own time zone, at 00:00 local time. The production server is `Etc/UTC`, so there that is 00:00 UTC; the warning covers a server in another zone (it is printed at deploy time only, does not stop the deploy, compares the current UTC offset and does not detect which cron package is installed), and the `CRON_TZ=UTC` line is kept only because it is harmless there and cronie honors it. On a server east of UTC the job runs before 00:00 UTC, so it only finds the day before already picked and the first visitor picks again. The pick is for the current UTC day whenever it runs, so it is still the right law

A failure of the installer is only a warning in the deploy (`WARNING: the cron schedules (Law of the Day, daily email and daily push) were not installed ...`) and never holds back a release, because the API picks the law on the first request of the day when the job is not installed. Until a deploy installs them nothing picks the law at midnight, nothing sends the daily email or push, and no failure alert is mailed; the job installed by an earlier deploy stays, and fails in its log if the node path in it has gone, until the next deploy replaces it. Look for that line in the deploy log when the pick time (below) is late.

The job is (the repository file; the installer replaces `/usr/bin/node` with the absolute path of the deploy's node, for example `/root/.nvm/versions/node/v22.20.0/bin/node`):

```cron
0 0 * * * root /root/murphys-laws/backend/scripts/run-cron-job.sh law-of-day /usr/bin/node node_modules/tsx/dist/cli.mjs scripts/select-law-of-day.ts
```

`run-cron-job.sh` is how every nightly job starts; see "Failure alerts and the did-not-run check" below.

**What it does:**
- Runs daily at 00:00 UTC and picks today's (UTC) law
- Selects highest-voted law not featured in last 365 days, with an alphabetical tiebreaker
- Never picks a corollary (a law linked to a published parent by a `COROLLARY_OF` row in `law_relations`), in the one-year query or in the fallback that ignores the year when every law was featured. The only case with nothing to pick is no published law at all: the job then logs an error and exits 1, and the API answers 404. A pick already recorded for the day is kept as it is
- Stores selection in `law_of_the_day_history` table, through the same `LawService.selectLawOfTheDay` the API uses
- Keeps one live pick per UTC day, however often it runs and even when it meets a request at midnight: the check and the insert are one `BEGIN IMMEDIATE` transaction, so the second to arrive finds the first one's pick. (A replacement pick is added for the same date only when the law picked was unpublished since.) The API still picks on a request if the job did not run
- Logs a timestamped line to `backend/logs/law-of-day.log` (`Picked law ...`, `Already picked ...`, or an error and a non-zero exit), after the untimestamped `Database connected` line of the database service
- A failure of the job is mailed (see "Failure alerts and the did-not-run check" below) and the daily report flags a job that did not run; the API quietly picks instead, so check `created_at` (below) too: a pick made after about 00:05 UTC means the job did not do it

**Verification:**
```bash
# The schedule is installed, and the old crontab line is gone (the grep prints nothing)
cat /etc/cron.d/murphys-laws-law-of-day
sudo crontab -l | grep select-law-of-day

# Cron started the job at midnight (this shows only that it started; the log line below says what it did)
sudo journalctl -u cron --since "yesterday" --no-pager | grep select-law-of-day
tail -5 /root/murphys-laws/backend/logs/law-of-day.log

# Today's pick was made at 00:00, not by a visitor (created_at is UTC)
sudo sqlite3 -readonly /root/murphys-laws/backend/murphys.db "SELECT featured_date, law_id, created_at FROM law_of_the_day_history ORDER BY id DESC LIMIT 3"

# Run it by hand (safe at any time: it only picks if today has no pick)
sudo bash -c 'source /root/.nvm/nvm.sh && cd /root/murphys-laws/backend && node node_modules/tsx/dist/cli.mjs scripts/select-law-of-day.ts'
```

To stop the schedule, delete `/etc/cron.d/murphys-laws-law-of-day` and the repository file together (the deploy reinstalls it otherwise); the API then picks on the first request of each day.

### Daily Law of the Day Email

Subscribers who confirmed their address get the day's law by email at 06:15 UTC, after the selection job (SMTP must be configured in the backend `.env`). **The deploy installs it** with the Law of the Day job, from `backend/config/cron.d/murphys-laws-daily-notifications`; do not add it to a crontab by hand. The repository file runs it through `run-cron-job.sh` (the installer writes the deploy's node in place of `/usr/bin/node`), logging to `backend/logs/daily-email.log`:

```cron
15 6 * * * root /root/murphys-laws/backend/scripts/run-cron-job.sh daily-email /usr/bin/node node_modules/tsx/dist/cli.mjs scripts/send-daily-law-email.ts
```

**What it does:**
- Sends today's Law of the Day to every confirmed subscriber who has not had it yet
- Records each send, so running it twice (or after a partial failure) never mails anyone twice
- Exits non-zero if any send failed; the next run retries those subscribers

### Daily Law of the Day Browser Notification

Browsers subscribed to the notification get the day's law as a push message. Generate the VAPID key pair once and add it as the GitHub Actions secrets `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` (a `mailto:` address). The deploy workflow writes them into `backend/.env` on every deploy, so a hand edit of that file would be overwritten. For a local run they go in `.env` (see `.env.example`):

```bash
cd /root/murphys-laws/backend && npx web-push generate-vapid-keys
```

Keep the pair: changing it drops every existing browser subscription. The send is scheduled at 06:20 UTC, after the selection job, in the same repository file as the email (`murphys-laws-daily-notifications`, installed by the deploy), logging to `backend/logs/daily-push.log`:

```cron
20 6 * * * root /root/murphys-laws/backend/scripts/run-cron-job.sh daily-push /usr/bin/node node_modules/tsx/dist/cli.mjs scripts/send-daily-law-push.ts
```

**What it does:**
- Sends today's Law of the Day to every subscribed browser that has not had it yet and records each send
- Deletes subscriptions the push service reports as gone (404 or 410)
- Does nothing (and says so in the log) until all three VAPID variables are set
- Exits non-zero if any send failed; the next run retries those subscriptions

### Failure alerts and the did-not-run check

Every file in `backend/config/cron.d` starts its job through `backend/scripts/run-cron-job.sh JOB_NAME COMMAND...` (issues #348 and #371). The wrapper:
- runs the command from `backend/` and appends its output, with a start and an end line, to `backend/logs/JOB_NAME.log` (`law-of-day`, `daily-email`, `daily-push`)
- stops it after `CRON_JOB_TIMEOUT` seconds (default 1800; exit status 124) when `timeout` exists
- records each run in `backend/logs/cron-state/JOB_NAME.state` (`last_start`, `last_end`, `last_status`, `last_success`, `failures`)
- on a non-zero exit, mails an alert through `alert-email.sh` (the recipient is `ALERT_EMAIL`, then `EMAIL_TO`; see `DEPLOY-MONITORING.md`) with the job name, the exit status and the last 20 log lines. It mails on the 1st, 2nd, 4th, 8th... failure in a row, so a job that keeps failing does not mail every day; a success resets the count and mails nothing

A job that never starts (cron down, the file ignored, a wrong path) sends no failure mail, so the daily status report has a `NIGHTLY CRON JOBS` section: the last run of each job, and a flag (also in the at-a-glance summary) when a job has no successful run in the last 26 hours, or no recorded run at all (a new server shows this until the first run after the deploy). The check reads the state files, so it needs the wrapper; a job run by hand without it is not recorded.

```bash
# What the wrapper recorded for each job
sudo head /root/murphys-laws/backend/logs/cron-state/*.state
# Force a failure to see one alert (the job name is only a label for the state and log files)
sudo /root/murphys-laws/backend/scripts/run-cron-job.sh alert-test false
sudo rm /root/murphys-laws/backend/logs/cron-state/alert-test.state /root/murphys-laws/backend/logs/alert-test.log
```

---

## Verified server facts

Checked read-only on the production server on 2026-11-13 (issue #351); the Node and PM2 entries below were updated on 2026-11-20. Re-check them after an operating system upgrade.

- **nginx:** `/etc/nginx/sites-enabled/murphys-laws` is a symlink to `/etc/nginx/sites-available/murphys-laws`, so `nginx -t` reads the file the deploy installs.
- **Time zone:** `Etc/UTC` (`timedatectl`).
- **cron:** the Debian and Ubuntu `cron` package, version `3.0pl1-184ubuntu2`, not cronie. It does not support `CRON_TZ`: its `crontab(5)` documents only `TZ` (the job's environment, not its schedule) and its Debian changelog carries a `No-multiple-timezones.patch`. That is documentation and package evidence: no test job with another `CRON_TZ` was run, and none could show a difference while the zone is UTC. Jobs in `/etc/cron.d` therefore run in the server's time zone, which is UTC, so the `CRON_TZ=UTC` line of `backend/config/cron.d/murphys-laws-law-of-day` changes nothing there. It is kept because it is harmless; the installer's deploy-time warning for a server that is not in UTC (see "Law of the Day Selection" above) is the only check on the zone.
- **Node:** one version, the one in `.nvmrc` (`22.20.0`): `/usr/bin/node` is a symlink to `/root/.nvm/versions/node/v22.20.0/bin/node`, root's nvm default alias resolves to it, PM2 runs the API with it (`interpreter` in `backend/ecosystem.config.cjs`) and the deploy and the cron jobs use it. A test (`backend/tests/node-version-alignment.test.ts`) fails when `.nvmrc`, the `interpreter` or the PM2 path in `render-daily-report.ts` disagree. Until 2026-11-20 `.nvmrc` said `22.16.0` while PM2 ran `22.20.0`, which left two PM2 installs.
- **PM2:** one install, `/root/.nvm/versions/node/v22.20.0/lib/node_modules/pm2` (the `pm2-root.service` unit runs it at boot). `/usr/local/bin/pm2` is a symlink to it, made by hand on 2026-11-20 so that `sudo pm2` works; no deploy step creates it. A deploy runs `pm2 update`, which relaunches the PM2 daemon outside systemd, so it then hands the daemon back to `pm2-root.service` (after `pm2 save`, only where the unit exists): it stops the unit before touching PM2 (so an active unit cannot kill the new daemon mid-deploy), then after `pm2 save` runs `pm2 kill` on the outside daemon and starts the unit, whose `pm2 resurrect` launches a new daemon from the saved list, and `systemctl is-active pm2-root` reads `active` again. A plain `systemctl restart` would not do: on the inactive unit it skips the stop.

---

## Node.js Version Management

### Critical: System Node Must Match NVM Node

The versions on the production server, and why `/usr/bin/node` and the node of the Law of the Day job differ, are in "Verified server facts" above.

**The Problem:**
PM2 may use `/usr/bin/node` (system Node.js) instead of the NVM version specified in `ecosystem.config.cjs`. This causes `better-sqlite3` and other native modules to fail with MODULE_VERSION mismatch errors, resulting in 502 Bad Gateway.

**The Solution:**
System Node.js (`/usr/bin/node`) must be a symlink to the NVM Node.js version:

```bash
# Check current versions
/usr/bin/node --version           # System Node
~/.nvm/versions/node/v22.20.0/bin/node --version  # NVM Node

# If they differ, create symlink (one-time setup)
sudo mv /usr/bin/node /usr/bin/node.bak
sudo ln -s ~/.nvm/versions/node/v22.20.0/bin/node /usr/bin/node

# Verify
/usr/bin/node --version           # Should match NVM version
```

### Validating Node.js Versions

Before deploying, validate that Node.js versions are correctly configured:

```bash
# Local validation
npm run validate:node

# Server validation (checks PM2 processes)
npm run validate:node-server
```

The validation checks:
- Local Node.js meets `package.json` requirements
- System Node.js matches NVM Node.js
- PM2 processes are using the correct Node.js version
- better-sqlite3 is compiled

### Deployment Script Enhancements

The `npm run deploy` script now automatically:
1. Validates Node.js versions on the server
2. Installs dependencies with `npm ci`
3. Rebuilds native modules with `npm rebuild better-sqlite3`
4. Restarts PM2 with NVM environment

This prevents MODULE_VERSION mismatch errors during deployments.

## System Updates & Native Modules

### After Kernel or Python Updates

When system packages are updated (especially kernel or Python versions), native Node.js modules must be rebuilt:

```bash
# SSH to the droplet
ssh root@167.99.53.90

# Rebuild native modules (e.g., better-sqlite3)
sudo -u root bash -c 'source ~/.nvm/nvm.sh && cd /root/murphys-laws/backend && npm rebuild'

# Restart API to use rebuilt modules
sudo -u root bash -c 'source ~/.nvm/nvm.sh && pm2 restart murphys-api'
```

**Why this is necessary:**
- Native modules like `better-sqlite3` are compiled against specific Node.js versions and kernel/library versions
- System updates or Node.js version changes can break these compiled binaries
- Symptoms: API crashes with module loading errors, 502 Bad Gateway, MODULE_VERSION mismatch

**When to rebuild:**
- After kernel updates (e.g., `6.8.0-87` → `6.8.0-88`)
- After Python/system library updates
- After Node.js version changes
- After `apt-get upgrade` or `apt-get dist-upgrade`
- After `npm ci` or `npm install` on the server

### System Update Checklist

1. Apply system updates:
   ```bash
   sudo apt-get update && sudo apt-get upgrade -y
   sudo apt-get dist-upgrade -y  # For kernel updates
   ```

2. Reboot if kernel was updated:
   ```bash
   sudo reboot
   ```

3. After reboot, validate Node.js configuration:
   ```bash
   npm run validate:node-server
   ```

4. Rebuild native modules:
   ```bash
   ssh root@167.99.53.90 "sudo -u root bash -c 'source ~/.nvm/nvm.sh && cd /root/murphys-laws/backend && npm rebuild'"
   ```

5. Restart PM2 services:
   ```bash
   ssh root@167.99.53.90 "sudo -u root bash -c 'source ~/.nvm/nvm.sh && pm2 restart all'"
   ```

6. Verify services are running:
   ```bash
   pm2 list
   curl https://murphys-laws.com/api/v1/health
   curl https://murphys-laws.com/api/v1/law-of-day
   ```

---

## Architecture

```
Local Dev Machine
 └─> npm run build (builds web/dist/)
 └─> npm run deploy
     ├─> rsync web/dist/ to droplet
     ├─> rsync backend/ files to droplet
     └─> pm2 restart

Droplet (167.99.53.90)
 ├─> Nginx (serves static files from /root/murphys-laws/web/dist/)
 └─> murphys-api (Node.js API on :8787 via PM2)
```

**Production Request Flow:**
1. User requests `https://murphys-laws.com/` → Nginx serves `/root/murphys-laws/web/dist/index.html`
2. User requests `https://murphys-laws.com/assets/style.css` → Nginx serves static file with 1-year cache
3. User requests `https://murphys-laws.com/api/v1/laws` → Nginx proxies to Node.js API on `127.0.0.1:8787`

---

## Error Monitoring (Sentry)

The application uses Sentry for production error tracking. Errors from both the frontend and backend are reported to Sentry for monitoring and debugging.

### GitHub Secrets Required

Add these secrets to GitHub repository settings (Settings > Secrets > Actions):

| Secret | Description |
|--------|-------------|
| `SENTRY_DSN` | Sentry Data Source Name (required for error tracking) |
| `SENTRY_AUTH_TOKEN` | Auth token for source map uploads (optional but recommended) |
| `SENTRY_ORG` | Sentry organization slug (required for source maps) |
| `SENTRY_PROJECT` | Sentry project slug (required for source maps) |

---

## Future Improvements

- GitHub Actions automated deployments (implemented)
- Health check endpoints (implemented)
- Sentry error tracking (implemented)
- Implement zero-downtime deployments
- Consider upgrading to 2GB droplet or using CDN for static assets
