# Fixture generators

The files in `tests/fixtures` were produced once by the programs in this folder and are committed. The tests only read them. To produce them again:

## croniter.json

```
pip install croniter
python3 tools/croniter_fixture.py > tests/fixtures/croniter.json
```

5,000 random five-field expressions and their next six fire times according to croniter 8.0.1. Two forms are left out on purpose and the reason is in the generator: a range of one value (`20-20`), which croniter reads as the whole field, and `N/step` in the day-of-week field, where croniter stops at 6 and the BSD parsers at 7.

## zoneinfo.json

```
python3 tools/zoneinfo_fixture.py > tests/fixtures/zoneinfo.json
```

Every zone name Python's `zoneinfo` knows, with its UTC offset at the start of 2025 and every offset change until the end of 2030. Takes about 20 seconds. The file records the tzdata release it was made with (2026f).

## robfig.json

```
mkdir /tmp/rf && cd /tmp/rf
go mod init rf && go get github.com/robfig/cron/v3@v3.0.1
cp <repository>/tools/robfig_fixture.go main.go
FIXTURE_GO_VERSION="$(go version | cut -d' ' -f3)" FIXTURE_TZDATA=2026f go run . > <repository>/tests/fixtures/robfig.json
```

Uses the real robfig/cron v3.0.1, the library Kubernetes pins for CronJob schedules. It writes 3,000 parse verdicts with exact value sets, and the activation chains of 65 expressions in 90 windows around clock changes in 27 zones.

## systemd.json

```
node tools/systemd_fixture.mjs > tests/fixtures/systemd.json
```

Needs `systemd-analyze` on the machine (the committed file was made with systemd 255.4). It translates each cron line to `OnCalendar=` values with the project's own translator, asks `systemd-analyze calendar` for the elapse times in the same windows as the robfig fixture, and records the cases in which systemd-analyze fails. Takes about a minute.

## After regenerating

Run `node tests/run.mjs`. The systemd test contains two numbers that describe the committed fixture (the count of failed cases and the two listed anomalies); if a newer systemd behaves differently, the test says exactly what changed.
