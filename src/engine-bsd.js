// Model of FreeBSD cron's cron_tick() (usr.sbin/cron/cron/cron.c), which
// Apple's cron shares. One tick per real minute. With `dstHandling` on
// (FreeBSD's `-s`, the rc.conf default) the RUN_AT / NOT_UNTIL bookkeeping
// is active; with it off (`-o`, and macOS as launchd starts it) a job runs
// whenever the wall clock matches, so skipped times are lost and repeated
// times run twice.

import { offsetAt } from './zones.js';
import { matchesWall } from './schedule.js';

const HOUR_SECONDS = 3600;

/**
 * @param {{id:string, schedule:object}[]} jobs
 * @param {{hostZone:object, dstHandling:boolean}} env
 * @returns {Map<string, {at:number, nominalWall:number, replayed:boolean}[]>}
 */
export function simulateBsd(jobs, env, fromMs, toMs) {
  const { hostZone, dstHandling } = env;
  const runs = new Map(jobs.map((job) => [job.id, []]));
  const entries = jobs.map((job) => ({ job, runAt: false, notUntil: false, lastrun: 0 }));

  let lastTime = 0;
  let lastGmtoff = 0;
  let diff = 0;
  let difflimit = 0;

  const start = Math.floor(fromMs / 60_000) * 60;
  const end = Math.floor(toMs / 1000);
  for (let targetTime = start; targetTime < end; targetTime += 60) {
    const gmtoff = offsetAt(hostZone, targetTime * 1000);
    const wall = (targetTime + gmtoff) * 1000;

    if (dstHandling && lastTime !== 0 && targetTime > lastTime && gmtoff !== lastGmtoff) {
      diff = gmtoff - lastGmtoff;
      if (diff > 0) {
        // Clock moved forward: mark jobs that have not run in the last hour for an earlier run.
        difflimit = targetTime + diff;
        for (const e of entries) {
          e.notUntil = false;
          if (e.lastrun >= targetTime) e.lastrun = 0;
          e.runAt = e.lastrun < targetTime - HOUR_SECONDS;
        }
      } else {
        // Clock moved back: hold every job until the old zone would have reached its time.
        difflimit = targetTime - diff;
        for (const e of entries) {
          e.notUntil = true;
          e.runAt = false;
        }
      }
    }

    let oldZoneWall = null;
    if (diff !== 0) {
      if (lastTime === 0 || targetTime >= difflimit) {
        diff = 0;
        difflimit = 0;
        for (const e of entries) {
          e.runAt = false;
          e.notUntil = false;
        }
      } else {
        oldZoneWall = (targetTime + gmtoff - diff) * 1000;
      }
    }

    const record = (e, nominalWall, replayed) => {
      e.lastrun = targetTime;
      runs.get(e.job.id).push({ at: targetTime * 1000, nominalWall, replayed });
    };

    for (const e of entries) {
      if (diff !== 0 && (e.runAt || e.notUntil)) {
        if (matchesWall(e.job.schedule, oldZoneWall)) {
          if (e.runAt) {
            e.runAt = false;
            record(e, oldZoneWall, true);
            continue;
          }
          e.notUntil = false;
        } else if (e.notUntil) {
          continue;
        }
      }
      if (matchesWall(e.job.schedule, wall)) {
        e.runAt = false;
        record(e, wall, false);
      }
    }

    lastTime = targetTime;
    lastGmtoff = gmtoff;
  }
  return runs;
}
