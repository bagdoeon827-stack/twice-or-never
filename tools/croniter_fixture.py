"""Generates tests/fixtures/croniter.json.

Random cron expressions with the next fire times according to croniter
(https://github.com/pallets-eco/croniter), an implementation that shares no
code with this project. The JavaScript parser must reproduce every time.

Usage: python3 tools/croniter_fixture.py > tests/fixtures/croniter.json
"""

import datetime
import json
import random
import sys
from importlib.metadata import version

from croniter import croniter
from croniter.croniter import CroniterBadDateError

CASES = 5000
TIMES_PER_CASE = 6
MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]
DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"]

rng = random.Random(20261214)


def value(low, high, names):
    v = rng.randint(low, high)
    if names and rng.random() < 0.25 and v - low < len(names):
        name = names[v - low]
        return name.upper() if rng.random() < 0.5 else name
    return str(v)


def item(low, high, names, single_step=True):
    kind = rng.random()
    if kind < 0.45:
        return value(low, high, names)
    # A range always spans at least two values: croniter 8.0.1 reads "20-20"
    # as a wrap-around range covering the whole field, which no cron daemon
    # does. The robfig fixture covers single-value ranges instead.
    a = rng.randint(low, high - 1)
    b = rng.randint(a + 1, high)
    if kind < 0.75:
        return f"{a}-{b}"
    if kind < 0.9 or not single_step:
        return f"{a}-{b}/{rng.randint(1, 6)}"
    return f"{a}/{rng.randint(1, 9)}"


def field(low, high, names=None, star_chance=0.3, single_step=True):
    kind = rng.random()
    if kind < star_chance:
        return "*"
    if kind < star_chance + 0.12:
        return f"*/{rng.randint(2, max(2, (high - low) // 2))}"
    return ",".join(item(low, high, names, single_step) for _ in range(rng.choice([1, 1, 1, 2, 3])))


def expression():
    return " ".join(
        [
            field(0, 59),
            field(0, 23),
            field(1, 31, star_chance=0.5),
            field(1, 12, MONTHS, star_chance=0.6),
            # "N/step" is left out of the day-of-week field: croniter stops the
            # implied range at 6, the BSD parsers at 7.
            field(0, 7, DAYS, star_chance=0.5, single_step=False),
        ]
    )


def main():
    cases = []
    while len(cases) < CASES:
        expr = expression()
        base = datetime.datetime(2026, 1, 1, tzinfo=datetime.timezone.utc) + datetime.timedelta(
            minutes=rng.randint(0, 3 * 365 * 24 * 60)
        )
        iterator = croniter(expr, base)
        times = []
        try:
            for _ in range(TIMES_PER_CASE):
                times.append(int(iterator.get_next(datetime.datetime).timestamp()))
        except CroniterBadDateError:
            times = None
        cases.append({"expr": expr, "base": int(base.timestamp()), "next": times})
    json.dump(
        {"generator": "tools/croniter_fixture.py", "croniter": version("croniter"), "python": sys.version.split()[0], "cases": cases},
        sys.stdout,
        separators=(",", ":"),
    )
    sys.stdout.write("\n")


main()
