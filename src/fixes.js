// Proposes rewrites for a job with incidents. A proposal is only returned
// after it has been analysed again and came back with no incidents at all,
// and each one states what it changes about when the job runs.

import { analyze } from './analyze.js';
import { parseSchedule } from './cron-parse.js';
import { toOnCalendar } from './engine-systemd.js';
import { runsEveryHour, restrictsDays, timesOfDay } from './schedule.js';
import { formatOffset, formatShortDate } from './walltime.js';
import { wallAt } from './zones.js';

const HOUR_SHIFTS = [1, 2, 3, -1, -2, -3];
const pad = (n) => String(n).padStart(2, '0');
const clock = (minutes) => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;

// "3", "1,3", "3-5": the shortest plain way to write a set of hours.
function writeHours(hours) {
  const sorted = [...hours].sort((a, b) => a - b);
  const parts = [];
  for (let i = 0; i < sorted.length; ) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j += 1;
    if (j - i >= 2) parts.push(`${sorted[i]}-${sorted[j]}`);
    else for (let k = i; k <= j; k += 1) parts.push(String(sorted[k]));
    i = j + 1;
  }
  return parts.join(',');
}

function hoursOf(schedule) {
  return schedule.hour.flatMap((on, hour) => (on ? [hour] : []));
}

function withHourField(schedule, hourText) {
  const fields = [...schedule.fieldTexts];
  fields[1] = hourText;
  return fields.join(' ');
}

function jobLine(job, expression) {
  return [expression, job.user, job.command].filter(Boolean).join(' ');
}

// The rewritten schedule in the form the scheduler is configured with.
function configLines(scheduler, job, expression, schedule) {
  switch (scheduler.id) {
    case 'kubernetes':
      return [`schedule: "${expression}"`];
    case 'github':
      return [`- cron: '${expression}'`];
    case 'systemd':
      return toOnCalendar(schedule).map((value) => `OnCalendar=${value}`);
    default:
      return [jobLine(job, expression)];
  }
}

function recheck(text, jobResult, result, clockId) {
  const again = analyze({
    text,
    schedulerId: result.scheduler.id,
    zoneId: result.zoneId,
    clock: clockId,
    period: result.period,
    userColumn: Boolean(jobResult.job.user),
  });
  const job = again.jobs.at(-1);
  if (!job || again.lines.some((line) => line.type === 'error')) return null;
  const zone = again.zones.get(again.hostZoneId);
  return {
    clean: job.incidents.length === 0,
    clockZoneId: again.hostZoneId,
    changesChecked: again.events.length,
    dates: again.events.map((event) => formatShortDate(wallAt(zone, event.at))),
  };
}

function ownZonePrefix(jobResult) {
  return jobResult.ownZone ? `CRON_TZ=${jobResult.job.cronTz}\n` : '';
}

function moveHours(jobResult, result) {
  const { job } = jobResult;
  const hours = hoursOf(job.schedule);
  if (hours.length === 24) return [];
  const found = [];
  for (const direction of [1, -1]) {
    for (const shift of HOUR_SHIFTS.filter((k) => Math.sign(k) === direction)) {
      const moved = hours.map((hour) => hour + shift);
      if (moved.some((hour) => hour < 0 || hour > 23)) continue;
      const expression = withHourField(job.schedule, writeHours(moved));
      const check = recheck(ownZonePrefix(jobResult) + jobLine(job, expression), jobResult, result, result.clock);
      if (!check?.clean) continue;
      const { schedule } = parseSchedule(expression, result.scheduler.dialect);
      const n = Math.abs(shift);
      const sample = timesOfDay(job.schedule)[0];
      found.push({
        id: direction > 0 ? 'later' : 'earlier',
        title: `Move it ${n} ${n === 1 ? 'hour' : 'hours'} ${direction > 0 ? 'later' : 'earlier'}`,
        lines: configLines(result.scheduler, job, expression, schedule),
        tradeoff: `Every run moves by ${n} ${n === 1 ? 'hour' : 'hours'}, all year: ${clock(sample)} becomes ${clock(sample + shift * 60)}. Nothing else changes.`,
        check,
      });
      break;
    }
  }
  return found;
}

function utcLines(scheduler, job, expression, schedule) {
  switch (scheduler.id) {
    case 'cronie':
      return ['CRON_TZ=UTC', jobLine(job, expression)];
    case 'kubernetes':
      return ['timeZone: "Etc/UTC"', `schedule: "${expression}"`];
    case 'systemd':
      return toOnCalendar(schedule).map((value) => `OnCalendar=${value} UTC`);
    case 'github':
      return [`- cron: '${expression}'`];
    default:
      return null;
  }
}

function pinToUtc(jobResult, result) {
  const { job } = jobResult;
  const { scheduler } = result;
  if (jobResult.ownZone || result.clock !== 'zone') return [];
  if (!['cronie', 'kubernetes', 'systemd', 'github'].includes(scheduler.id)) return [];

  const zone = result.zones.get(jobResult.zoneId);
  const offsets = [zone.baseOffset, ...zone.transitions.map((t) => t.after)];
  const standard = Math.min(...offsets);
  const other = Math.max(...offsets);
  if (standard % 3600 !== 0) return [];
  const shift = -standard / 3600;
  const moved = hoursOf(job.schedule).map((hour) => hour + shift);
  const crossesMidnight = moved.some((hour) => hour < 0 || hour > 23);
  if (crossesMidnight && restrictsDays(job.schedule)) return [];

  const everyHour = runsEveryHour(job.schedule);
  const hourText = everyHour ? job.schedule.fieldTexts[1] : writeHours(moved.map((hour) => (hour + 24) % 24));
  const expression = withHourField(job.schedule, hourText);
  const { schedule } = parseSchedule(expression, scheduler.dialect);
  const lines = utcLines(scheduler, job, expression, schedule);
  const checkText = scheduler.id === 'cronie' ? lines.join('\n') : expression;
  const check = recheck(checkText, jobResult, result, scheduler.id === 'cronie' ? 'zone' : 'utc');
  if (!check?.clean) return [];

  const sample = timesOfDay(job.schedule)[0];
  const utcSample = (((sample + shift * 60) % 1440) + 1440) % 1440;
  const drifted = (((sample + (other - standard) / 60) % 1440) + 1440) % 1440;
  const tradeoff = everyHour
    ? 'The times of day stay the same and the job keeps its spacing in real time through both clock changes.'
    : `Fixed at ${clock(utcSample)} UTC. In ${jobResult.zoneId} that is ${clock(sample)} while the offset is ${formatOffset(standard)} and ${clock(drifted)} while it is ${formatOffset(other)}: the local time moves twice a year.`;
  const cautions = {
    cronie: 'CRON_TZ applies to every line below it. Put these two lines at the end of the file, or set CRON_TZ back afterwards.',
    github: 'Remove the timezone key from this schedule entry. Without it GitHub reads the expression in UTC.',
  };
  return [{ id: 'utc', title: 'Pin it to UTC', lines, tradeoff, caution: cautions[scheduler.id] ?? null, check }];
}

// cronie and Debian cron decide "fixed-time or wildcard" from how the field is
// written. A job that runs every hour but spells the hours out is replayed and
// suppressed like a nightly job; writing the hour as * avoids that.
function starHour(jobResult, result) {
  const { job } = jobResult;
  if (!['cronie', 'debian'].includes(result.scheduler.id)) return [];
  if (!runsEveryHour(job.schedule) || job.schedule.hourStar || job.schedule.minuteStar) return [];
  const line = jobLine(job, withHourField(job.schedule, '*'));
  const check = recheck(ownZonePrefix(jobResult) + line, jobResult, result, result.clock);
  if (!check?.clean) return [];
  return [
    {
      id: 'star-hour',
      title: 'Write the hour field as *',
      lines: [line],
      tradeoff: `The job runs at the same times as before. ${result.scheduler.name} then handles it as a wildcard job: nothing is replayed after the jump and it runs in both passes when clocks go back.`,
      check,
    },
  ];
}

/**
 * @returns {{id:string, title:string, lines:string[], tradeoff:string,
 *   caution?:string|null, check:{clean:boolean, changesChecked:number, dates:string[]}}[]}
 */
export function suggestFixes(jobResult, result) {
  if (!jobResult.analysable || !['medium', 'high'].includes(jobResult.severity)) return [];
  return [...starHour(jobResult, result), ...moveHours(jobResult, result), ...pinToUtc(jobResult, result)];
}
