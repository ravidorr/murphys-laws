# Disaster Recovery Runbook

This document provides step-by-step procedures for recovering from various disaster scenarios for the Murphy's Laws infrastructure.

## Table of Contents

1. [Emergency Contacts](#emergency-contacts)
2. [Backup Locations](#backup-locations)
3. [Recovery Scenarios](#recovery-scenarios)
   - [Database Corruption](#scenario-1-database-corruption)
   - [Main Droplet Complete Failure](#scenario-2-main-droplet-complete-failure)
   - [SSL Certificate Expiration](#scenario-3-ssl-certificate-expiration)
   - [Application Not Responding](#scenario-4-application-not-responding)
4. [Service Restoration Checklist](#service-restoration-checklist)

---

## Emergency Contacts

- **Primary Administrator**: <ravidor@gmail.com>
- **Domain Registrar**: (Add registrar info)
- **Hosting Provider**: DigitalOcean
- Main Droplet IP: 167.99.53.90
- **DNS Provider**: DigitalOcean
- **Email Services**:
- Forwarding: ImprovMX (improvmx.com)
- SMTP: smtp2go.com

---

## Backup Locations

### Main Application Droplet (167.99.53.90)

**Local Backups**: `/root/backups/`
- Database: `murphys_db_YYYYMMDD_HHMMSS.db`
- Environment: `env_YYYYMMDD_HHMMSS.bak`
- Application: `murphys-laws-YYYY-MM-DD-HHMMSS.tar.gz`
- Retention: 30 days
- Schedule: Daily at 2:00 AM UTC

**Backup Script**: `/usr/local/bin/backup-murphys.sh`

**Off-site copy**: encrypted database and env copies are kept in a Backblaze B2 bucket for 30 days. If the droplet is lost, restore from there with the passphrase kept in your password manager (see "Restore drill" and "Restoring from the off-site copy after losing the droplet" in `BACKUP-RESTORE.md`).

n8n automation was retired; recovery procedures cover the main application droplet only.

### Testing Backups

```bash
# Test database backup integrity
sqlite3 /root/backups/murphys-2025-01-15-020000.db "PRAGMA integrity_check;"

# Expected output: ok
```

---

## Recovery Scenarios

### Scenario 1: Database Corruption

**Symptoms**:
- Application errors: "Database unavailable"
- SQLite integrity check fails
- Health check endpoint returns 503

**Recovery Steps**:

1. **Stop services**:
 ```bash
 ssh ravidor@167.99.53.90
 pm2 stop all
 ```

1. **Verify database is corrupted**:
 ```bash
 sqlite3 /root/murphys-laws/backend/murphys.db "PRAGMA integrity_check;"
 ```

1. **Find latest backup**:
 ```bash
 ls -lt /root/backups/*.db | head -1
 ```

1. **Restore database**:
 ```bash
 cp /root/backups/murphys-YYYY-MM-DD-HHMMSS.db /root/murphys-laws/backend/murphys.db
 ```

1. **Verify restored database**:
 ```bash
 sqlite3 /root/murphys-laws/backend/murphys.db "PRAGMA integrity_check;"
 sqlite3 /root/murphys-laws/backend/murphys.db "SELECT COUNT(*) FROM laws;"
 ```

1. **Restart services**:
 ```bash
 pm2 restart all
 ```

1. **Verify application**:
 ```bash
 curl https://murphys-laws.com/api/health
 ```

**Expected Recovery Time**: 5-10 minutes
**Data Loss**: Up to 24 hours (since last backup)

---

### Scenario 2: Main Droplet Complete Failure

**Symptoms**:
- Server unreachable
- SSH connection refused
- Website down

**Recovery Steps**:

1. **Create new DigitalOcean droplet**:
- OS: Ubuntu 24.04 LTS
- Size: 1GB RAM minimum
- Region: NYC3 (or nearest to users)
- Add SSH key: `~/.ssh/id_ed25519_digitalocean.pub`

1. **Initial server setup**:
 ```bash
 # SSH into new droplet
 ssh root@<NEW_IP>

 # Update system
 apt update && apt upgrade -y

 # Install required packages (libnginx-mod-http-brotli-static: nginx.conf uses brotli_static, and nginx -t fails without it)
 apt install -y nginx libnginx-mod-http-brotli-static git sqlite3 certbot python3-certbot-nginx \
 fail2ban ufw nodejs npm jq bc curl wget

 # Create user
 adduser ravidor
 usermod -aG sudo ravidor
 mkdir -p /home/ravidor/.ssh
 cp /root/.ssh/authorized_keys /home/ravidor/.ssh/
 chown -R ravidor:ravidor /home/ravidor/.ssh
 chmod 700 /home/ravidor/.ssh
 chmod 600 /home/ravidor/.ssh/authorized_keys
 ```

1. **Security hardening**:
 ```bash
 # Configure SSH
 sed -i 's/^#PermitRootLogin.*/PermitRootLogin no/' /etc/ssh/sshd_config
 sed -i 's/^#PasswordAuthentication.*/PasswordAuthentication no/' /etc/ssh/sshd_config
 systemctl restart sshd

 # Configure firewall
 ufw default deny incoming
 ufw default allow outgoing
 ufw allow 22/tcp
 ufw allow 80/tcp
 ufw allow 443/tcp
 ufw --force enable

 # Configure fail2ban
 cat > /etc/fail2ban/jail.local << 'EOF'
[DEFAULT]
bantime = 1h
findtime = 10m
maxretry = 3

[sshd]
enabled = true
port = 22
# No logpath: on Debian and Ubuntu fail2ban reads sshd from the systemd journal, which ignores it.
EOF
 systemctl enable fail2ban
 systemctl start fail2ban
 ```

1. **Clone repository**:
 ```bash
 cd /root
 git clone https://github.com/ravidorr/murphys-laws.git
 cd murphys-laws
 ```

1. **Install Node.js and PM2 (via nvm, as root)**: the API runs as root with root's nvm node (`backend/ecosystem.config.cjs` names `/root/.nvm/versions/node/v<.nvmrc>/bin/node`), so install both for root, from inside the clone so `nvm install` reads `.nvmrc`. Later steps in a new shell start with `. ~/.nvm/nvm.sh && nvm use`:
 ```bash
 curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.39.0/install.sh | bash
 export NVM_DIR="$HOME/.nvm"
 . "$NVM_DIR/nvm.sh"
 nvm install
 nvm use
 npm install -g pm2
 # so that `sudo pm2` finds it, as on the live server
 ln -sf "$(command -v pm2)" /usr/local/bin/pm2
 ```

1. **Restore database from backup**:

 If you have access to old droplet:
 ```bash
 scp ravidor@167.99.53.90:/root/backups/murphys-*.db /root/murphys-laws/backend/murphys.db
 ```

 If old droplet is gone, you'll need to rebuild from source:
 ```bash
 npm ci
 npm run build:backend:db
 ```

1. **Configure environment**:
 ```bash
 cat > .env << 'EOF'
SMTP_HOST=mail.smtp2go.com
SMTP_PORT=2525
SMTP_USER=your-smtp-username
SMTP_PASS=your-smtp-password
EMAIL_FROM=alerts@murphys-laws.com
# Where notices and monitoring alerts go. The monitoring scripts have no built-in address, so without
# EMAIL_TO (or ALERT_EMAIL) a rebuilt server sends no alerts. Replace the placeholder.
EMAIL_TO=<your-admin-email>
EOF
 ```

1. **Build application**:
 ```bash
 npm ci
 npm run build
 ```

1. **Install and start PM2**:
 ```bash
 pm2 start backend/ecosystem.config.cjs
 pm2 save
 # installs pm2-root.service, which brings the API back after a reboot (the deploy keeps the daemon attached to it)
 pm2 startup systemd -u root --hp /root
 ```

1. **Update DNS** (before the certificate step: the certificate check needs both names to resolve to this droplet):
- Update A record for murphys-laws.com to <NEW_IP>
- Update A record for <www.murphys-laws.com> to <NEW_IP>
- Wait for DNS propagation (5-30 minutes)

1. **Issue the SSL certificate** (before configuring nginx, because the repository's `nginx.conf` points at the certificate files and `nginx -t` fails until they exist; nginx still runs its stock config at this point):
 ```bash
 certbot certonly --nginx -d murphys-laws.com -d www.murphys-laws.com \
 --non-interactive --agree-tos --email <your-email> \
 --deploy-hook 'systemctl reload nginx'
 # the nginx plugin installs these two files; nginx.conf includes both
 test -f /etc/letsencrypt/options-ssl-nginx.conf && test -f /etc/letsencrypt/ssl-dhparams.pem && echo "certbot files present"
 ```

1. **Configure nginx** (the repository's root `nginx.conf` is the live site config: the site, the scanner defense, and the `scanner.log` that the scanner jail reads):
 ```bash
 cp /root/murphys-laws/nginx.conf /etc/nginx/sites-available/murphys-laws

 # nginx.conf serves /root/murphys-laws/web/dist as www-data, so the directories on the way there
 # must be searchable by everyone (the droplet has /root at 711; Ubuntu ships it at 700, and the
 # site then answers 403)
 chmod o+x /root
 chmod o+rx /root/murphys-laws /root/murphys-laws/web

 ln -s /etc/nginx/sites-available/murphys-laws /etc/nginx/sites-enabled/
 rm /etc/nginx/sites-enabled/default

 # Test configuration
 nginx -t

 # Restart nginx
 systemctl restart nginx
 ```

 The `nginx config` CI job (`scripts/check-nginx-config.sh`; on every pull request and every push to main, in an
 `ubuntu:24.04` container) reproduces the nginx and brotli-module packages, the site file in sites-available and
 sites-enabled and the removal of the default site from this section and the package step above, with throwaway stand-ins
 for the Certbot files; when those steps change (another module, another site layout), change the script and the job's
 package list with them.

1. **Install the scanner jail** (it bans the addresses that the nginx scanner defense drops and the ones that send junk requests nginx answers with a 400, and needs the repository's root `nginx.conf`, which writes `/var/log/nginx/scanner.log` and `access.log`):
 ```bash
 cp /root/murphys-laws/config/fail2ban/filter.d-nginx-scanner.conf /etc/fail2ban/filter.d/nginx-scanner.conf
 cp /root/murphys-laws/config/fail2ban/jail.d-nginx-scanner.local /etc/fail2ban/jail.d/nginx-scanner.local
 # Add your own address to ignoreip in the jail file BEFORE the reload
 fail2ban-regex /var/log/nginx/scanner.log /etc/fail2ban/filter.d/nginx-scanner.conf
 fail2ban-regex /var/log/nginx/access.log /etc/fail2ban/filter.d/nginx-scanner.conf
 fail2ban-client reload
 fail2ban-client status nginx-scanner # "File list" must show /var/log/nginx/scanner.log and /var/log/nginx/access.log
 ```

1. **Install monitoring scripts**:
 ```bash
 # Copy scripts
 cp backend/scripts/alert-email.sh /usr/local/bin/alert-email.sh
 cp backend/scripts/backup-offsite.sh /usr/local/bin/backup-offsite.sh
 cp backend/scripts/daily-report.sh /usr/local/bin/daily-report.sh
 cp backend/scripts/health-monitor.sh /usr/local/bin/health-monitor.sh
 cp backend/scripts/performance-tracker.sh /usr/local/bin/performance-tracker.sh
 cp backend/scripts/ssl-monitor.sh /usr/local/bin/ssl-monitor.sh
 cp backend/scripts/cost-optimization-report.sh /usr/local/bin/cost-optimization-report.sh
 cp backend/scripts/test-backup-restore.sh /usr/local/bin/test-backup-restore.sh
 cp backend/scripts/vulnerability-scanner.sh /usr/local/bin/vulnerability-scanner.sh
 cp backend/scripts/log-analyzer.sh /usr/local/bin/log-analyzer.sh

 # Make executable
 chmod +x /usr/local/bin/*.sh

 # Configure cron jobs
 crontab -e
 ```

 Add these lines:
 ```cron
 # Backup (daily at 4 AM UTC)
 0 4 * * * /usr/local/bin/backup-murphys.sh >> /var/log/backup-murphys.log 2>&1

 # Daily status report (5 AM UTC) - includes SSL monitoring, log analysis, vulnerability scan, and cost report
 0 5 * * * /usr/local/bin/daily-report.sh >> /var/log/daily-report.log 2>&1

 # Health monitoring (every 5 minutes) - proactive service restart and real-time alerts
 */5 * * * * /usr/local/bin/health-monitor.sh >> /var/log/health-monitor.log 2>&1

 # Performance tracking (hourly)
 0 * * * * /usr/local/bin/performance-tracker.sh >> /var/log/performance-tracker.log 2>&1
 ```

 **Note:** The two security monitors have their own `/etc/cron.d` files and are installed separately (see `DEPLOY-MONITORING.md`, "Security Monitors").

 **Note:** The Law of the Day selection is not in this crontab. The deploy installs it as `/etc/cron.d/murphys-laws-law-of-day` (see `DEPLOYMENT.md`, "Law of the Day Selection"), so a restored server gets it with the next deploy.

 **Note:** SSL monitoring, log analysis, vulnerability scanning (Sundays), and cost optimization (1st of month) are all integrated into the daily-report.sh script and run as part of the daily status report at 5 AM UTC.

The daily report uses `backend/scripts/render-daily-report.ts` for multipart HTML and
plain-text delivery. After deploy, validate formatting with:

```bash
sudo DAILY_REPORT_TEST_RECIPIENT=<your-email> \
  /usr/local/bin/daily-report.sh --test-email
```

1. **Verify services**:
 ```bash
 # Check PM2
 pm2 list

 # Check nginx (the first line must be 200, not 403)
 curl -I https://murphys-laws.com

 # Check API
 curl https://murphys-laws.com/api/health

 # Check SSL
 curl -vI https://murphys-laws.com 2>&1 | grep "SSL certificate"
 ```

**Expected Recovery Time**: 2-4 hours
**Data Loss**: Up to 24 hours (database) + any recent submissions

---

### Scenario 3: SSL Certificate Expiration

**Symptoms**:
- Browser shows "Your connection is not private"
- SSL certificate expired warning

**Recovery Steps**:

1. **Check certificate status**:
 ```bash
 openssl x509 -enddate -noout -in /etc/letsencrypt/live/murphys-laws.com/cert.pem
 ```

1. **Renew certificate**:
 ```bash
 certbot renew --force-renewal
 ```

1. **Restart nginx**:
 ```bash
 systemctl restart nginx
 ```

1. **Verify renewal**:
 ```bash
 curl -vI https://murphys-laws.com 2>&1 | grep "expire date"
 ```

1. **Check auto-renewal is enabled**:
 ```bash
 systemctl status certbot.timer
 systemctl enable certbot.timer
 ```

**Expected Recovery Time**: 5 minutes
**Data Loss**: None

---

### Scenario 4: Application Not Responding

**Symptoms**:
- 502 Bad Gateway
- Health checks failing
- PM2 processes stopped

**Recovery Steps**:

1. **Check PM2 status**:
 ```bash
 ssh ravidor@167.99.53.90
 pm2 list
 pm2 logs
 ```

1. **Restart PM2 processes**:
 ```bash
 pm2 restart all
 ```

1. **If restart fails, check logs**:
 ```bash
 tail -100 /root/murphys-laws/logs/api-error.log
 tail -100 /root/murphys-laws/logs/frontend-error.log
 ```

1. **Check for port conflicts**:
 ```bash
 lsof -i :5175
 lsof -i :8787
 ```

1. **If needed, rebuild and redeploy**:
 ```bash
 cd /root/murphys-laws
 git pull
 npm ci
 npm run build
 pm2 restart all
 ```

1. **Verify health**:
 ```bash
 curl https://murphys-laws.com/api/health
 ```

**Expected Recovery Time**: 5-15 minutes
**Data Loss**: None

---

## Service Restoration Checklist

After any recovery, verify these services:

- [ ] Website loads: <https://murphys-laws.com>
- [ ] API responds: <https://murphys-laws.com/api/health>
- [ ] SSL certificate valid
- [ ] Database accessible and not corrupted
- [ ] PM2 processes running
- [ ] Nginx running and configured correctly
- [ ] Fail2ban active
- [ ] Scanner jail active (`fail2ban-client status nginx-scanner` shows `/var/log/nginx/scanner.log` and `/var/log/nginx/access.log` under "File list")
- [ ] UFW firewall active
- [ ] Cron jobs configured
- [ ] Email alerts working (send test)
- [ ] Backups running
- [ ] Monitoring scripts operational
- [ ] DNS resolving correctly

---

## Testing Disaster Recovery

**Recommended**: Test recovery procedures quarterly

1. **Test database restore**:
 ```bash
 # On development/staging environment
 cp /root/backups/murphys-latest.db /tmp/test-restore.db
 sqlite3 /tmp/test-restore.db "PRAGMA integrity_check;"
 ```

1. **Test backup retrieval**:
 ```bash
 # Verify backups are accessible
 ls -lh /root/backups/
 ```

1. **Document any issues** encountered during testing

2. **Update runbook** with lessons learned

---

## Post-Recovery Actions

1. **Investigate root cause** of the incident
2. **Document** what happened and how it was resolved
3. **Update** monitoring to detect similar issues earlier
4. **Review** backup procedures
5. **Send** post-mortem report (if needed)
6. **Schedule** follow-up to verify stability

---

## Contact Information for Recovery

- **DigitalOcean Support**: <https://cloud.digitalocean.com/support>
- **Certbot/Let's Encrypt**: <https://community.letsencrypt.org>
- **GitHub Support**: <https://support.github.com>

---

**Last Updated**: 2025-01-26
**Next Review Date**: 2025-04-26
