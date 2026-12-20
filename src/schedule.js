// Questions about a parsed calendar schedule, asked in wall-clock terms.

import { MINUTE, HOUR, DAY, wallFields, startOfWallDay } from './walltime.js';

/**
 * The day-of-month / day-of-week rule shared by the cron family:
 * if either field counts as "any day", both must match; otherwise one is enough.
 */
export function dayMatches(schedule, fields) {
  const dom = schedule.dom[fields.day];
  const dow = schedule.dow[fields.weekday];
  return schedule.domStar || schedule.dowStar ? dom && dow : dom || dow;
}

export function matchesWall(schedule, wallMs) {
  const f = wallFields(wallMs);
  return schedule.minute[f.minute] && schedule.hour[f.hour] && schedule.month[f.month] && dayMatches(schedule, f);
}

/** First matching wall minute strictly after `afterWall`, or null past `limitWall`. */
export function nextWallMatch(schedule, afterWall, limitWall) {
  let t = Math.floor(afterWall / MINUTE) * MINUTE + MINUTE;
  while (t <= limitWall) {
    const f = wallFields(t);
    if (!schedule.month[f.month] || !dayMatches(schedule, f)) {
      t = startOfWallDay(t) + DAY;
    } else if (!schedule.hour[f.hour]) {
      t = Math.floor(t / HOUR) * HOUR + HOUR;
    } else if (!schedule.minute[f.minute]) {
      t += MINUTE;
    } else {
      return t;
    }
  }
  return null;
}

/** Matching wall minutes with fromWall <= t < toWall. */
export function wallMatchesBetween(schedule, fromWall, toWall) {
  const matches = [];
  let t = nextWallMatch(schedule, fromWall - MINUTE, toWall - 1);
  while (t !== null && t < toWall) {
    matches.push(t);
    t = nextWallMatch(schedule, t, toWall - 1);
  }
  return matches;
}

const count = (flags) => flags.reduce((n, on) => n + (on ? 1 : 0), 0);

/** True when the hour field covers all 24 hours, however it was written. */
export function runsEveryHour(schedule) {
  return count(schedule.hour) === 24;
}

/** Distinct times of day the schedule can fire at, as minutes after midnight. */
export function timesOfDay(schedule) {
  const times = [];
  for (let hour = 0; hour < 24; hour += 1) {
    if (!schedule.hour[hour]) continue;
    for (let minute = 0; minute < 60; minute += 1) {
      if (schedule.minute[minute]) times.push(hour * 60 + minute);
    }
  }
  return times;
}

export function timesOfDayCount(schedule) {
  return count(schedule.hour) * count(schedule.minute);
}

/** True when the schedule restricts which days it runs on. */
export function restrictsDays(schedule) {
  return count(schedule.dom.slice(1)) < 31 || count(schedule.dow) < 7 || count(schedule.month.slice(1)) < 12;
}
