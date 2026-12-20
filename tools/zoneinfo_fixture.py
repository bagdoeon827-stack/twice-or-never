"""Generates tests/fixtures/zoneinfo.json.

For every IANA zone that Python's zoneinfo knows, the UTC offset at the start
of 2025 and every offset change up to the end of 2030, found by scanning the
offsets hour by hour and bisecting to the second. The JavaScript code finds
the same transitions through the Intl API; the test compares the two.

Usage: python3 tools/zoneinfo_fixture.py > tests/fixtures/zoneinfo.json
"""

import datetime
import json
import pathlib
import sys
import zoneinfo

UTC = datetime.timezone.utc
START = datetime.datetime(2025, 1, 1, tzinfo=UTC)
END = datetime.datetime(2031, 1, 1, tzinfo=UTC)
HOUR = datetime.timedelta(hours=1)
SECOND = datetime.timedelta(seconds=1)


def offset(zone, instant):
    return int(instant.astimezone(zone).utcoffset().total_seconds())


def transitions(zone):
    found = []
    cursor = START
    current = offset(zone, cursor)
    while cursor < END:
        following = cursor + HOUR
        after = offset(zone, following)
        if after != current:
            low, high = cursor, following
            while high - low > SECOND:
                middle = low + datetime.timedelta(seconds=int((high - low).total_seconds()) // 2)
                if offset(zone, middle) == after:
                    high = middle
                else:
                    low = middle
            found.append([int(high.timestamp()), current, after])
            current = after
        cursor = following
    return found


def tzdata_version():
    for candidate in ("/usr/share/zoneinfo/tzdata.zi", "/usr/share/zoneinfo/+VERSION"):
        path = pathlib.Path(candidate)
        if path.exists():
            return path.read_text().splitlines()[0].replace("# version", "").strip()
    return "unknown"


def main():
    zones = {}
    for name in sorted(zoneinfo.available_timezones()):
        zone = zoneinfo.ZoneInfo(name)
        zones[name] = {"base": offset(zone, START), "transitions": transitions(zone)}
    json.dump(
        {
            "generator": "tools/zoneinfo_fixture.py",
            "python": sys.version.split()[0],
            "tzdata": tzdata_version(),
            "from": int(START.timestamp()),
            "to": int(END.timestamp()),
            "zones": zones,
        },
        sys.stdout,
        separators=(",", ":"),
    )
    sys.stdout.write("\n")


main()
