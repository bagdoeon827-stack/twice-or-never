# Twice or Never

Twice a year the clocks change. A cron job set in local time then meets an hour that does not exist, or an hour that happens twice. Whether the job is skipped, moved, doubled or handled depends on which scheduler runs it.

Twice or Never takes your whole crontab, your time zone and your scheduler, and tells you what will happen to each job on the exact nights of the coming year, with the rule it applied, the source of that rule, and a rewritten line that was checked again.

**Live:** https://bagdoeon827-stack.github.io/twice-or-never/

**Who it is for:** the engineer who owns scheduled jobs: backups, billing runs, reports, log rotation, anything at a fixed time of day.

## Try it in three steps

1. Open the live link. An example crontab is already checked, so the first screen shows a result.
2. Press "Paste your own" and paste your crontab. Comments, blank lines, `NAME=value` lines, `CRON_TZ=`, `@daily` style shortcuts and the user column of `/etc/crontab` are all accepted. For Kubernetes and GitHub Actions you can paste the YAML lines (`schedule: "0 2 * * *"`, `- cron: '30 5 * * 1-5'`).
3. Pick your scheduler and time zone. Read the verdict per job, open a job for the fix, and export the report.

Nothing is uploaded. The page is static files and makes no network requests after it has loaded.

## What you get

- A verdict per job: safe, or the exact incidents. For example, for `30 2 * * *` in America/New_York: on Sun 14 Mar 2027, 02:30 does not exist. On cronie the job runs at 03:00, right after the jump. On Kubernetes it does not run.
- A year overview with the clock changes and the number of affected jobs, and a diagram of each night.
- The same line on all seven schedulers, side by side.
- The drift view for jobs on UTC: "09:00 local in winter, 10:00 in summer", with the dates it flips.
- Fixes: the rewritten line (moved out of the window, or pinned to UTC), the trade-off in plain words, and a re-check. A fix is only shown if the re-check comes back with no incidents.
- Export as Markdown for a ticket, as an `.ics` file for an on-call calendar, and as a link that carries the whole input in the URL hash.
- An [Evidence page](https://bagdoeon827-stack.github.io/twice-or-never/evidence.html) with the source of every rule and the test results.

## Schedulers covered

| Scheduler | Clock goes forward | Clock goes back | How it was verified |
| --- | --- | --- | --- |
| cronie | A fixed-time job in the skipped time runs right after the jump. A job with `*` at the start of its minute or hour field is not replayed. | Fixed-time jobs run once. Wildcard jobs run in both passes. | Read in the source code (`src/cron.c`, `src/entry.c`) and the manual |
| Debian cron (3.0pl1-162) | Same algorithm as cronie. | Same. | Read in Debian's time-skip patch and its manual text |
| FreeBSD cron (`-s`, the default) | A job that has not run in the last hour runs once, at the instant its time would have come on the old clock. | Nightly jobs run once, hourly jobs keep running. | Read in the source code (`cron_tick`) and the manual |
| macOS cron, FreeBSD cron with `-o` | The run is lost. | The job runs twice. | Read in Apple's published source and launchd job |
| Kubernetes CronJob | The run is lost. | The job runs twice. | Read in robfig/cron v3.0.1 and checked against the library itself |
| systemd timer | The time is passed over. | The job runs once, at the first occurrence. Timers that fire hourly or more often go silent for an extra hour. | Read in `calendarspec.c` and checked against `systemd-analyze` 255.4 |
| GitHub Actions | UTC by default. With `timezone`, a time in the skipped hour advances to the next valid time. | Not documented. The tool says so and does not guess. | Stated in the official documentation |

Not covered, because their behaviour was not verified in a primary source: Quartz and Spring `@Scheduled`, AWS EventBridge Scheduler, Google Cloud Scheduler, Azure Functions timers, Jenkins, Apache Airflow, anacron, fcron, dcron, busybox crond, Windows Task Scheduler.

## Run it locally

The page uses ES modules, so it needs to be served over HTTP. Any static file server works. There is no build step and nothing to install.

```
git clone https://github.com/bagdoeon827-stack/twice-or-never.git
cd twice-or-never
python3 -m http.server 8000
```

Then open http://localhost:8000/ in a current browser.

## Run the tests

```
node tests/run.mjs
```

Node 20 or newer, no dependencies. The run takes about 15 seconds and ends with a line such as:

```
71 tests: 71 passed, 0 failed, 0 skipped. 24123 checks.
```

It also rewrites `tests/results.json`, which the Evidence page displays.

What the tests compare:

- **Cron parsing against croniter.** 5,000 random expressions, 30,000 fire times, all reproduced.
- **Cron parsing against robfig/cron v3.0.1.** 3,000 random expressions: the accept or reject verdict and the exact value sets match for every one.
- **Time zone transitions against Python `zoneinfo`.** Every zone name the runtime knows (597 of the 599 in the fixture on Node 22), all offset changes from 2025 to 2030.
- **The Kubernetes model against the Go library.** 5,850 activation chains (28,361 activation times) in windows around real clock changes in 27 zones, all reproduced.
- **The systemd model against `systemd-analyze calendar`.** 5,940 expression and night combinations. In 33 of them systemd-analyze 255.4 itself fails with "Infinite loop in calendar calculation". Of the other 5,907 the model reproduces 5,905. The remaining 2 are a Lord Howe Island case in which systemd-analyze repeats one elapse time forever; the test lists them by name.
- **One test per scheduler rule**, each encoding the example that the source gives.

The three zone-dependent fixtures were generated with tzdata 2026f. On a Node whose bundled tzdata is a different release, those comparisons are reported as skipped, with the reason, because zone rules differ between releases.

How to regenerate the fixtures is in [tools/README.md](tools/README.md).

## How the rules were verified

Every rule is listed on the Evidence page with repository, commit, file, line range, a summary and the test that encodes it. The register itself is [src/evidence.js](src/evidence.js). The sources:

- cronie: [src/cron.c, the wake-up cases](https://github.com/cronie-crond/cronie/blob/ebf1ddf22bf23f5bc47dc26ec8fe16bfce994a8f/src/cron.c#L411-L499), [the wildcard flags in src/entry.c](https://github.com/cronie-crond/cronie/blob/ebf1ddf22bf23f5bc47dc26ec8fe16bfce994a8f/src/entry.c#L230-L242), [man/cron.8](https://github.com/cronie-crond/cronie/blob/ebf1ddf22bf23f5bc47dc26ec8fe16bfce994a8f/man/cron.8#L115-L127)
- Debian cron: [Better-timeskip-handling.patch](https://github.com/deepin-community/cron/blob/6868e834f427a92d207384d5726e0c055aa9b5b9/debian/patches/features/Better-timeskip-handling.patch) (a GitHub mirror of Debian's packaging)
- FreeBSD cron: [cron_tick in cron.c](https://github.com/freebsd/freebsd-src/blob/66534772da62d725eb042cb882368d337717d05a/usr.sbin/cron/cron/cron.c#L207-L352), [cron.8, the -s option](https://github.com/freebsd/freebsd-src/blob/66534772da62d725eb042cb882368d337717d05a/usr.sbin/cron/cron/cron.8#L148-L191), [the rc.conf default](https://github.com/freebsd/freebsd-src/blob/66534772da62d725eb042cb882368d337717d05a/libexec/rc/rc.conf#L650)
- macOS cron: [cron.c](https://github.com/apple-oss-distributions/cron/blob/189460cca8af2ee7d37d56cddd0fd9e6e8c906b8/cron/cron.c#L48), [com.vix.cron.plist](https://github.com/apple-oss-distributions/cron/blob/189460cca8af2ee7d37d56cddd0fd9e6e8c906b8/com.vix.cron.plist#L8-L11)
- Kubernetes: [robfig/cron spec.go](https://github.com/robfig/cron/blob/ccba498c397bb90a9c84945bbb0f7af2d72b6309/spec.go#L58-L175), [its test cases for both clock changes](https://github.com/robfig/cron/blob/ccba498c397bb90a9c84945bbb0f7af2d72b6309/spec_test.go#L113-L147), [the version Kubernetes pins](https://github.com/kubernetes/kubernetes/blob/5a0d3e2fd9a437f38c0243f8f8c0dc8c726d3086/go.mod#L49), [the CronJob documentation](https://github.com/kubernetes/website/blob/62f19daf4d8c5966182d190f17f7f97ee6597a43/content/en/docs/concepts/workloads/controllers/cron-jobs.md#L177-L199)
- systemd: [calendarspec.c at v255](https://github.com/systemd/systemd/blob/db11bab38ccf1ed257f310d29070843d4c58ea01/src/shared/calendarspec.c#L1173-L1354)
- GitHub Actions: [the schedule documentation](https://github.com/github/docs/blob/92b5c4d58ad626ce9babb7aef4e37f687f76f1ca/data/reusables/repositories/actions-scheduled-workflow-example.md)

Three findings from reading the sources that the tool makes visible:

- cronie's two manual pages disagree with each other. `crontab(5)` says skipped times never run and repeated times run twice. `cron(8)` and the code say skipped jobs run right away and repeats are avoided. The code is what the tool models.
- In cronie and Debian cron, "fixed-time or wildcard" is decided by the first character of the minute and hour fields. `0 */2 * * *` is a wildcard job and loses its 02:00 run. `0 0-23 * * *` is a fixed-time job, although it runs every hour, and is replayed and held back like a nightly job.
- A cronie job with `CRON_TZ` and fixed minute and hour fields is not started during the hour in which the host clock is repeated, even though the job's own zone has no change that night.

## Limits

- Zone rules come from the browser's time zone data. Governments change these rules, sometimes at short notice, so a result is only as current as the browser that produced it.
- The models assume the scheduler is running through the clock change and starts jobs on time. Downtime, sleeping laptops, load and overlapping runs are out of scope.
- The models of cronie, Debian cron and FreeBSD cron are ports of the loops in their source code, tested against the examples in their manuals. They were not run against the compiled daemons.
- The browser's Intl API does not expose the daylight saving flag. cronie refreshes its offset only when that flag changes; the tool assumes every offset change flips it.
- cronie's `RANDOM_DELAY` and random `~` ranges are fixed at daemon start, so lines that use them are not predicted.
- systemd: the 33 failing and 2 anomalous cases described above are not modelled.
- The parser is stricter than the real ones on malformed input.

## Project layout

```
index.html, evidence.html, styles.css   the two pages
src/                                    ES modules: parser, zones, one engine per scheduler family, analysis, views
src/evidence.js                         the rule register with pinned source locations
tests/                                  test runner, tests, saved results
tests/fixtures/                         data from croniter, zoneinfo, robfig/cron and systemd-analyze
tools/                                  the programs that generated the fixtures
fonts/                                  self-hosted fonts and their licences
```

## What was not created here

Built during Syntax Hacks 2026 with an AI coding agent: the code, tests, design and writing in this repository were produced by the agent.

Third-party material, and what it is used for:

- **Archivo** (variable font, The Archivo Project Authors, SIL Open Font License 1.1), taken from the `@fontsource-variable/archivo` npm package 5.3.1: all interface text. Licence in `fonts/LICENSE-archivo.txt`.
- **B612 Mono** (The B612 Project Authors, SIL Open Font License 1.1), taken from the `@fontsource/b612-mono` npm package 5.3.1: crontab text and code. Licence in `fonts/LICENSE-b612-mono.txt`.
- **croniter 8.0.1** (MIT), test only: generated `tests/fixtures/croniter.json`. Not shipped.
- **Python 3.13 `zoneinfo` with tzdata 2026f**, test only: generated `tests/fixtures/zoneinfo.json`. Not shipped.
- **robfig/cron v3.0.1** (MIT) with Go 1.24.7, test only: generated `tests/fixtures/robfig.json`. Not shipped. The function `robfigNext` in `src/engine-robfig.js` is a JavaScript port of `SpecSchedule.Next` from that library.
- **systemd-analyze 255.4**, test only: generated `tests/fixtures/systemd.json`. Not shipped.
- **Source code and documentation that was read** to write the models: cronie, Debian's cron packaging (via the deepin-community mirror), FreeBSD cron, Apple's cron, robfig/cron, Kubernetes and its documentation, systemd, and the GitHub documentation. `src/engine-isc.js` and `src/engine-bsd.js` are ports of the main loops of cronie and FreeBSD cron. No file from those projects is included.
- **The browser's `Intl` API** supplies all time zone rules at run time.

There are no runtime dependencies, no framework and no build tools.

## Licence

MIT. See [LICENSE](LICENSE). The fonts keep their own licences, see `fonts/`.
