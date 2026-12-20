// Port of SpecSchedule.Next() from robfig/cron v3.0.1 (spec.go), the library
// Kubernetes uses to compute CronJob schedule times. The port keeps the
// control flow of the Go function, and reproduces the parts of Go's time
// package it depends on (time.Date, Time.Add, Time.AddDate) on top of the
// zone snapshot from src/zones.js.

import { offsetAt } from './zones.js';

// The period of constant offset that contains `unix`, as Go's Location.lookup returns it.
function lookup(zone, unix) {
  let offset = zone.baseOffset;
  let start = -Infinity;
  let end = Infinity;
  for (const t of zone.transitions) {
    const at = t.at / 1000;
    if (at > unix) {
      end = at;
      break;
    }
    offset = t.after;
    start = at;
  }
  return { offset, start, end };
}

// time.Date(): a wall reading that does not exist, or exists twice, resolves
// the way the Go standard library resolves it.
function goDate(zone, year, month, day, hour, minute, second) {
  let unix = Date.UTC(year, month - 1, day, hour, minute, second) / 1000;
  const { offset, start, end } = lookup(zone, unix);
  if (offset !== 0) {
    const utc = unix - offset;
    const chosen = utc < start || utc >= end ? lookup(zone, utc).offset : offset;
    unix -= chosen;
  }
  return unix;
}

function fieldsAt(zone, unix) {
  const d = new Date((unix + offsetAt(zone, unix * 1000)) * 1000);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
    second: d.getUTCSeconds(),
    weekday: d.getUTCDay(),
  };
}

function dayMatches(schedule, f) {
  const dom = schedule.dom[f.day];
  const dow = schedule.dow[f.weekday];
  return schedule.domStar || schedule.dowStar ? dom && dow : dom || dow;
}

/**
 * The next activation strictly after `afterUnix` (seconds), or null when
 * none exists within five years, as in the Go function.
 */
export function robfigNext(schedule, zone, afterUnix) {
  let t = afterUnix + 1;
  let added = false;
  const yearLimit = fieldsAt(zone, t).year + 5;

  wrap: for (;;) {
    let f = fieldsAt(zone, t);
    if (f.year > yearLimit) return null;

    while (!schedule.month[f.month]) {
      if (!added) {
        added = true;
        t = goDate(zone, f.year, f.month, 1, 0, 0, 0);
        f = fieldsAt(zone, t);
      }
      t = goDate(zone, f.year, f.month + 1, f.day, f.hour, f.minute, f.second);
      f = fieldsAt(zone, t);
      if (f.month === 1) continue wrap;
    }

    while (!dayMatches(schedule, f)) {
      if (!added) {
        added = true;
        t = goDate(zone, f.year, f.month, f.day, 0, 0, 0);
        f = fieldsAt(zone, t);
      }
      t = goDate(zone, f.year, f.month, f.day + 1, f.hour, f.minute, f.second);
      f = fieldsAt(zone, t);
      // "Notice if the hour is no longer midnight due to DST."
      if (f.hour !== 0) {
        t += (f.hour > 12 ? 24 - f.hour : -f.hour) * 3600;
        f = fieldsAt(zone, t);
      }
      if (f.day === 1) continue wrap;
    }

    while (!schedule.hour[f.hour]) {
      if (!added) {
        added = true;
        t = goDate(zone, f.year, f.month, f.day, f.hour, 0, 0);
      }
      t += 3600;
      f = fieldsAt(zone, t);
      if (f.hour === 0) continue wrap;
    }

    while (!schedule.minute[f.minute]) {
      if (!added) {
        added = true;
        t = Math.floor(t / 60) * 60;
      }
      t += 60;
      f = fieldsAt(zone, t);
      if (f.minute === 0) continue wrap;
    }

    // The standard five-field parser fixes the seconds field to 0.
    if (f.second !== 0) {
      added = true;
      t += 60 - f.second;
      continue;
    }
    return t;
  }
}

/**
 * @param {{id:string, schedule:object, zone:object}[]} jobs
 * @returns {Map<string, {at:number, nominalWall:number, replayed:boolean}[]>}
 */
export function simulateRobfig(jobs, env, fromMs, toMs) {
  const runs = new Map();
  for (const job of jobs) {
    const list = [];
    const zone = job.zone ?? env.hostZone;
    let t = robfigNext(job.schedule, zone, Math.floor(fromMs / 1000) - 1);
    while (t !== null && t * 1000 < toMs) {
      list.push({ at: t * 1000, nominalWall: (t + offsetAt(zone, t * 1000)) * 1000, replayed: false });
      t = robfigNext(job.schedule, zone, t);
    }
    runs.set(job.id, list);
  }
  return runs;
}
