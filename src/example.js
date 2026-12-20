// The crontab shown on first load. Written for this project: a small
// platform host with the kinds of jobs that sit in the small hours.

export const EXAMPLE_CRONTAB = `# /etc/cron.d/platform
MAILTO=ops@example.com

# nightly database backup
30 2 * * *    postgres  /usr/local/bin/pg-backup --full
# rotate and ship logs
15 1 * * *    root      /usr/sbin/logrotate /etc/logrotate.conf
# close the month for billing
0 2 1 * *     billing   /opt/billing/bin/close-month
# rebuild the search index, Sunday night
30 1 * * 0    search    /opt/search/bin/reindex --all
# queue depth to the metrics endpoint
*/15 * * * *  root      /usr/local/bin/push-metrics
# warm the cache before the working day
0 6 * * 1-5   www-data  /srv/app/bin/warm-cache
@daily        root      /usr/local/bin/renew-certs

# stand-up reminder, pinned to UTC
CRON_TZ=UTC
0 14 * * 1-5  reports   /opt/reports/bin/standup-reminder
`;

export const EXAMPLE_ZONE = 'America/New_York';
