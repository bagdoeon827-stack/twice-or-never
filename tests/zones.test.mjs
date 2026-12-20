import { suite, test, fixture, requireTzdata } from './harness.mjs';
import { findTransitions, offsetSecondsAt, isKnownZone, loadZone, instantsForWall, describeTransition, listZones } from '../src/zones.js';
import { formatClock } from '../src/walltime.js';

// A wall-clock reading as the "fake UTC" number the zone functions use.
const wallFrom = (year, month, day, hour, minute) => Date.UTC(year, month - 1, day, hour, minute);

const FROM = Date.UTC(2025, 0, 1);
const TO = Date.UTC(2031, 0, 1);

suite('Time zone transitions', () => {
  test('every zone, 2025 to 2030, against Python zoneinfo', (t) => {
    const expected = fixture('zoneinfo.json');
    requireTzdata(expected.tzdata);
    let compared = 0;
    for (const [name, zone] of Object.entries(expected.zones)) {
      if (!isKnownZone(name)) continue;
      compared += 1;
      t.equal(offsetSecondsAt(name, FROM), zone.base, `${name}: offset at the start of 2025`);
      const got = findTransitions(name, FROM, TO).map(({ at, before, after }) => [at / 1000, before, after]);
      t.same(got, zone.transitions, `${name}: transitions`);
    }
    t.ok(compared >= listZones().length - 1, `compared ${compared} zones, the runtime lists ${listZones().length}`);
  });

  test('Lord Howe Island moves by 30 minutes', (t) => {
    const changes = findTransitions('Australia/Lord_Howe', Date.UTC(2027, 0, 1), Date.UTC(2028, 0, 1)).map(describeTransition);
    t.same(changes.map((c) => c.deltaSeconds), [-1800, 1800], 'half-hour changes');
    t.same([formatClock(changes[1].windowStart), formatClock(changes[1].windowEnd)], ['02:00', '02:30'], 'October: 02:00 to 02:30 does not exist');
    t.same([formatClock(changes[0].windowStart), formatClock(changes[0].windowEnd)], ['01:30', '02:00'], 'April: 01:30 to 02:00 happens twice');
  });

  test('a zone without daylight saving has no transitions', (t) => {
    for (const zone of ['Asia/Seoul', 'Asia/Kolkata', 'America/Phoenix', 'UTC']) {
      t.equal(findTransitions(zone, FROM, TO).length, 0, zone);
    }
  });

  test('southern hemisphere: the year starts in summer time', (t) => {
    const changes = findTransitions('Australia/Sydney', Date.UTC(2027, 0, 1), Date.UTC(2028, 0, 1)).map(describeTransition);
    t.same(changes.map((c) => c.direction), ['backward', 'forward'], 'back in April, forward in October');
    t.equal(new Date(changes[0].at).getUTCMonth(), 3, 'first change is in April');
  });

  test('a zone that stops changing: America/Vancouver after March 2026', (t) => {
    const expected = fixture('zoneinfo.json');
    requireTzdata(expected.tzdata);
    const changes = findTransitions('America/Vancouver', FROM, TO);
    t.equal(changes.length, 3, 'three changes, then none');
    t.equal(new Date(changes.at(-1).at).toISOString(), '2026-03-08T10:00:00.000Z', 'last change');
    t.equal(offsetSecondsAt('America/Vancouver', Date.UTC(2027, 0, 15)), -7 * 3600, 'UTC-07:00 in January 2027');
  });

  test('a wall time in a gap has no instant, in an overlap it has two', (t) => {
    const zone = loadZone('America/New_York', Date.UTC(2027, 0, 1), Date.UTC(2028, 0, 1));
    t.equal(instantsForWall(zone, wallFrom(2027, 3, 14, 2, 30)).length, 0, '14 Mar 2027 02:30 does not exist');
    const twice = instantsForWall(zone, wallFrom(2027, 11, 7, 1, 30));
    t.same(twice.map((ms) => new Date(ms).toISOString()), ['2027-11-07T05:30:00.000Z', '2027-11-07T06:30:00.000Z'], '7 Nov 2027 01:30 happens twice');
    t.equal(instantsForWall(zone, wallFrom(2027, 6, 1, 12, 0)).length, 1, 'an ordinary time has one instant');
  });
});
