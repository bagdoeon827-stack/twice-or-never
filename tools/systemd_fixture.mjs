// Generates tests/fixtures/systemd.json by asking the installed
// `systemd-analyze calendar` when OnCalendar= values elapse around real time
// zone transitions. The windows and cron expressions are taken from
// tests/fixtures/robfig.json so both fixtures cover the same nights.
//
// Usage: node tools/systemd_fixture.mjs > tests/fixtures/systemd.json

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { parseSchedule } from '../src/cron-parse.js';
import { DIALECTS } from '../src/dialects.js';
import { toOnCalendar } from '../src/engine-systemd.js';

const robfig = JSON.parse(readFileSync(new URL('../tests/fixtures/robfig.json', import.meta.url), 'utf8'));
const version = execFileSync('systemd-analyze', ['--version'], { encoding: 'utf8' }).split('\n')[0];
const ITERATIONS = 170;

// Returns the elapse times (unix seconds), or null when systemd-analyze fails.
function elapses(zone, baseUnix, calendar) {
  const base = new Date(baseUnix * 1000).toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
  let out;
  try {
    out = execFileSync('systemd-analyze', ['calendar', `--base-time=${base}`, `--iterations=${ITERATIONS}`, calendar], {
      encoding: 'utf8',
      env: { ...process.env, TZ: zone, LC_ALL: 'C' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (error) {
    failures.push({ zone, base, calendar, message: String(error.stderr).trim().split('\n')[0] });
    return null;
  }
  const times = [];
  for (const line of out.split('\n')) {
    const utc = line.match(/\(in UTC\): \w+ (\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d) UTC/);
    const local = zone === 'UTC' && line.match(/(?:Next elapse|Iteration #\d+): \w+ (\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d) UTC/);
    const m = utc || local;
    if (m) times.push(Date.UTC(m[1], m[2] - 1, m[3], m[4], m[5], m[6]) / 1000);
  }
  return times;
}

const failures = [];
// Lines that only matter to systemd: several matching hours around a gap, and
// matches on both sides of midnight for zones whose gap ends at 00:00.
const EXTRA_EXPRESSIONS = ['15,45 0,23 * * *', '10 0-3 * * *', '0 3,4 * * *'];

const cases = [];
for (const window of robfig.next) {
  const exprs = [...window.exprs.filter((expr) => !expr.includes('?')), ...EXTRA_EXPRESSIONS];
  const calendars = [];
  const chains = [];
  for (const expr of exprs) {
    const { schedule } = parseSchedule(expr, DIALECTS.debian);
    const values = toOnCalendar(schedule);
    const merged = new Set();
    let failed = false;
    // A second precedes the window so that an elapse exactly at its start is included.
    for (const value of values) {
      const times = elapses(window.zone, window.from - 1, value);
      if (times === null) failed = true;
      else for (const t of times) merged.add(t);
    }
    calendars.push(values);
    chains.push(
      failed
        ? null
        : [...merged]
            .filter((t) => t >= window.from && t < window.to)
            .sort((a, b) => a - b)
            .slice(0, 130)
            .map((t) => (t - window.from) / 60),
    );
  }
  cases.push({ zone: window.zone, from: window.from, to: window.to, exprs, calendars, chains });
}

process.stdout.write(
  JSON.stringify({ generator: 'tools/systemd_fixture.mjs', systemd: version, tzdata: robfig.tzdata, failures, cases }) + '\n',
);
