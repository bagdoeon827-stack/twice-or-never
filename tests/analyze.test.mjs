import { suite, test } from './harness.mjs';
import { analyze, summarize } from '../src/analyze.js';
import { explainIncident } from '../src/explain.js';
import { compareAcrossSchedulers } from '../src/compare.js';
import { driftFor } from '../src/drift.js';
import { suggestFixes } from '../src/fixes.js';
import { toMarkdown, toIcs } from '../src/report.js';
import { encodeState, decodeState } from '../src/state.js';
import { EXAMPLE_CRONTAB } from '../src/example.js';
import { SCHEDULERS } from '../src/schedulers.js';

const PERIOD = { fromMs: Date.UTC(2026, 11, 21), toMs: Date.UTC(2027, 11, 21) };
const SITE = 'https://example.invalid/';

function run(schedulerId, overrides = {}) {
  return analyze({ text: EXAMPLE_CRONTAB, schedulerId, zoneId: 'America/New_York', clock: 'zone', period: PERIOD, userColumn: true, ...overrides });
}

const outcomes = (result) =>
  Object.fromEntries(result.jobs.map((job) => [job.job.schedule.expression, job.incidents.map((incident) => incident.outcome).join('+') || 'safe']));

suite('The example crontab, end to end', () => {
  test('cronie: the backup moves to 03:00, the 01:xx jobs run once, the rest is safe', (t) => {
    const result = run('cronie');
    t.same(
      outcomes(result),
      {
        '30 2 * * *': 'shifted',
        '15 1 * * *': 'once',
        '0 2 1 * *': 'safe',
        '30 1 * * 0': 'once',
        '*/15 * * * *': 'safe',
        '0 6 * * 1-5': 'safe',
        '@daily': 'safe',
        '0 14 * * 1-5': 'safe',
      },
      'outcome per job',
    );
    const backup = result.jobs[0];
    const text = explainIncident(backup.incidents[0], backup, result);
    t.equal(text.date, 'Sun 14 Mar 2027', 'date of the incident');
    t.equal(text.what, '02:30 does not exist in America/New_York: clocks jump from 02:00 to 03:00.', 'what the clock does');
    t.equal(text.result, 'On cronie it runs at 03:00, right after the jump.', 'what cronie does');
    t.equal(result.jobs.at(-1).zoneId, 'UTC', 'the CRON_TZ=UTC job is read in UTC');
  });

  test('Kubernetes: the backup does not run, the 01:xx jobs run twice', (t) => {
    const result = run('kubernetes');
    const got = outcomes(result);
    t.equal(got['30 2 * * *'], 'skipped', 'backup');
    t.equal(got['15 1 * * *'], 'doubled', 'logrotate');
    t.equal(got['30 1 * * 0'], 'doubled', 'weekly reindex');
    const text = explainIncident(result.jobs[1].incidents[0], result.jobs[1], result);
    t.equal(text.result, 'As a Kubernetes CronJob it runs twice: at 01:15 (UTC-04:00) and again at 01:15 (UTC-05:00), 1 hour later.', 'sentence');
    t.same(summarize(result), { jobs: 8, high: 3, medium: 0, low: 0, none: 5, unchecked: 0, incidents: 3, errors: 0 }, 'summary');
  });

  test('systemd: the 15 minute job has a 75 minute silence when clocks go back', (t) => {
    const result = run('systemd');
    const metrics = result.jobs.find((job) => job.job.schedule.expression === '*/15 * * * *');
    t.equal(metrics.incidents[0].outcome, 'cadence-hole', 'outcome');
    t.equal(metrics.incidents[0].silence.width, 75 * 60_000, 'silence in milliseconds');
  });

  test('GitHub Actions: UTC by default has no incidents; with timezone the repeated hour is "not documented"', (t) => {
    const text = '30 2 * * *\n15 1 * * *';
    const utc = analyze({ text, schedulerId: 'github', zoneId: 'America/New_York', clock: 'utc', period: PERIOD, userColumn: false });
    t.equal(summarize(utc).incidents, 0, 'UTC: no incidents');
    const zoned = analyze({ text, schedulerId: 'github', zoneId: 'America/New_York', clock: 'zone', period: PERIOD, userColumn: false });
    t.same(outcomes(zoned), { '30 2 * * *': 'shifted', '15 1 * * *': 'unknown' }, 'with timezone');
  });

  test('every scheduler gives a result for every job it can parse', (t) => {
    for (const scheduler of SCHEDULERS) {
      const result = run(scheduler.id);
      t.ok(result.jobs.length >= 7, `${scheduler.id}: ${result.jobs.length} jobs`);
      t.equal(result.events.length >= 2, true, `${scheduler.id}: two clock changes found`);
    }
  });

  test('the same line on other schedulers', (t) => {
    const result = run('cronie');
    const backup = result.jobs[0];
    const words = Object.fromEntries(compareAcrossSchedulers(backup.incidents[0], backup, result).map((entry) => [entry.schedulerId, entry.word]));
    t.same(
      words,
      {
        cronie: 'runs at 03:00',
        debian: 'runs at 03:00',
        freebsd: 'runs at 03:30',
        macos: 'does not run',
        kubernetes: 'does not run',
        systemd: 'does not run',
        github: 'runs at 03:00',
      },
      '30 2 * * * on 14 March 2027',
    );
  });
});

suite('Other zones', () => {
  const one = (text, zoneId, schedulerId = 'kubernetes') => analyze({ text, schedulerId, zoneId, clock: 'zone', period: PERIOD, userColumn: false });

  test('a zone without clock changes has no incidents', (t) => {
    const result = one('30 2 * * *\n30 1 * * *', 'Asia/Seoul');
    t.equal(result.events.length, 0, 'no clock changes');
    t.equal(summarize(result).incidents, 0, 'no incidents');
  });

  test('Lord Howe Island: the half hour that does not exist', (t) => {
    const result = one('15 2 * * *', 'Australia/Lord_Howe');
    const [incident] = result.jobs[0].incidents;
    t.equal(incident.outcome, 'skipped', 'outcome');
    t.equal(explainIncident(incident, result.jobs[0], result).what, '02:15 does not exist in Australia/Lord_Howe: clocks jump from 02:00 to 02:30.', 'sentence');
  });

  test('southern hemisphere: Sydney loses 02:30 in October and repeats it in April', (t) => {
    const result = one('30 2 * * *', 'Australia/Sydney');
    const dates = result.jobs[0].incidents.map((incident) => [explainIncident(incident, result.jobs[0], result).date, incident.outcome]);
    t.same(dates, [['Sun 4 Apr 2027', 'doubled'], ['Sun 3 Oct 2027', 'skipped']], 'dates and outcomes');
  });

  test('Cairo: midnight does not exist on the night clocks go forward, so @daily is hit', (t) => {
    const result = one('@daily', 'Africa/Cairo');
    const [incident] = result.jobs[0].incidents;
    t.equal(incident.kind, 'gap', 'kind');
    t.equal(explainIncident(incident, result.jobs[0], result).what, '00:00 does not exist in Africa/Cairo: clocks jump from 00:00 to 01:00.', 'sentence');
  });
});

suite('Drift view', () => {
  test('a UTC job seen from New York: 09:00 in winter, 10:00 in summer', (t) => {
    const result = run('cronie');
    const drift = driftFor(result.jobs.at(-1), result);
    t.same(drift.segments.map((segment) => segment.localTimes), [['09:00'], ['10:00'], ['09:00']], 'local times');
    t.same(drift.segments.slice(1).map((segment) => new Date(segment.fromMs).toISOString()), ['2027-03-14T07:00:00.000Z', '2027-11-07T06:00:00.000Z'], 'it flips at the two clock changes');
    t.equal(driftFor(result.jobs[0], result), null, 'a job on the local clock has no drift');
  });

  test('a scheduler that runs in UTC: every job drifts, none has an incident', (t) => {
    const result = run('github', { clock: 'utc', text: '0 14 * * 1-5\n*/15 * * * *' });
    t.equal(summarize(result).incidents, 0, 'no incidents');
    t.equal(driftFor(result.jobs[0], result).segments.length, 3, 'the weekday job drifts');
    t.equal(driftFor(result.jobs[1], result), null, 'a job that runs all day has no time of day to drift');
  });
});

suite('Fixes', () => {
  test('every proposed fix was re-checked with no incidents', (t) => {
    for (const scheduler of SCHEDULERS) {
      const result = run(scheduler.id);
      for (const job of result.jobs) {
        for (const fix of suggestFixes(job, result)) {
          t.equal(fix.check.clean, true, `${scheduler.id}: ${job.job.schedule.expression}: ${fix.title}`);
          t.ok(fix.tradeoff.length > 20, `${scheduler.id}: ${fix.title} states its trade-off`);
        }
      }
    }
  });

  test('the rewritten lines for the backup job', (t) => {
    const cronie = run('cronie');
    const fixes = Object.fromEntries(suggestFixes(cronie.jobs[0], cronie).map((fix) => [fix.id, fix.lines]));
    t.same(fixes.later, ['30 3 * * * postgres /usr/local/bin/pg-backup --full'], 'cronie: one hour later');
    t.same(fixes.earlier, ['30 0 * * * postgres /usr/local/bin/pg-backup --full'], 'cronie: two hours earlier, clear of 01:00 to 03:00');
    t.same(fixes.utc, ['CRON_TZ=UTC', '30 7 * * * postgres /usr/local/bin/pg-backup --full'], 'cronie: pinned to UTC');
    const k8s = run('kubernetes');
    const k8sFixes = Object.fromEntries(suggestFixes(k8s.jobs[0], k8s).map((fix) => [fix.id, fix.lines]));
    t.same(k8sFixes.utc, ['timeZone: "Etc/UTC"', 'schedule: "30 7 * * *"'], 'Kubernetes: pinned to UTC');
  });

  test('a fix that would only move the problem is not offered', (t) => {
    // Pinned to UTC, 01:30 New York becomes 06:30 UTC: inside the hour in which
    // cronie holds back fixed-time CRON_TZ jobs on the night clocks go back.
    const result = analyze({ text: '30 1,2 * * * /bin/job', schedulerId: 'cronie', zoneId: 'America/New_York', clock: 'zone', period: PERIOD, userColumn: false });
    const ids = suggestFixes(result.jobs[0], result).map((fix) => fix.id);
    t.equal(ids.includes('utc'), false, 'no UTC pin');
    t.equal(ids.includes('later'), true, 'moving it later is still offered');
  });

  test('cronie: an hourly job with the hours spelled out gets the "write * instead" fix', (t) => {
    const result = analyze({ text: '0 0-23 * * * /bin/job', schedulerId: 'cronie', zoneId: 'America/New_York', clock: 'zone', period: PERIOD, userColumn: false });
    t.same(result.jobs[0].incidents.map((incident) => incident.outcome), ['burst', 'cadence-hole'], 'both clock changes affect it');
    const [fix] = suggestFixes(result.jobs[0], result);
    t.same(fix.lines, ['0 * * * * /bin/job'], 'rewritten line');
  });
});

suite('Exports and links', () => {
  test('the Markdown report lists every incident and fix', (t) => {
    const markdown = toMarkdown(run('kubernetes'), SITE);
    t.ok(markdown.startsWith('# Clock change report: Kubernetes CronJob, America/New_York'), 'title');
    t.ok(markdown.includes('Sun 14 Mar 2027: 02:30 does not exist in America/New_York'), 'spring incident');
    t.ok(markdown.includes('it runs twice: at 01:15 (UTC-04:00)'), 'autumn incident');
    t.ok(markdown.includes('Pin it to UTC: `timeZone: "Etc/UTC"` then `schedule: "30 7 * * *"`'), 'fix');
    t.ok(!markdown.includes('\u2014'), 'no em dash');
  });

  test('the calendar file is valid iCalendar', (t) => {
    const ics = toIcs(run('kubernetes'), Date.UTC(2026, 11, 21, 9, 0), SITE);
    const lines = ics.split('\r\n');
    t.equal(lines[0], 'BEGIN:VCALENDAR', 'starts a calendar');
    t.equal(lines.at(-2), 'END:VCALENDAR', 'ends it');
    t.equal(lines.filter((line) => line === 'BEGIN:VEVENT').length, 3, 'one event per incident');
    t.equal(lines.filter((line) => line === 'END:VEVENT').length, 3, 'events are closed');
    t.ok(lines.includes('DTSTART:20270314T070000Z'), 'the spring event starts at the jump');
    t.ok(lines.includes('DTSTART:20271107T050000Z'), 'the autumn event starts with the first pass');
    t.ok(lines.every((line) => new TextEncoder().encode(line).length <= 75), 'no line longer than 75 octets');
    t.ok(!ics.replaceAll('\r\n', '').includes('\n'), 'only CRLF line ends');
  });

  test('the link round-trips the whole input', (t) => {
    const state = { schedulerId: 'kubernetes', zoneId: 'Europe/Berlin', clock: 'utc', period: '2028', userColumn: true, text: '# déjà vu\n30 2 * * * /bin/job "x y" & echo 100%\n' };
    t.same(decodeState(`#${encodeState(state)}`), state, 'decode(encode(state))');
    t.same(decodeState('#s=cronie&t=%%%'), { schedulerId: 'cronie' }, 'a damaged text is dropped, the rest is kept');
  });
});
