// The drift view: a schedule read on one clock (often UTC), seen from the
// zone where the team lives. When the team's clocks change and the
// schedule's do not, the job moves by an hour in local time.

import { offsetAt } from './zones.js';
import { timesOfDay, timesOfDayCount } from './schedule.js';

const MAX_TIMES = 6;
const DAY_MINUTES = 1440;
const pad = (n) => String(n).padStart(2, '0');

function localLabel(minutesOfDay, shiftMinutes) {
  const shifted = minutesOfDay + shiftMinutes;
  const dayOffset = Math.floor(shifted / DAY_MINUTES);
  const inDay = ((shifted % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES;
  const clock = `${pad(Math.floor(inDay / 60))}:${pad(inDay % 60)}`;
  if (dayOffset === 0) return clock;
  return `${clock} ${dayOffset > 0 ? 'next day' : 'previous day'}`;
}

/**
 * @returns {null | {scheduleZoneId:string, teamZoneId:string,
 *   segments:{fromMs:number, toMs:number, shiftSeconds:number, localTimes:string[]}[]}}
 *   null when the job is already on the team's clock, runs too often for a
 *   time of day to mean anything, or never moves.
 */
export function driftFor(jobResult, result) {
  const { schedule } = jobResult.job;
  if (!jobResult.analysable || jobResult.zoneId === result.zoneId) return null;
  if (timesOfDayCount(schedule) > MAX_TIMES) return null;

  const team = result.zones.get(result.zoneId);
  const own = result.zones.get(jobResult.zoneId);
  const { fromMs, toMs } = result.period;
  const cuts = [...team.transitions, ...own.transitions]
    .map((t) => t.at)
    .filter((at) => at > fromMs && at < toMs)
    .sort((a, b) => a - b);

  const segments = [];
  let start = fromMs;
  for (const end of [...cuts, toMs]) {
    const shiftSeconds = offsetAt(team, start) - offsetAt(own, start);
    const last = segments.at(-1);
    if (last && last.shiftSeconds === shiftSeconds) last.toMs = end;
    else segments.push({ fromMs: start, toMs: end, shiftSeconds });
    start = end;
  }
  if (segments.length < 2) return null;

  const times = timesOfDay(schedule);
  for (const segment of segments) {
    segment.localTimes = times.map((minutes) => localLabel(minutes, segment.shiftSeconds / 60));
  }
  return { scheduleZoneId: jobResult.zoneId, teamZoneId: result.zoneId, segments };
}
