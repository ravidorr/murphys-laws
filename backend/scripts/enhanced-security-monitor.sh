#!/bin/bash
# Enhanced security monitoring with email alerting
# Run as root by backend/config/cron.d/enhanced-security-monitor. The deploy installs neither (see
# shared/docs/DEPLOY-MONITORING.md, "Security Monitors"). Needs alert-email.sh beside it.

LOG_FILE="/var/log/security-monitor.log"
FAIL2BAN_LOG="/var/log/fail2ban.log"
AUTH_LOG="/var/log/auth.log"
CERT_FILE="${CERT_FILE:-/etc/letsencrypt/live/murphys-laws.com/cert.pem}"
APP_NAME="murphys-api"
LAST_LOGIN_FILE="/var/log/security-monitor.last-root-login"  # not /var/tmp, where any user could write it
HOSTNAME=$(hostname)

# cron's default PATH is just /usr/bin:/bin; add the usual places for mail and pm2 after it
export PATH="$PATH:/usr/local/bin:/usr/sbin"
# Load the shared alert helper from beside this script (following symlinks), else from the repo copy;
# if neither exists, stop rather than carry on and lose every alert silently.
_alert_self="$(readlink -f "${BASH_SOURCE[0]}" 2>/dev/null || echo "${BASH_SOURCE[0]}")"
_alert_helper="$(dirname "$_alert_self")/alert-email.sh"
[ -f "$_alert_helper" ] || _alert_helper="${REPO_ROOT:-/root/murphys-laws}/backend/scripts/alert-email.sh"
# shellcheck source=alert-email.sh
if [ ! -f "$_alert_helper" ] || ! source "$_alert_helper"; then
    echo "FATAL: cannot load alert-email.sh (looked beside $0 and under \${REPO_ROOT:-/root/murphys-laws}); alerts would be lost" >&2
    logger -t murphys-alerts -p user.err -- "FATAL: $(basename "$0") cannot load alert-email.sh" 2>/dev/null
    exit 1
fi
ALERT_EMAIL="$(resolve_alert_email)"

# Function to log and potentially send alert
log_alert() {
    local severity=$1
    local message=$2
    echo "[$(date '+%Y-%m-%d %H:%M:%S')] [$severity] $message" | tee -a $LOG_FILE
    
    # For CRITICAL events, send email
    if [ "$severity" = "CRITICAL" ]; then
        if ! echo "$message" | send_alert_mail "[$HOSTNAME] CRITICAL Security Alert"; then
            echo "[$(date '+%Y-%m-%d %H:%M:%S')] ALERT NOT SENT (see syslog, tag murphys-alerts): $message" | tee -a $LOG_FILE
            ALERT_UNDELIVERED=1
        fi
    fi
}

# A log that cannot be read must not pass for a log with nothing in it
require_log() {
    [ -r "$1" ] && return 0
    log_alert "CRITICAL" "Cannot read $1; its check did not run"
    return 1
}

# Check for fail2ban bans
check_fail2ban() {
    require_log "$FAIL2BAN_LOG" || return
    local recent_bans=$(grep -a "Ban " "$FAIL2BAN_LOG" | tail -20 | wc -l)
    if [ "$recent_bans" -gt 5 ]; then
        log_alert "WARNING" "$recent_bans IPs banned by fail2ban recently"
    fi
}

# Check for SSH authentication failures
check_ssh_failures() {
    require_log "$AUTH_LOG" || return
    local failures=$(grep -a "Failed password" "$AUTH_LOG" | tail -100 | wc -l)
    if [ "$failures" -gt 20 ]; then
        log_alert "WARNING" "$failures failed SSH login attempts detected"
    fi
}

# Check for successful root logins (should be none). Logins from the DigitalOcean ranges are only logged.
check_root_logins() {
    require_log "$AUTH_LOG" || return
    # Only sshd's own lines count: sudo logs every command, so a search for this text would match itself.
    # The rotated log is read too, so a login just before a rotation is not missed.
    local logins
    logins=$(cat "$AUTH_LOG.1" "$AUTH_LOG" 2>/dev/null | grep -aE "^[^ ]+ [^ ]+ sshd[^ ]*: Accepted [a-z/-]+ for root ")
    [ -n "$logins" ] || return 0

    # Report each login once: the newest timestamp already mailed is kept in LAST_LOGIN_FILE
    local last=""
    [ -f "$LAST_LOGIN_FILE" ] && last=$(cat "$LAST_LOGIN_FILE")
    local new=$(echo "$logins" | awk -v last="$last" '$1 > last')
    [ -n "$new" ] || return 0

    local exempt=$(echo "$new" | grep -E " from (162\.243|198\.211)\.")
    local alarming=$(echo "$new" | grep -vE " from (162\.243|198\.211)\.")
    if [ -n "$exempt" ]; then
        log_alert "WARNING" "Root login from a DigitalOcean range: $exempt"
    fi
    if [ -n "$alarming" ]; then
        log_alert "CRITICAL" "Unauthorized root login detected!
$(echo "$alarming" | tail -10)"
    fi
    # An alert that was not delivered is tried again on the next run
    if [ "${ALERT_UNDELIVERED:-0}" -eq 0 ]; then
        echo "$new" | awk '$1 > newest { newest = $1 } END { print newest }' > "$LAST_LOGIN_FILE"
    fi
}

# Check disk space
check_disk_space() {
    local disk_usage=$(df -P / | awk 'NR == 2 { sub(/%/, "", $5); print $5 }')
    if ! [[ "$disk_usage" =~ ^[0-9]+$ ]]; then
        log_alert "CRITICAL" "Cannot read disk usage"
    elif [ "$disk_usage" -gt 90 ]; then
        log_alert "CRITICAL" "Disk usage at ${disk_usage}%"
    elif [ "$disk_usage" -gt 80 ]; then
        log_alert "WARNING" "Disk usage at ${disk_usage}%"
    fi
}

# Check if services are running
check_services() {
    local service
    for service in nginx fail2ban; do
        if ! systemctl is-active --quiet "$service"; then
            log_alert "CRITICAL" "Service $service is not running!"
        fi
    done
    # Ubuntu can start SSH from its socket, with the service idle until a connection arrives
    if ! systemctl is-active --quiet ssh && ! systemctl is-active --quiet ssh.socket; then
        log_alert "CRITICAL" "Service ssh is not running!"
    fi
}

# Check SSL certificate expiration
check_ssl_expiry() {
    # -checkend fails for a file it cannot parse too, so that case is told apart first
    if ! openssl x509 -noout -in "$CERT_FILE" > /dev/null 2>&1; then
        log_alert "CRITICAL" "Cannot read the SSL certificate $CERT_FILE; its expiry was not checked"
    elif ! openssl x509 -checkend $((7 * 86400)) -noout -in "$CERT_FILE" > /dev/null; then
        log_alert "CRITICAL" "SSL certificate expires within 7 days!"
    elif ! openssl x509 -checkend $((30 * 86400)) -noout -in "$CERT_FILE" > /dev/null; then
        log_alert "WARNING" "SSL certificate expires within 30 days"
    fi
}

# Check PM2 processes
check_pm2() {
    local list
    if ! list=$(pm2 list 2>/dev/null); then
        log_alert "CRITICAL" "Could not list the PM2 processes"
        return
    fi
    # A PM2 daemon that lost its processes prints an empty table and succeeds, so the app must be in it
    if ! echo "$list" | grep -qE " $APP_NAME .* online "; then
        log_alert "CRITICAL" "$APP_NAME is not online in PM2!"
    fi
    local down=$(echo "$list" | grep -cE "stopped|errored")
    if [ "$down" -gt 0 ]; then
        log_alert "CRITICAL" "$down PM2 process(es) stopped or errored!"
    fi
}

# Main execution
log_alert "INFO" "=== Security Monitor Run ==="
check_fail2ban
check_ssh_failures
check_root_logins
check_disk_space
check_services
check_ssl_expiry
check_pm2
log_alert "INFO" "=== Monitor Complete ==="
# 2 when an alert could not be delivered; the log and syslog say why (cron does not act on the status)
exit "$(delivery_exit_code 0)"
