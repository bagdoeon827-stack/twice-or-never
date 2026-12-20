// Model of the main loop shared by cronie and Debian cron (both carry the
// time-skip algorithm that came from OpenBSD). It is a line-by-line port of
// the loop in cronie src/cron.c (main, find_jobs, set_time, cron_sleep) and of
// Debian's debian/patches/features/Better-timeskip-handling.patch, run against
// a simulated clock.
//
// Vocabulary kept from the C source: clockTime, virtualTime and timeRunning
// are minutes of local wall time; GMToff is the host's UTC offset in seconds.

import { offsetAt, wallAt } from './zones.js';
import { matchesWall } from './schedule.js';

const THREE_HOURS = 180;

function isWildcard(schedule) {
  return schedule.minuteStar || schedule.hourStar;
}

/**
 * @param {{id:string, schedule:object, zone:object|null}[]} jobs `zone` is the
 *   job's CRON_TZ zone, or null to follow the host clock.
 * @param {{hostZone:object, flavour:'cronie'|'debian'}} env
 * @returns {Map<string, {at:number, nominalWall:number, replayed:boolean}[]>}
 */
export function simulateIsc(jobs, env, fromMs, toMs) {
  const { hostZone, flavour } = env;
  const runs = new Map(jobs.map((job) => [job.id, []]));
  let now = Math.floor(fromMs / 60_000) * 60;
  const endSeconds = Math.floor(toMs / 1000);

  let GMToff = 0;
  let clockTime = 0;
  const setTime = () => {
    GMToff = offsetAt(hostZone, now * 1000);
    clockTime = Math.floor((now + GMToff) / 60);
  };
  const sleep = (seconds) => {
    now += seconds;
  };

  let queue = [];
  const jobAdd = (job, nominalWall, replayed) => {
    if (!queue.some((queued) => queued.job === job)) queue.push({ job, nominalWall, replayed });
  };
  const jobRunqueue = () => {
    const count = queue.length;
    for (const { job, nominalWall, replayed } of queue) {
      if (now * 1000 >= fromMs && now * 1000 < toMs) runs.get(job.id).push({ at: now * 1000, nominalWall, replayed });
    }
    queue = [];
    return count;
  };

  const findJobs = (vtime, doWild, doNonWild, vGMToff, replayed) => {
    for (const job of jobs) {
      const virtualSecond = vtime * 60;
      const ownZone = flavour === 'cronie' ? job.zone : null;
      const wall = ownZone ? wallAt(ownZone, (virtualSecond - vGMToff) * 1000) : virtualSecond * 1000;
      if (!matchesWall(job.schedule, wall)) continue;
      // cronie: jobs with their own CRON_TZ are left out while the host clock is being replayed.
      if (ownZone && vGMToff !== GMToff) continue;
      const wild = isWildcard(job.schedule);
      if ((doNonWild && !wild) || (doWild && wild)) jobAdd(job, wall, replayed);
    }
  };

  // Returns false when the target minute is already past or too far away;
  // the real daemon then goes straight back to reading the clock.
  const cronSleep = (target) => {
    let wait = target * 60 - (now + GMToff);
    if (wait === 0 && flavour === 'cronie') wait = 1;
    if (wait <= 0 || wait >= 65) return false;
    sleep(wait);
    return true;
  };

  const classify = (timeDiff) => {
    if (flavour === 'cronie') {
      if (timeDiff > THREE_HOURS || timeDiff < -THREE_HOURS) return 'large';
    } else if (timeDiff > THREE_HOURS || timeDiff <= -THREE_HOURS) {
      return 'large';
    }
    if (timeDiff > 5) return 'medium';
    if (timeDiff > 0) return 'small';
    return 'negative';
  };

  setTime();
  let timeRunning = clockTime;
  let virtualTime = clockTime;
  let oldGMToff = GMToff;

  while (now < endSeconds) {
    do {
      const slept = cronSleep(timeRunning + 1);
      setTime();
      if (!slept && clockTime === timeRunning) sleep(1);
    } while (clockTime === timeRunning && now < endSeconds);
    timeRunning = clockTime;
    const timeDiff = timeRunning - virtualTime;

    if (timeDiff === 1) {
      virtualTime = timeRunning;
      oldGMToff = GMToff;
      findJobs(virtualTime, true, true, oldGMToff, false);
    } else {
      switch (classify(timeDiff)) {
        case 'small':
          do {
            if (jobRunqueue()) sleep(10);
            virtualTime += 1;
            if (virtualTime >= timeRunning) oldGMToff = GMToff;
            findJobs(virtualTime, true, true, oldGMToff, virtualTime < timeRunning);
          } while (virtualTime < timeRunning);
          break;
        case 'medium':
          // Clock moved forward (daylight saving starts): wildcard jobs run for
          // the current minute, fixed-time jobs are replayed for each skipped minute.
          findJobs(timeRunning, true, false, GMToff, false);
          do {
            if (jobRunqueue()) sleep(10);
            virtualTime += 1;
            if (virtualTime >= timeRunning) oldGMToff = GMToff;
            findJobs(virtualTime, false, true, oldGMToff, virtualTime < timeRunning);
            setTime();
          } while (virtualTime < timeRunning && clockTime === timeRunning);
          break;
        case 'negative':
          // Clock moved back (daylight saving ends): only wildcard jobs run
          // until the wall clock passes the point it had already reached.
          findJobs(timeRunning, true, false, GMToff, false);
          break;
        default:
          virtualTime = timeRunning;
          oldGMToff = GMToff;
          findJobs(timeRunning, true, true, GMToff, false);
      }
    }
    jobRunqueue();
  }
  return runs;
}
