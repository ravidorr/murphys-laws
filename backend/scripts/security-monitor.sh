#!/bin/bash
# Security monitoring script for critical events: logs to /var/log/security-monitor.log, sends nothing.
# Run as root by backend/config/cron.d/security-monitor. The deploy installs neither (see
# shared/docs/DEPLOY-MONITORING.md, "Security Monitors").

LOG_FILE="/var/log/security-monitor.log"
FAIL2BAN_LOG="/var/log/fail2ban.log"
AUTH_LOG="/var/log/auth.log"

# Function to log with timestamp
log_event() {
    echo "[$(date '+%Y-%m-%d %H:%M:%S')] $1" | tee -a $LOG_FILE
}

# A log that cannot be read must not pass for a log with nothing in it
require_log() {
    [ -r "$1" ] && return 0
    log_event "WARNING: cannot read $1; its check did not run"
    return 1
}

# Check for fail2ban bans
check_fail2ban() {
    require_log "$FAIL2BAN_LOG" || return
    local bans
    bans=$(grep -ac "Ban " "$FAIL2BAN_LOG")
    if [ "$bans" -gt 0 ]; then
        log_event "WARNING: $bans IP(s) banned by fail2ban in recent logs"
        tail -20 "$FAIL2BAN_LOG" | grep -a "Ban " | tee -a "$LOG_FILE"
    fi
}

# Check for SSH authentication failures
check_ssh_failures() {
    require_log "$AUTH_LOG" || return
    local failures=$(grep -a "Failed password" "$AUTH_LOG" | tail -100 | wc -l)
    if [ "$failures" -gt 10 ]; then
        log_event "WARNING: $failures failed SSH login attempts detected"
    fi
}

# Check for successful root logins, by password or key (should be none)
check_root_logins() {
    require_log "$AUTH_LOG" || return
    # Only sshd's own lines count: sudo logs every command, so a search for this text would match itself
    local root_logins
    root_logins=$(grep -aE "^[^ ]+ [^ ]+ sshd[^ ]*: Accepted [a-z/-]+ for root " "$AUTH_LOG" | tail -10)
    if [ -n "$root_logins" ]; then
        log_event "CRITICAL: Root login detected!"
        echo "$root_logins" | tee -a "$LOG_FILE"
    fi
}

# Check disk space
check_disk_space() {
    local disk_usage=$(df -P / | awk 'NR == 2 { sub(/%/, "", $5); print $5 }')
    if ! [[ "$disk_usage" =~ ^[0-9]+$ ]]; then
        log_event "WARNING: cannot read disk usage"
    elif [ "$disk_usage" -gt 80 ]; then
        log_event "WARNING: Disk usage is at ${disk_usage}%"
    fi
}

# Main execution
log_event "=== Security Monitor Run ==="
check_fail2ban
check_ssh_failures
check_root_logins
check_disk_space
log_event "=== Monitor Complete ==="
