// One test per scheduler rule, each encoding the example its source gives,
// plus the two fixture comparisons against the real implementations.
// src/evidence.js refers to these tests by "suite: test name".

import { suite, test, fixture, requireTzdata } from './harness.mjs';
import { parseSchedule } from '../src/cron-parse.js';
import { DIALECTS } from '../src/dialects.js';
import { loadZone, fixedZone, offsetAt, wallAt } from '../src/zones.js';
import { formatClock, formatOffset } from '../src/walltime.js';
import { simulateIsc } from '../src/engine-isc.js';
import { simulateBsd } from '../src/engine-bsd.js';
import { simulateRobfig, robfigNext } from '../src/engine-robfig.js';
import { simulateSystemd, toOnCalendar } from '../src/engine-systemd.js';
import { simulateGithub } from '../src/engine-github.js';

const HOUR = 3_600_000;
const YEAR_2027 = [Date.UTC(2026, 11, 1), Date.UTC(2028, 1, 1)];
const NEW_YORK = loadZone('America/New_York', ...YEAR_2027);
const UTC = fixedZone('UTC');
// 2027 in America/New_York: 02:00 EST becomes 03:00 EDT on 14 March,
// 02:00 EDT becomes 01:00 EST on 7 November.
const SPRING = Date.UTC(2027, 2, 14, 7, 0);
const AUTUMN = Date.UTC(2027, 10, 7, 6, 0);

const schedule = (expr, dialect) => parseSchedule(expr, dialect).schedule;

// Runs of one job in the six hours around `around`, written as "03:00 UTC-04:00".
function runsOf(simulate, env, expr, dialect, around, { zone = null, readIn = env.hostZone } = {}) {
  const job = { id: 'job', schedule: schedule(expr, dialect), zone };
  const runs = simulate([job], env, around - 3 * HOUR, around + 4 * HOUR).get('job');
  return runs.map((run) => `${formatClock(wallAt(readIn, run.at))} ${formatOffset(offsetAt(readIn, run.at))}`);
}

suite('cronie', () => {
  const env = { hostZone: NEW_YORK, flavour: 'cronie' };
  const cronie = (expr, around, options) => runsOf(simulateIsc, env, expr, DIALECTS.cronie, around, options);

  test('clock forward: a fixed-time job in the skipped hour runs right after the jump', (t) => {
    t.same(cronie('30 2 * * *', SPRING), ['03:00 UTC-04:00'], '30 2 * * *');
    t.same(cronie('@daily', SPRING), ['00:00 UTC-05:00'], '@daily runs at midnight as usual');
  });

  test('clock forward: a job with * in minute or hour is not replayed', (t) => {
    t.same(cronie('*/20 2 * * *', SPRING), [], '*/20 2 * * * has no run that night');
    t.same(cronie('30 * * * *', SPRING).slice(1, 4), ['00:30 UTC-05:00', '01:30 UTC-05:00', '03:30 UTC-04:00'], '30 * * * * keeps its hourly spacing');
  });

  test('clock forward: "0 */2 * * *" counts as a wildcard job although it runs every two hours', (t) => {
    t.same(cronie('0 */2 * * *', SPRING), ['00:00 UTC-05:00', '04:00 UTC-04:00', '06:00 UTC-04:00'], 'the 02:00 run is lost');
  });

  test('clock forward: a replayed run and a regular run in the same minute both start', (t) => {
    t.same(cronie('0 2,3 * * *', SPRING), ['03:00 UTC-04:00', '03:00 UTC-04:00'], '0 2,3 * * *');
  });

  test('clock back: a fixed-time job in the repeated hour is not run again', (t) => {
    t.same(cronie('30 1 * * *', AUTUMN), ['01:30 UTC-04:00'], '30 1 * * *');
    t.same(cronie('0 2 * * *', AUTUMN), ['02:00 UTC-05:00'], '0 2 * * * runs once, after the repeated hour');
  });

  test('clock back: a wildcard job runs in both passes', (t) => {
    t.same(cronie('*/30 1 * * *', AUTUMN), ['01:00 UTC-04:00', '01:30 UTC-04:00', '01:00 UTC-05:00', '01:30 UTC-05:00'], '*/30 1 * * *');
  });

  test('CRON_TZ: no special handling in the job zone, so skipped and doubled', (t) => {
    const utcHost = { hostZone: UTC, flavour: 'cronie' };
    const own = { zone: NEW_YORK, readIn: NEW_YORK };
    t.same(runsOf(simulateIsc, utcHost, '30 2 * * *', DIALECTS.cronie, SPRING, own), [], '02:30 New York never matches');
    t.same(runsOf(simulateIsc, utcHost, '30 1 * * *', DIALECTS.cronie, AUTUMN, own), ['01:30 UTC-04:00', '01:30 UTC-05:00'], '01:30 New York matches twice');
  });

  test('CRON_TZ: a fixed-time job is not started while the host clock is in its repeated hour', (t) => {
    const own = { zone: UTC, readIn: UTC };
    t.same(cronie('30 6 * * *', AUTUMN, own), [], '06:30 UTC falls in the second 01:00 to 02:00 in New York');
    t.same(cronie('30 5 * * *', AUTUMN, own), ['05:30 UTC'], '05:30 UTC is before the change');
    t.same(cronie('*/30 6 * * *', AUTUMN, own), ['06:00 UTC', '06:30 UTC'], 'a wildcard job still runs');
  });

  test('a jump of more than three hours is treated as a clock correction: nothing is replayed', (t) => {
    const at = Date.UTC(2027, 5, 1, 2, 0);
    const jump = { id: 'Test/FourHours', baseOffset: 0, transitions: [{ at, before: 0, after: 4 * 3600 }] };
    const runs = runsOf(simulateIsc, { hostZone: jump, flavour: 'cronie' }, '30 3 * * *', DIALECTS.cronie, at);
    t.same(runs, [], '03:30 was skipped by the four-hour jump and is not run');
  });

  test('a 30 minute change is handled the same way (Lord Howe Island)', (t) => {
    const lordHowe = loadZone('Australia/Lord_Howe', ...YEAR_2027);
    const forward = lordHowe.transitions.find((change) => change.after > change.before).at;
    const runs = runsOf(simulateIsc, { hostZone: lordHowe, flavour: 'cronie' }, '15 2 * * *', DIALECTS.cronie, forward);
    t.same(runs, ['02:30 UTC+11:00'], '02:15 does not exist, the job runs at 02:30');
  });
});

suite('Debian cron', () => {
  const env = { hostZone: NEW_YORK, flavour: 'debian' };
  const debian = (expr, around) => runsOf(simulateIsc, env, expr, DIALECTS.debian, around);

  test('clock forward: skipped jobs run soon after the change', (t) => {
    t.same(debian('30 2 * * *', SPRING), ['03:00 UTC-04:00'], '30 2 * * *');
  });

  test('clock back: jobs in the repeated time are not re-run', (t) => {
    t.same(debian('30 1 * * *', AUTUMN), ['01:30 UTC-04:00'], '30 1 * * *');
  });

  test('"@hourly" and jobs with * in hour or minute follow the new time at once', (t) => {
    t.same(debian('@hourly', SPRING).slice(1, 3), ['01:00 UTC-05:00', '03:00 UTC-04:00'], '@hourly across the jump');
    t.same(debian('*/30 1 * * *', AUTUMN), ['01:00 UTC-04:00', '01:30 UTC-04:00', '01:00 UTC-05:00', '01:30 UTC-05:00'], '*/30 1 * * *');
  });
});

suite('FreeBSD cron with -s', () => {
  const env = { hostZone: NEW_YORK, dstHandling: true };
  const freebsd = (expr, around) => runsOf(simulateBsd, env, expr, DIALECTS.bsd, around);

  test('interval disappears: the job runs at the same absolute time as in the old zone', (t) => {
    t.same(freebsd('30 2 * * *', SPRING), ['03:30 UTC-04:00'], '30 2 * * * runs at 03:30');
  });

  test('interval disappears: a job that ran within the last hour works as always', (t) => {
    t.same(freebsd('15 * * * *', SPRING).slice(2, 4), ['01:15 UTC-05:00', '03:15 UTC-04:00'], '15 * * * *');
  });

  test('interval disappears: a less frequent job is executed exactly once', (t) => {
    t.same(freebsd('*/10 2 * * *', SPRING), ['03:00 UTC-04:00'], '*/10 2 * * * runs once instead of six times');
  });

  test('interval is duplicated: not executed twice, hourly jobs run in the added hour', (t) => {
    t.same(freebsd('30 1 * * *', AUTUMN), ['01:30 UTC-04:00'], '30 1 * * *');
    t.same(freebsd('15 * * * *', AUTUMN).slice(2, 5), ['01:15 UTC-04:00', '01:15 UTC-05:00', '02:15 UTC-05:00'], '15 * * * *');
  });
});

suite('macOS cron, and FreeBSD cron with -o', () => {
  const env = { hostZone: NEW_YORK, dstHandling: false };
  const macos = (expr, around) => runsOf(simulateBsd, env, expr, DIALECTS.macos, around);

  test('no special handling', (t) => {
    t.same(macos('30 2 * * *', SPRING), [], '30 2 * * * on 14 March');
    t.same(macos('30 1 * * *', AUTUMN), ['01:30 UTC-04:00', '01:30 UTC-05:00'], '30 1 * * * on 7 November');
  });
});

suite('Kubernetes CronJob', () => {
  const k8s = (expr, around) => runsOf(simulateRobfig, { hostZone: NEW_YORK }, expr, DIALECTS.robfig, around);
  const parseIso = (iso) => Date.parse(iso) / 1000;

  test("the library's own examples: a 2 a.m. job is skipped, a 1 a.m. job runs twice", (t) => {
    const zone = loadZone('America/New_York', Date.UTC(2012, 0, 1), Date.UTC(2013, 0, 1));
    const cases = [
      ['2012-03-11T00:00:00-05:00', '0 2 * * *', '2012-03-12T02:00:00-04:00'],
      ['2012-03-11T01:00:00-05:00', '0 * * * *', '2012-03-11T03:00:00-04:00'],
      ['2012-11-04T00:00:00-04:00', '0 1 * * *', '2012-11-04T01:00:00-04:00'],
      ['2012-11-04T01:00:00-04:00', '0 1 * * *', '2012-11-04T01:00:00-05:00'],
      ['2012-11-04T01:00:00-05:00', '0 1 * * *', '2012-11-05T01:00:00-05:00'],
      ['2012-11-04T00:00:00-04:00', '0 2 * * *', '2012-11-04T02:00:00-05:00'],
    ];
    for (const [from, expr, expected] of cases) {
      t.equal(robfigNext(schedule(expr, DIALECTS.robfig), zone, parseIso(from)), parseIso(expected), `${expr} after ${from}`);
    }
  });

  test("the library's example for a midnight that does not exist (Sao Paulo 2018)", (t) => {
    const zone = loadZone('America/Sao_Paulo', Date.UTC(2018, 0, 1), Date.UTC(2019, 0, 1));
    t.equal(robfigNext(schedule('0 9 10 * ?', DIALECTS.robfig), zone, parseIso('2018-10-17T05:00:00-04:00')), parseIso('2018-11-10T06:00:00-05:00'), '0 9 10 * ?');
    t.equal(robfigNext(schedule('0 9 22 * ?', DIALECTS.robfig), zone, parseIso('2018-02-14T05:00:00-05:00')), parseIso('2018-02-22T07:00:00-05:00'), '0 9 22 * ?');
  });

  test('clock forward: a time in the skipped hour is not activated', (t) => {
    t.same(k8s('30 2 * * *', SPRING), [], '30 2 * * * on 14 March 2027');
  });

  test('clock back: a time in the repeated hour is activated twice', (t) => {
    t.same(k8s('30 1 * * *', AUTUMN), ['01:30 UTC-04:00', '01:30 UTC-05:00'], '30 1 * * * on 7 November 2027');
  });

  test('activation chains around real transitions, against the Go library', (t) => {
    const { next, tzdata } = fixture('robfig.json');
    requireTzdata(tzdata);
    for (const window of next) {
      const zone = window.zone === 'UTC' ? UTC : loadZone(window.zone, (window.from - 400 * 86_400) * 1000, (window.to + 6 * 366 * 86_400) * 1000);
      window.exprs.forEach((expr, index) => {
        const parsed = schedule(expr, DIALECTS.robfig);
        const got = [];
        let cursor = robfigNext(parsed, zone, window.from - 1);
        while (cursor !== null && cursor < window.to && got.length < 130) {
          got.push((cursor - window.from) / 60);
          cursor = robfigNext(parsed, zone, cursor);
        }
        t.same(got, window.chains[index], `${window.zone} ${new Date(window.from * 1000).toISOString()} ${expr}`);
      });
    }
  });
});

suite('systemd timers', () => {
  const systemd = (expr, around) => runsOf(simulateSystemd, { hostZone: NEW_YORK }, expr, DIALECTS.debian, around);
  // Two fixture cases in which systemd-analyze 255.4 itself repeats one elapse
  // time forever (Lord Howe Island, the night of the 30 minute jump). They are
  // listed, not hidden: the model is expected to differ there and only there.
  const KNOWN_ANOMALIES = new Set(['Australia/Lord_Howe|1790994600|*/20 1-3 * * *', 'Australia/Lord_Howe|1822444200|*/20 1-3 * * *']);

  test('a wall time that does not exist is passed over', (t) => {
    t.same(systemd('30 2 * * *', SPRING), [], '*-*-* 02:30:00 on 14 March 2027');
    t.same(systemd('30 2,3 * * *', SPRING), ['03:30 UTC-04:00'], '*-*-* 02,03:30:00 still fires at 03:30');
  });

  test('a wall time that occurs twice fires once, at its first occurrence', (t) => {
    t.same(systemd('30 1 * * *', AUTUMN), ['01:30 UTC-04:00'], '*-*-* 01:30:00 on 7 November 2027');
  });

  test('an hourly timer therefore has a two hour silence when clocks go back', (t) => {
    t.same(systemd('0 * * * *', AUTUMN).slice(1, 4), ['00:00 UTC-04:00', '01:00 UTC-04:00', '02:00 UTC-05:00'], 'hourly');
  });

  test('cron lines are written as OnCalendar= values', (t) => {
    const onCalendar = (expr) => toOnCalendar(schedule(expr, DIALECTS.debian));
    t.same(onCalendar('30 2 * * *'), ['*-*-* 02:30:00'], 'daily');
    t.same(onCalendar('*/15 * * * *'), ['*-*-* *:00/15:00'], 'every 15 minutes');
    t.same(onCalendar('0 6 * * 1-5'), ['Mon,Tue,Wed,Thu,Fri *-*-* 06:00:00'], 'weekdays');
    t.same(onCalendar('0 0 1,15 * 1'), ['*-*-01,15 00:00:00', 'Mon *-*-* 00:00:00'], 'day of month OR day of week needs two values');
    t.same(onCalendar('0 0 */2 * 1'), ['Mon *-*-01/2 00:00:00'], 'a stepped star in the Vixie dialect means AND');
  });

  test('elapse chains around real transitions, against systemd-analyze calendar', (t) => {
    const { cases, tzdata } = fixture('systemd.json');
    requireTzdata(tzdata);
    let failedInSystemd = 0;
    let anomalies = 0;
    for (const window of cases) {
      const zone = window.zone === 'UTC' ? UTC : loadZone(window.zone, (window.from - 3 * 86_400) * 1000, (window.to + 3 * 86_400) * 1000);
      window.exprs.forEach((expr, index) => {
        const expected = window.chains[index];
        if (expected === null) {
          failedInSystemd += 1;
          return;
        }
        const job = { id: 'job', schedule: schedule(expr, DIALECTS.debian), zone };
        const runs = simulateSystemd([job], {}, window.from * 1000, window.to * 1000).get('job');
        const got = runs.slice(0, 130).map((run) => (run.at / 1000 - window.from) / 60);
        const label = `${window.zone}|${window.from}|${expr}`;
        if (KNOWN_ANOMALIES.has(label)) {
          anomalies += 1;
          t.ok(JSON.stringify(got) !== JSON.stringify(expected), `${label}: listed as an anomaly but now matches, remove it from the list`);
        } else {
          t.same(got, expected, label);
        }
      });
    }
    t.equal(anomalies, KNOWN_ANOMALIES.size, 'every listed anomaly is present in the fixture');
    t.equal(failedInSystemd, 33, 'cases in which systemd-analyze reported "Infinite loop in calendar calculation"');
  });
});

suite('GitHub Actions schedule', () => {
  test('without timezone the expression is read in UTC, which never changes', (t) => {
    const runs = runsOf(simulateGithub, { hostZone: UTC }, '30 7 * * *', DIALECTS.github, SPRING);
    t.same(runs, ['07:30 UTC'], '30 7 * * * around the New York change');
  });

  test('with timezone: a 2:30 schedule advances to 3:00', (t) => {
    const runs = runsOf(simulateGithub, { hostZone: NEW_YORK }, '30 2 * * *', DIALECTS.github, SPRING);
    t.same(runs, ['03:00 UTC-04:00'], '30 2 * * * on 14 March 2027');
  });

  test('with timezone: the repeated hour is not documented, so the second run is marked', (t) => {
    const job = { id: 'job', schedule: schedule('30 1 * * *', DIALECTS.github), zone: null };
    const runs = simulateGithub([job], { hostZone: NEW_YORK }, AUTUMN - 3 * HOUR, AUTUMN + 3 * HOUR).get('job');
    t.same(runs.map((run) => Boolean(run.undocumented)), [false, true], 'first pass certain, second pass undocumented');
  });
});
