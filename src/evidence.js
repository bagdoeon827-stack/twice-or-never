// Where every modelled rule comes from. Each reference names a repository,
// a commit, a file and a line range, so a reader can open the exact place.
// The summaries are written in this project's own words.

export const LEVELS = {
  code: 'Read in the source code',
  docs: 'Stated in official documentation',
  observed: 'Read in the source code and checked against the program',
  undocumented: 'Not stated in the documentation',
};

export const SOURCES = {
  cronie: {
    repo: 'cronie-crond/cronie',
    commit: 'ebf1ddf22bf23f5bc47dc26ec8fe16bfce994a8f',
    label: 'cronie, main branch, read on 20 Dec 2026 (UTC)',
  },
  debian: {
    repo: 'deepin-community/cron',
    commit: '6868e834f427a92d207384d5726e0c055aa9b5b9',
    label: "Debian's cron packaging 3.0pl1-162, as mirrored on GitHub by deepin-community",
  },
  freebsd: {
    repo: 'freebsd/freebsd-src',
    commit: '66534772da62d725eb042cb882368d337717d05a',
    label: 'FreeBSD source tree, main branch, read on 20 Dec 2026 (UTC)',
  },
  apple: {
    repo: 'apple-oss-distributions/cron',
    commit: '189460cca8af2ee7d37d56cddd0fd9e6e8c906b8',
    label: "Apple's published cron source",
  },
  robfig: {
    repo: 'robfig/cron',
    commit: 'ccba498c397bb90a9c84945bbb0f7af2d72b6309',
    label: 'robfig/cron, tag v3.0.1',
  },
  kubernetes: {
    repo: 'kubernetes/kubernetes',
    commit: '5a0d3e2fd9a437f38c0243f8f8c0dc8c726d3086',
    label: 'Kubernetes, master branch, read on 20 Dec 2026 (UTC)',
  },
  k8sDocs: {
    repo: 'kubernetes/website',
    commit: '62f19daf4d8c5966182d190f17f7f97ee6597a43',
    label: 'Kubernetes documentation source',
  },
  systemd: {
    repo: 'systemd/systemd',
    commit: 'db11bab38ccf1ed257f310d29070843d4c58ea01',
    label: 'systemd, tag v255 (the version the fixture was recorded with)',
  },
  systemdMain: {
    repo: 'systemd/systemd',
    commit: 'd478e6a6fdb87a18ae4c4a0587a31e5d863e2417',
    label: 'systemd, main branch, read on 20 Dec 2026 (UTC)',
  },
  githubDocs: {
    repo: 'github/docs',
    commit: '92b5c4d58ad626ce9babb7aef4e37f687f76f1ca',
    label: 'GitHub documentation source, read on 20 Dec 2026 (UTC)',
  },
};

const ref = (source, path, from, to, says) => ({ source, path, from, to, says });

export const RULES = [
  // cronie
  {
    id: 'cronie.forward-fixed',
    scheduler: 'cronie',
    title: 'Clock forward: fixed-time jobs in the skipped interval run right after the jump',
    level: 'code',
    refs: [
      ref('cronie', 'src/cron.c', 447, 475, 'The "medium" wake-up case (the clock is 6 to 180 minutes ahead of where the daemon expected it). Wildcard jobs run for the current minute, then the loop walks through every skipped minute and starts the fixed-time jobs that match it.'),
      ref('cronie', 'man/cron.8', 115, 124, 'The manual page section on daylight saving: changes under three hours are handled specially, and jobs from the skipped interval are run immediately.'),
    ],
    test: 'cronie: clock forward: a fixed-time job in the skipped hour runs right after the jump',
  },
  {
    id: 'cronie.forward-wildcard',
    scheduler: 'cronie',
    title: 'Clock forward: a job with * at the start of its minute or hour field is not replayed',
    level: 'code',
    refs: [
      ref('cronie', 'src/cron.c', 613, 616, 'find_jobs() starts an entry only if its wildcard class was asked for. The class is the pair of flags MIN_STAR and HR_STAR.'),
      ref('cronie', 'src/entry.c', 230, 242, 'The flags are set when the first character of the minute or hour field is an asterisk. So "*/5" and "*/2" count as wildcards.'),
      ref('cronie', 'src/entry.c', 205, 212, '"@hourly" sets HR_STAR, the other shortcuts do not.'),
    ],
    disagreement:
      'The manual page (man/cron.8, lines 116 to 120) says the special handling also covers jobs with a granularity above one hour. The code does not look at granularity: "0 */2 * * *" starts with * in the hour field, is a wildcard job, and its 02:00 run is lost. The tool follows the code.',
    test: 'cronie: clock forward: "0 */2 * * *" counts as a wildcard job although it runs every two hours',
  },
  {
    id: 'cronie.backward-fixed',
    scheduler: 'cronie',
    title: 'Clock back: fixed-time jobs are not started again in the repeated interval',
    level: 'code',
    refs: [
      ref('cronie', 'src/cron.c', 477, 489, 'The "negative" wake-up case. Only wildcard jobs are started, and the virtual clock stands still until real time has caught up with it.'),
      ref('cronie', 'man/cron.8', 122, 124, 'The manual page says that after a backward change the same job is not run twice.'),
    ],
    test: 'cronie: clock back: a fixed-time job in the repeated hour is not run again',
  },
  {
    id: 'cronie.backward-wildcard',
    scheduler: 'cronie',
    title: 'Clock back: wildcard jobs run in both passes',
    level: 'code',
    refs: [ref('cronie', 'src/cron.c', 477, 489, 'In the "negative" case find_jobs() is called for the current minute with wildcard jobs only, for every minute of the repeated interval.')],
    test: 'cronie: clock back: a wildcard job runs in both passes',
  },
  {
    id: 'cronie.three-hours',
    scheduler: 'cronie',
    title: 'A jump of more than three hours is a clock correction: nothing is replayed or held back',
    level: 'code',
    refs: [
      ref('cronie', 'src/cron.c', 418, 425, 'A difference beyond three hours in either direction is classified as "large".'),
      ref('cronie', 'src/cron.c', 490, 498, 'In that case the virtual clock jumps to the new time and all jobs for the current minute run.'),
      ref('cronie', 'man/cron.8', 126, 127, 'The manual page describes changes of more than three hours as corrections.'),
    ],
    test: 'cronie: a jump of more than three hours is treated as a clock correction: nothing is replayed',
  },
  {
    id: 'cronie.crontz',
    scheduler: 'cronie',
    title: 'CRON_TZ: the job is matched in its own zone, with no special handling there',
    level: 'code',
    refs: [
      ref('cronie', 'man/crontab.5', 126, 131, 'CRON_TZ sets the time zone for the entries of the table.'),
      ref('cronie', 'src/cron.c', 558, 562, 'A comment in find_jobs() states that support for job-specific zones is imperfect: jobs are missed or run twice at a change in the job zone.'),
      ref('cronie', 'src/cron.c', 595, 596, 'The entry is matched against local time in its CRON_TZ zone.'),
    ],
    test: 'cronie: CRON_TZ: no special handling in the job zone, so skipped and doubled',
  },
  {
    id: 'cronie.crontz-host',
    scheduler: 'cronie',
    title: 'CRON_TZ on a host whose own clock changes: fixed-time jobs are not started during the host\'s repeated hour',
    level: 'code',
    refs: [
      ref('cronie', 'src/cron.c', 477, 489, 'While the host clock is behind the virtual clock, only wildcard jobs are started. This applies to every entry, also those with their own zone.'),
      ref('cronie', 'src/cron.c', 607, 611, 'During the replay after a forward jump, entries with CRON_TZ are left out until the last step.'),
    ],
    test: 'cronie: CRON_TZ: a fixed-time job is not started while the host clock is in its repeated hour',
  },
  {
    id: 'cronie.manual-pages-disagree',
    scheduler: 'cronie',
    title: 'The two cronie manual pages disagree; the code agrees with cron(8)',
    level: 'code',
    refs: [
      ref('cronie', 'man/crontab.5', 184, 188, 'crontab(5) says that times in the missing hour never match and that times occurring twice run twice.'),
      ref('cronie', 'man/cron.8', 115, 124, 'cron(8) says skipped jobs are run immediately and double runs are avoided.'),
    ],
    disagreement: 'For jobs on the host clock the code implements what cron(8) describes. What crontab(5) describes is what happens to jobs with CRON_TZ and to wildcard jobs. The tool follows the code.',
  },
  {
    id: 'cronie.syntax',
    scheduler: 'cronie',
    title: 'Syntax: "5/10" is rejected, "~" picks a random value, 7 is Sunday, "5-0" means 5-7',
    level: 'code',
    refs: [
      ref('cronie', 'src/entry.c', 614, 628, 'After a single number only a hyphen, a tilde or a separator may follow, so a step needs a range.'),
      ref('cronie', 'src/entry.c', 655, 683, 'The tilde form picks one random value when the crontab is loaded.'),
      ref('cronie', 'src/entry.c', 637, 641, 'A day-of-week range ending in 0 is read as ending in 7.'),
      ref('cronie', 'src/entry.c', 281, 285, '0 and 7 are both Sunday.'),
    ],
    test: 'Dialect differences: a step on a single number',
  },

  // Debian
  {
    id: 'debian.forward-fixed',
    scheduler: 'debian',
    title: 'Clock forward: fixed-time jobs in the skipped interval run soon after the change',
    level: 'code',
    refs: [
      ref('debian', 'debian/patches/features/Better-timeskip-handling.patch', 308, 333, 'The patch adds the same wake-up classification as cronie. Case 2 replays fixed-time jobs for each skipped minute.'),
      ref('debian', 'debian/patches/features/Better-timeskip-handling.patch', 511, 516, 'The text the patch adds to cron(8): for changes under three hours, skipped jobs run soon after the change and repeated ones are not re-run.'),
    ],
    test: 'Debian cron: clock forward: skipped jobs run soon after the change',
  },
  {
    id: 'debian.forward-wildcard',
    scheduler: 'debian',
    title: 'Clock forward: "@hourly" and jobs with * in minute or hour follow the new time at once',
    level: 'code',
    refs: [
      ref('debian', 'debian/patches/features/Better-timeskip-handling.patch', 412, 413, 'The wildcard test on MIN_STAR and HR_STAR.'),
      ref('debian', 'debian/patches/features/Better-timeskip-handling.patch', 518, 521, 'The manual text names the exception: jobs given as @hourly or with an asterisk in the hour or minute field.'),
    ],
    test: 'Debian cron: "@hourly" and jobs with * in hour or minute follow the new time at once',
  },
  {
    id: 'debian.backward-fixed',
    scheduler: 'debian',
    title: 'Clock back: fixed-time jobs in the repeated time are not re-run',
    level: 'code',
    refs: [ref('debian', 'debian/patches/features/Better-timeskip-handling.patch', 334, 345, 'Case 0: only wildcard jobs are started while the clock is behind the virtual clock.')],
    test: 'Debian cron: clock back: jobs in the repeated time are not re-run',
  },
  {
    id: 'debian.backward-wildcard',
    scheduler: 'debian',
    title: 'Clock back: wildcard jobs run in both passes',
    level: 'code',
    refs: [ref('debian', 'debian/patches/features/Better-timeskip-handling.patch', 334, 345, 'Same case: find_jobs() runs with wildcard jobs only, every minute.')],
    test: 'Debian cron: "@hourly" and jobs with * in hour or minute follow the new time at once',
  },
  {
    id: 'debian.single-zone',
    scheduler: 'debian',
    title: 'One zone for the whole daemon: CRON_TZ and TZ lines do not move a schedule',
    level: 'docs',
    refs: [
      ref('debian', 'debian/patches/features/Debian-manpage-and-doc-updates.patch', 85, 87, "Debian's addition to cron(8): the environment can be redefined in a crontab, but the daemon handles tasks in a single time zone."),
      ref('debian', 'debian/patches/fixes/crontab-entry-parsing-fixes.patch', 39, 43, 'Also in the Debian patches: a step after a single number is rejected as unsupported syntax.'),
    ],
    test: 'Crontab file: CRON_TZ is only honoured where the scheduler honours it',
  },

  // FreeBSD
  {
    id: 'freebsd.default',
    scheduler: 'freebsd',
    title: 'The special handling (-s) is on by default',
    level: 'code',
    refs: [
      ref('freebsd', 'libexec/rc/rc.conf', 650, 650, 'The default configuration sets cron_dst to YES.'),
      ref('freebsd', 'libexec/rc/rc.d/cron', 24, 27, 'The start script adds -s to the flags when cron_dst is on.'),
      ref('freebsd', 'usr.sbin/cron/cron/cron.c', 47, 47, 'Inside the program the handling is off unless -s is given.'),
    ],
  },
  {
    id: 'freebsd.forward',
    scheduler: 'freebsd',
    title: 'Clock forward: a job that has not run in the last hour runs once, at the instant its time would have come on the old clock',
    level: 'code',
    refs: [
      ref('freebsd', 'usr.sbin/cron/cron/cron.c', 234, 254, 'On a forward change every entry that has not run within the last hour is marked RUN_AT.'),
      ref('freebsd', 'usr.sbin/cron/cron/cron.c', 313, 332, 'A marked entry is matched against the time in the old zone and started once.'),
      ref('freebsd', 'usr.sbin/cron/cron/cron.8', 148, 183, 'The description of -s: two cases (jobs that run every hour, and less frequent jobs) and the rule about the same absolute point of time.'),
    ],
    test: 'FreeBSD cron with -s: interval disappears: the job runs at the same absolute time as in the old zone',
  },
  {
    id: 'freebsd.backward',
    scheduler: 'freebsd',
    title: 'Clock back: every job is held until the old clock would have reached its time, so nightly jobs run once and hourly jobs keep running',
    level: 'code',
    refs: [
      ref('freebsd', 'usr.sbin/cron/cron/cron.c', 255, 264, 'On a backward change every entry is marked NOT_UNTIL.'),
      ref('freebsd', 'usr.sbin/cron/cron/cron.c', 313, 332, 'A held entry is released when it matches the time in the old zone; until then it is skipped.'),
      ref('freebsd', 'usr.sbin/cron/cron/cron.8', 161, 175, 'The manual: hourly jobs behave as usual, less frequent jobs are executed exactly once.'),
    ],
    test: 'FreeBSD cron with -s: interval is duplicated: not executed twice, hourly jobs run in the added hour',
  },
  {
    id: 'freebsd.syntax',
    scheduler: 'freebsd',
    title: 'Syntax: "5/10" runs from 5 to the field maximum; extra shortcuts @every_minute, @every_second and @<seconds>',
    level: 'code',
    refs: [
      ref('freebsd', 'usr.sbin/cron/lib/entry.c', 598, 603, 'A slash after a single number sets the end of the range to the field maximum.'),
      ref('freebsd', 'usr.sbin/cron/lib/entry.c', 201, 224, 'The additional shortcuts.'),
    ],
    test: 'Dialect differences: a step on a single number',
  },

  // macOS
  {
    id: 'macos.wall-clock',
    scheduler: 'macos',
    title: 'No special handling: a skipped time never matches, a repeated time matches twice',
    level: 'code',
    refs: [
      ref('apple', 'cron/cron.c', 48, 48, 'The handling is off unless -s is given.'),
      ref('apple', 'com.vix.cron.plist', 8, 11, 'The launchd job starts /usr/sbin/cron with no arguments.'),
      ref('apple', 'crontab/crontab.5', 308, 313, 'The BUGS section warns that jobs scheduled during the change are affected.'),
      ref('freebsd', 'usr.sbin/cron/cron/cron.8', 184, 191, 'FreeBSD: -o turns the handling off, which gives the same behaviour.'),
    ],
    caveat: 'This is what Apple publishes as source. Which property list a given macOS release installs was not checked on a Mac.',
    test: 'macOS cron, and FreeBSD cron with -o: no special handling',
  },

  // Kubernetes
  {
    id: 'kubernetes.library',
    scheduler: 'kubernetes',
    title: 'Schedule times come from robfig/cron v3.0.1',
    level: 'code',
    refs: [
      ref('kubernetes', 'go.mod', 49, 49, 'The pinned version of the library.'),
      ref('kubernetes', 'pkg/controller/cronjob/utils.go', 100, 116, 'The controller asks the parsed schedule for the next time after the last one it scheduled.'),
      ref('kubernetes', 'pkg/controller/cronjob/cronjob_controllerv2.go', 789, 806, 'The value of .spec.timeZone is passed to the library as a TZ= prefix.'),
    ],
    caveat: 'The model assumes the controller is running and not behind. Catching up on missed schedules, startingDeadlineSeconds and concurrencyPolicy are not modelled.',
  },
  {
    id: 'kubernetes.forward',
    scheduler: 'kubernetes',
    title: 'Clock forward: a time in the skipped interval is not activated',
    level: 'observed',
    refs: [
      ref('robfig', 'doc.go', 169, 170, 'The package documentation warns that jobs scheduled inside the leap-ahead transition are not run.'),
      ref('robfig', 'spec.go', 58, 175, 'Next(): hours are advanced by adding real hours, so an hour that does not exist is never visited.'),
      ref('robfig', 'spec_test.go', 132, 133, 'The library\'s own test case for a 2 a.m. nightly job, marked as skipped.'),
    ],
    test: 'Kubernetes CronJob: activation chains around real transitions, against the Go library',
  },
  {
    id: 'kubernetes.backward',
    scheduler: 'kubernetes',
    title: 'Clock back: a time in the repeated interval is activated twice',
    level: 'observed',
    refs: [
      ref('robfig', 'spec_test.go', 144, 147, 'The library\'s own test case for a 1 a.m. nightly job, marked as running twice.'),
      ref('robfig', 'spec.go', 58, 175, 'Next(): after the first activation, adding minutes reaches the same wall time again in the new offset.'),
    ],
    test: 'Kubernetes CronJob: clock back: a time in the repeated hour is activated twice',
  },
  {
    id: 'kubernetes.timezone',
    scheduler: 'kubernetes',
    title: '.spec.timeZone sets the zone; without it the controller manager\'s local zone applies; TZ= in the schedule is rejected',
    level: 'docs',
    refs: [
      ref('k8sDocs', 'content/en/docs/concepts/workloads/controllers/cron-jobs.md', 177, 189, 'The "Time zones" section.'),
      ref('k8sDocs', 'content/en/docs/concepts/workloads/controllers/cron-jobs.md', 193, 199, 'The limitation: CRON_TZ or TZ inside the schedule fails validation.'),
      ref('kubernetes', 'pkg/apis/batch/validation/validation.go', 1063, 1077, 'The validation that produces that error.'),
    ],
    test: 'Crontab file: CRON_TZ is only honoured where the scheduler honours it',
  },
  {
    id: 'kubernetes.syntax',
    scheduler: 'kubernetes',
    title: 'Syntax: day of week is 0 to 6, "?" equals "*", "5/10" runs to the maximum, a stepped star is not "any day"',
    level: 'observed',
    refs: [
      ref('robfig', 'spec.go', 40, 48, 'Day-of-week bounds are 0 to 6.'),
      ref('robfig', 'parser.go', 262, 299, 'Range parsing: the question mark, the single-number step, and the star flag that is cleared when the step is above 1.'),
    ],
    test: 'Cross-checks against independent implementations: robfig/cron v3.0.1: accepted or rejected, and the exact value sets',
  },

  // systemd
  {
    id: 'systemd.forward',
    scheduler: 'systemd',
    title: 'Clock forward: a wall time that does not exist is passed over',
    level: 'observed',
    refs: [
      ref('systemd', 'src/shared/calendarspec.c', 1173, 1215, 'tm_within_bounds(): the candidate is normalised with mktime(); if that changed it, the smaller fields are reset and the search continues from the normalised time.'),
      ref('systemd', 'src/shared/calendarspec.c', 1310, 1318, 'find_next() restarts from the normalised time when the hour it set does not exist.'),
      ref('systemdMain', 'src/shared/calendarspec.c', 1181, 1233, 'The same function on the main branch, where more fields are reset. The two versions differ only when a gap crosses midnight; the model follows 255.'),
    ],
    caveat:
      'systemd.time(7) does not describe clock changes. With systemd-analyze 255.4, 33 of 5,940 tested expression and night combinations ended with the error "Infinite loop in calendar calculation" instead of a time (all in zones where midnight is skipped, or on the Chatham Islands), and 2 more repeated one elapse time forever (Lord Howe Island). The tool does not model those failures.',
    test: 'systemd timers: elapse chains around real transitions, against systemd-analyze calendar',
  },
  {
    id: 'systemd.backward',
    scheduler: 'systemd',
    title: 'Clock back: a wall time that occurs twice fires once, at its first occurrence',
    level: 'observed',
    refs: [
      ref('systemd', 'src/shared/calendarspec.c', 1236, 1354, 'find_next() only moves forward through wall-clock fields, so a reading it has passed is not visited again.'),
      ref('systemd', 'src/shared/calendarspec.c', 1211, 1211, 'A normalisation that would move the candidate backward is refused.'),
    ],
    caveat: 'For a timer that fires every hour or more often this leaves a silence of one extra hour of real time on the night clocks go back.',
    test: 'systemd timers: an hourly timer therefore has a two hour silence when clocks go back',
  },

  // GitHub Actions
  {
    id: 'github.utc',
    scheduler: 'github',
    title: 'UTC unless the schedule entry has a timezone key',
    level: 'docs',
    refs: [
      ref('githubDocs', 'data/reusables/repositories/actions-scheduled-workflow-example.md', 1, 1, 'Scheduled workflows run in UTC by default; an IANA name can be given as timezone.'),
      ref('githubDocs', 'data/features/actions-schedule-timezone.yml', 1, 6, 'The timezone key applies to github.com, GitHub Enterprise Cloud, and GitHub Enterprise Server from 3.22.'),
    ],
    test: 'GitHub Actions schedule: without timezone the expression is read in UTC, which never changes',
  },
  {
    id: 'github.forward',
    scheduler: 'github',
    title: 'With timezone, clock forward: a time in the skipped hour advances to the next valid time',
    level: 'docs',
    refs: [ref('githubDocs', 'data/reusables/repositories/actions-scheduled-workflow-example.md', 6, 6, 'The note on daylight saving, with the example of a 2:30 schedule that moves to 3:00.')],
    caveat: 'The documentation gives one example. What happens when the advanced time lands on a regular run is not stated, and the tool says so where it applies.',
    test: 'GitHub Actions schedule: with timezone: a 2:30 schedule advances to 3:00',
  },
  {
    id: 'github.backward',
    scheduler: 'github',
    title: 'With timezone, clock back: not documented',
    level: 'undocumented',
    refs: [ref('githubDocs', 'data/reusables/repositories/actions-scheduled-workflow-example.md', 6, 6, 'The only statement about daylight saving covers the forward change. Nothing is said about a time that occurs twice.')],
    caveat: 'The tool reports "not documented" and does not guess between one run and two.',
    test: 'GitHub Actions schedule: with timezone: the repeated hour is not documented, so the second run is marked',
  },
  {
    id: 'github.syntax',
    scheduler: 'github',
    title: 'Syntax: five fields, no @ shortcuts, day of week 0 to 6, "20/15" allowed',
    level: 'docs',
    refs: [
      ref('githubDocs', 'content/actions/reference/workflows-and-actions/events-that-trigger-workflows.md', 1040, 1040, 'The @ shortcuts are not supported.'),
      ref('githubDocs', 'data/reusables/repositories/cron.md', 3, 11, 'The field diagram with the allowed ranges.'),
      ref('githubDocs', 'data/reusables/repositories/actions-scheduled-workflow-example.md', 14, 19, 'The operator table, including a step after a single number.'),
      ref('githubDocs', 'data/reusables/actions/schedule-delay.md', 1, 1, 'Runs can be delayed or dropped under load. The tool reports scheduled times only.'),
    ],
    caveat: 'The documentation points to POSIX cron syntax. The tool applies the POSIX rule for day of month and day of week: both restricted means either may match.',
    test: 'Dialect differences: 7 for Sunday is rejected where the parser stops at 6',
  },
];

/** A link to the exact lines at the pinned commit. */
export function permalink({ source, path, from, to }) {
  const { repo, commit } = SOURCES[source];
  const anchor = from === to ? `#L${from}` : `#L${from}-L${to}`;
  return `https://github.com/${repo}/blob/${commit}/${path}${anchor}`;
}

/** What limits apply to every result, shown on the Evidence page and in the README. */
export const LIMITS = [
  'Zone rules come from the browser (its ICU time zone data). Governments change these rules, sometimes at short notice, so a result is only as current as the browser.',
  'The Intl API does not expose the daylight saving flag. cronie refreshes its UTC offset only when that flag changes (src/cron.c, set_time). The tool assumes every offset change flips the flag; a change of standard time without daylight saving would go unnoticed by a running cronie until restart, and the tool does not show that.',
  'Each model assumes the scheduler is running through the clock change and starts jobs on time. Downtime, sleep, load and jobs that are still running are out of scope.',
  'cronie replays skipped jobs in one pass with a ten second pause after each batch. With more than a handful of skipped jobs the replay can spill into the following minutes; the tool shows the minute of the jump.',
  'RANDOM_DELAY and the random "~" ranges of cronie are fixed when the daemon starts or loads the crontab. Lines that use them are not predicted.',
  'The parser is stricter than the real ones on malformed input: trailing characters and empty list items are errors here even where a daemon would ignore them.',
];
