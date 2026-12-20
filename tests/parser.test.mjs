import { suite, test, fixture } from './harness.mjs';
import { parseSchedule, CronSyntaxError } from '../src/cron-parse.js';
import { parseCrontab, looksLikeSystemCrontab } from '../src/crontab.js';
import { DIALECTS } from '../src/dialects.js';
import { nextWallMatch } from '../src/schedule.js';
import { schedulerById } from '../src/schedulers.js';

const values = (flags) => flags.flatMap((on, value) => (on ? [value] : []));
const parse = (text, dialect = DIALECTS.cronie) => parseSchedule(text, dialect).schedule;

suite('Cron parser', () => {
  test('lists, ranges, steps and names', (t) => {
    const s = parse('*/15 0-6/2,22 1,15 jan,JUL-Sep mon-fri /bin/true');
    t.same(values(s.minute), [0, 15, 30, 45], 'minute */15');
    t.same(values(s.hour), [0, 2, 4, 6, 22], 'hour 0-6/2,22');
    t.same(values(s.dom), [1, 15], 'day of month');
    t.same(values(s.month), [1, 7, 8, 9], 'month names, any case');
    t.same(values(s.dow), [1, 2, 3, 4, 5], 'weekday names');
    t.equal(parseSchedule('5 4 * * * echo hi', DIALECTS.cronie).rest, 'echo hi', 'rest of the line is the command');
  });

  test('7 and 0 are both Sunday in the Vixie family', (t) => {
    for (const dialect of [DIALECTS.cronie, DIALECTS.debian, DIALECTS.bsd, DIALECTS.macos]) {
      t.same(values(parse('0 0 * * 7', dialect).dow), [0], `${dialect.id}: 7`);
      t.same(values(parse('0 0 * * 5-7', dialect).dow), [0, 5, 6], `${dialect.id}: 5-7`);
    }
  });

  test('day of month OR day of week, unless one of them is a star', (t) => {
    const both = parse('0 0 13 * 5');
    t.equal(both.domStar || both.dowStar, false, 'both restricted: either may match');
    t.equal(parse('0 0 13 * *').dowStar, true, 'star in day of week');
    t.equal(parse('0 0 * * 5').domStar, true, 'star in day of month');
    const from = Date.UTC(2027, 7, 1);
    const next = nextWallMatch(both, from, from + 40 * 86_400_000);
    t.equal(new Date(next).toISOString(), '2027-08-06T00:00:00.000Z', 'first Friday comes before the 13th');
  });

  test('macros expand per dialect', (t) => {
    t.equal(parse('@daily /bin/true').expression, '@daily', 'expression keeps the macro');
    t.same(values(parse('@weekly x').dow), [0], '@weekly is Sunday');
    t.same(values(parse('@monthly x').dom), [1], '@monthly is the 1st');
    t.equal(parse('@hourly x').hourStar, true, '@hourly counts as a wildcard hour');
    t.equal(parse('@daily x').hourStar, false, '@daily is a fixed time');
    t.equal(parse('@reboot x').kind, 'reboot', '@reboot is not a calendar schedule');
    t.equal(parse('@every 90m', DIALECTS.robfig).kind, 'interval', 'robfig @every');
    t.equal(parse('@every_minute x', DIALECTS.bsd).kind, 'calendar', 'FreeBSD @every_minute');
    t.equal(parse('@600 x', DIALECTS.bsd).seconds, 600, 'FreeBSD @<seconds>');
    t.throws(() => parse('@daily x', DIALECTS.github), /does not support "@daily"/, 'GitHub has no macros');
    t.throws(() => parse('@fortnightly x'), /Unknown shortcut "@fortnightly"/, 'unknown macro');
  });
});

suite('Dialect differences', () => {
  test('7 for Sunday is rejected where the parser stops at 6', (t) => {
    t.throws(() => parse('0 3 * * 7', DIALECTS.robfig), /7 is not accepted by this scheduler \(0 to 6\)/, 'robfig');
    t.throws(() => parse('0 3 * * 7', DIALECTS.github), /Use 0 for Sunday/, 'GitHub');
  });

  test('a step on a single number', (t) => {
    t.throws(() => parse('5/10 * * * *', DIALECTS.cronie), /step without a range.*Write 5-59\/10/, 'cronie rejects it');
    t.throws(() => parse('5/10 * * * *', DIALECTS.debian), /step without a range/, 'Debian rejects it');
    t.same(values(parse('5/10 * * * *', DIALECTS.bsd).minute), [5, 15, 25, 35, 45, 55], 'FreeBSD runs to the maximum');
    t.same(values(parse('20/15 * * * *', DIALECTS.github).minute), [20, 35, 50], 'GitHub documents 20/15 as 20, 35, 50');
  });

  test('question mark, random range, range ending at 0', (t) => {
    t.equal(parse('0 0 ? * 1', DIALECTS.robfig).domStar, true, 'robfig: ? is a star');
    t.throws(() => parse('0 0 ? * 1', DIALECTS.cronie), /"\?" is not part of this scheduler's syntax/, 'cronie has no ?');
    t.equal(parse('0~30 2 * * *', DIALECTS.cronie).randomized, true, 'cronie random range');
    t.throws(() => parse('0~30 2 * * *', DIALECTS.debian), /cronie extension/, 'Debian has no ~');
    t.same(values(parse('0 0 * * 5-0', DIALECTS.cronie).dow), [0, 5, 6], 'cronie reads 5-0 as 5-7');
    t.throws(() => parse('0 0 * * 5-0', DIALECTS.debian), /runs backwards/, 'Debian does not');
  });

  test('when a stepped star still counts as "any day"', (t) => {
    t.equal(parse('0 0 */2 * 1', DIALECTS.cronie).domStar, true, 'Vixie family: field starts with *');
    t.equal(parse('0 0 */2 * 1', DIALECTS.robfig).domStar, false, 'robfig: a step above 1 clears the star');
    t.equal(parse('0 0 */1 * 1', DIALECTS.robfig).domStar, true, 'robfig: step 1 keeps it');
    t.equal(parse('0 0 */2 * 1', DIALECTS.github).domStar, false, 'POSIX: only a bare *');
  });
});

suite('Error messages', () => {
  test('name the field and point at the offending text', (t) => {
    const cases = [
      ['61 * * * *', /minute field: 61 is out of range \(0 to 59\)/, 0, 2],
      ['0 24 * * *', /hour field: 24 is out of range \(0 to 23\)/, 2, 4],
      ['0 0 0 * *', /day of month field: 0 is out of range \(1 to 31\)/, 4, 5],
      ['0 0 * 13 *', /month field: 13 is out of range \(1 to 12\)/, 6, 8],
      ['0 0 * * 8', /day of week field: 8 is out of range \(0 to 7\)/, 8, 9],
      ['0 0 * foo *', /month field: "foo" is not a number or a three-letter name \(jan to dec\)/, 6, 9],
      ['0 0 20-10 * *', /day of month field: the range 20-10 runs backwards/, 4, 9],
      ['*/0 * * * *', /minute field: a step of 0 never advances/, 2, 3],
      ['1,,2 * * * *', /minute field has an empty list item/, 2, 3],
      ['0 0 * *', /Only 4 of 5 time fields found\. Missing: day of week/, 0, 7],
    ];
    for (const [text, pattern, start, end] of cases) {
      const error = t.throws(() => parse(text), pattern, text);
      t.ok(error instanceof CronSyntaxError, `${text}: is a CronSyntaxError`);
      t.same([error?.start, error?.end], [start, end], `${text}: span`);
    }
  });
});

suite('Crontab file', () => {
  const cronie = schedulerById('cronie');
  const text = [
    '# comment',
    '',
    'MAILTO="ops@example.com"',
    '30 2 * * * root /usr/local/bin/backup',
    'CRON_TZ=Europe/Berlin',
    '0 9 * * 1-5 app /srv/report',
    '  0 25 * * * root /bin/false',
    '@reboot root /bin/start',
  ].join('\n');

  test('comments, blank lines, environment lines and the user column', (t) => {
    const { jobs, lines } = parseCrontab(text, cronie, { userColumn: true });
    t.same(lines.map((line) => line.type), ['comment', 'blank', 'env', 'job', 'env', 'job', 'error', 'job'], 'line types');
    t.equal(lines[2].value, 'ops@example.com', 'quotes are removed from values');
    t.equal(jobs[0].user, 'root', 'user column');
    t.equal(jobs[0].command, '/usr/local/bin/backup', 'command');
    t.equal(jobs[0].cronTz, null, 'no CRON_TZ yet');
    t.equal(jobs[1].cronTz, 'Europe/Berlin', 'CRON_TZ applies to the lines below it');
    t.same([lines[6].error.start, lines[6].error.end], [4, 6], 'error span counts the indentation');
    t.equal(looksLikeSystemCrontab(text), true, 'detects the user column');
    t.equal(looksLikeSystemCrontab('30 2 * * * /usr/local/bin/backup'), false, 'no user column');
  });

  test('CRON_TZ is only honoured where the scheduler honours it', (t) => {
    const debian = parseCrontab(text, schedulerById('debian'), { userColumn: true });
    t.equal(debian.jobs[1].cronTz, null, 'Debian cron ignores it');
    t.ok(/does not read CRON_TZ/.test(debian.lines[4].note), 'and the line says so');
    const k8s = parseCrontab('CRON_TZ=UTC\n0 2 * * *', schedulerById('kubernetes'));
    t.ok(/rejects CRON_TZ/.test(k8s.lines[0].note), 'Kubernetes rejects it');
    const inline = parseCrontab('TZ=UTC 0 2 * * *', schedulerById('kubernetes'));
    t.equal(inline.lines[0].type, 'error', 'a TZ= prefix inside the schedule is an error');
  });

  test('YAML schedule lines for Kubernetes and GitHub Actions', (t) => {
    const k8s = parseCrontab('spec:\n  schedule: "30 2 * * *"\n  timeZone: "America/New_York"', schedulerById('kubernetes'));
    t.same(k8s.lines.map((line) => line.type), ['ignored', 'job', 'ignored'], 'Kubernetes line types');
    t.equal(k8s.jobs[0].schedule.expression, '30 2 * * *', 'expression taken from schedule:');
    const gh = parseCrontab("    - cron: '15 4,5 * * *'", schedulerById('github'));
    t.equal(gh.jobs[0].schedule.expression, '15 4,5 * * *', 'expression taken from - cron:');
    t.equal(gh.jobs[0].schedule.fields[0].start, 13, 'field positions refer to the original line');
  });
});

suite('Cross-checks against independent implementations', () => {
  test('croniter: next fire times of random expressions', (t) => {
    const { cases } = fixture('croniter.json');
    // croniter accepts 7 for Sunday and "N/step", and treats a stepped star as restricted.
    const dialect = { ...DIALECTS.robfig, sundaySeven: true };
    for (const { expr, base, next } of cases) {
      const schedule = parse(expr, dialect);
      const got = [];
      let cursor = base * 1000;
      for (let i = 0; i < next.length; i += 1) {
        cursor = nextWallMatch(schedule, cursor, cursor + 60 * 366 * 86_400_000);
        got.push(cursor / 1000);
      }
      t.same(got, next, expr);
    }
  });

  test('the same expressions in the Vixie dialects, where the rules agree', (t) => {
    const { cases } = fixture('croniter.json');
    for (const { expr, base, next } of cases) {
      const fields = expr.split(' ');
      const steppedStarInDays = fields[2].startsWith('*/') || fields[4].startsWith('*/');
      const singleStep = fields.some((field) => field.split(',').some((item) => /^\w+\/\d+$/.test(item)));
      if (steppedStarInDays || singleStep) continue;
      const schedule = parse(expr, DIALECTS.cronie);
      let cursor = base * 1000;
      const got = next.map(() => {
        cursor = nextWallMatch(schedule, cursor, cursor + 60 * 366 * 86_400_000);
        return cursor / 1000;
      });
      t.same(got, next, expr);
    }
  });

  test('robfig/cron v3.0.1: accepted or rejected, and the exact value sets', (t) => {
    const { parse: cases } = fixture('robfig.json');
    for (const expected of cases) {
      let schedule = null;
      try {
        schedule = parse(expected.expr, DIALECTS.robfig);
      } catch (error) {
        if (!(error instanceof CronSyntaxError)) throw error;
      }
      if (!expected.ok || !schedule) {
        t.equal(schedule !== null, expected.ok, `${expected.expr}: accepted`);
        continue;
      }
      const got = {
        minute: values(schedule.minute),
        hour: values(schedule.hour),
        dom: values(schedule.dom),
        month: values(schedule.month),
        dow: values(schedule.dow),
        domStar: schedule.domStar,
        dowStar: schedule.dowStar,
      };
      const want = {
        minute: expected.minute,
        hour: expected.hour,
        dom: expected.dom,
        month: expected.month,
        dow: expected.dow,
        domStar: Boolean(expected.domStar),
        dowStar: Boolean(expected.dowStar),
      };
      t.same(got, want, expected.expr);
    }
  });
});
