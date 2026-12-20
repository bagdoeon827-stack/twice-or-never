// Model of systemd calendar timers (OnCalendar=). The search in
// src/shared/calendarspec.c (find_next) walks wall-clock fields forward and
// never goes back, so a wall reading fires at most once:
//   - a reading that occurs twice fires at its first occurrence only;
//   - a reading that does not exist is normalised by mktime() to the reading
//     one gap later, and the search resumes from there with the smaller
//     fields reset (tm_within_bounds). For a one-hour gap this means "resume
//     at the end of the gap". For a longer gap it can pass over valid times.
// tests/fixtures/systemd.json holds the output of `systemd-analyze calendar`
// that this model is checked against.

import { instantsForWall, wallAt, describeTransition } from './zones.js';
import { nextWallMatch } from './schedule.js';
import { MINUTE, HOUR, DAY, wallFields } from './walltime.js';

// Where find_next() continues after the candidate `wall` fell into `gap`:
// tm_within_bounds() in systemd 255 compares the normalised time with the
// candidate from the largest field down and resets one field below the first
// that differs.
function resumeAfterGap(wall, gap) {
  const normalised = wall + gap.deltaSeconds * 1000;
  const before = wallFields(wall);
  const after = wallFields(normalised);
  if (after.year !== before.year || after.month !== before.month || after.day !== before.day) {
    return normalised - after.hour * HOUR;
  }
  if (after.hour !== before.hour) return Math.floor(normalised / HOUR) * HOUR;
  return Math.floor(normalised / MINUTE) * MINUTE;
}

/**
 * @param {{id:string, schedule:object, zone:object}[]} jobs
 * @returns {Map<string, {at:number, nominalWall:number, replayed:boolean}[]>}
 */
export function simulateSystemd(jobs, env, fromMs, toMs) {
  const runs = new Map();
  for (const job of jobs) {
    const zone = job.zone ?? env.hostZone;
    const gaps = zone.transitions.map(describeTransition).filter((t) => t.direction === 'forward');
    const list = [];
    const limitWall = wallAt(zone, toMs) + DAY;
    let wall = nextWallMatch(job.schedule, wallAt(zone, fromMs) - MINUTE, limitWall);
    while (wall !== null) {
      const [first] = instantsForWall(zone, wall);
      let searchFrom = wall;
      if (first === undefined) {
        const gap = gaps.find((g) => wall >= g.windowStart && wall < g.windowEnd);
        searchFrom = resumeAfterGap(wall, gap) - MINUTE;
      } else {
        if (first >= toMs) break;
        if (first >= fromMs) list.push({ at: first, nominalWall: wall, replayed: false });
      }
      wall = nextWallMatch(job.schedule, searchFrom, limitWall);
    }
    runs.set(job.id, list);
  }
  return runs;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

// Writes a set of numbers the way systemd.time(7) accepts: "*", "a..b", "a/step" or a list.
function component(flags, min, max, width) {
  const values = [];
  for (let v = min; v <= max; v += 1) if (flags[v]) values.push(v);
  const show = (v) => String(v).padStart(width, '0');
  if (values.length === max - min + 1) return '*';
  if (values.length >= 3) {
    const step = values[1] - values[0];
    const evenlySpaced = values.every((v, i) => i === 0 || v - values[i - 1] === step);
    if (evenlySpaced && step === 1) return `${show(values[0])}..${show(values.at(-1))}`;
    if (evenlySpaced && values.at(-1) + step > max) return `${show(values[0])}/${step}`;
  }
  return values.map(show).join(',');
}

function weekdayPrefix(dow) {
  const names = [1, 2, 3, 4, 5, 6, 0].filter((d) => dow[d]).map((d) => WEEKDAYS[d]);
  return names.length === 7 ? '' : `${names.join(',')} `;
}

/**
 * The OnCalendar= value(s) equivalent to a cron schedule. Cron's rule
 * "day of month OR day of week" needs two values; a timer accepts several.
 */
export function toOnCalendar(schedule) {
  const months = component(schedule.month, 1, 12, 2);
  const time = `${component(schedule.hour, 0, 23, 2)}:${component(schedule.minute, 0, 59, 2)}:00`;
  const days = component(schedule.dom, 1, 31, 2);
  const everyDom = days === '*';
  const everyDow = weekdayPrefix(schedule.dow) === '';
  if (schedule.domStar || schedule.dowStar || everyDom || everyDow) {
    return [`${weekdayPrefix(schedule.dow)}*-${months}-${days} ${time}`];
  }
  return [`*-${months}-${days} ${time}`, `${weekdayPrefix(schedule.dow)}*-${months}-* ${time}`];
}
