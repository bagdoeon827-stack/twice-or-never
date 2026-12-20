// Plain sentences for an incident: what the clock does, and what the chosen
// scheduler does about it. Every sentence is derived from the simulation
// result; nothing here decides behaviour.

import { wallAt, offsetAt } from './zones.js';
import { wallMatchesBetween } from './schedule.js';
import { DAY, formatClock, formatDate, formatDuration, formatOffset, startOfWallDay } from './walltime.js';

function listClocks(walls) {
  const clocks = [...new Set(walls.map(formatClock))];
  if (clocks.length === 1) return clocks[0];
  if (clocks.length <= 4) return `${clocks.slice(0, -1).join(', ')} and ${clocks.at(-1)}`;
  return `${clocks[0]}, ${clocks[1]} ... ${clocks.at(-1)} (${clocks.length} times)`;
}

const plural = (n, one, many) => (n === 1 ? one : many);

function clockAt(zone, instant) {
  return formatClock(wallAt(zone, instant));
}

function stamped(zone, instant) {
  return `${clockAt(zone, instant)} (${formatOffset(offsetAt(zone, instant))})`;
}

function whatHappens(incident, zoneId, hostZoneId) {
  const { event, nominal } = incident;
  const n = nominal.length;
  if (incident.kind === 'gap') {
    const jump = `clocks jump from ${formatClock(event.windowStart)} to ${formatClock(event.windowEnd)}`;
    return `${listClocks(nominal)} ${plural(n, 'does', 'do')} not exist in ${zoneId}: ${jump}.`;
  }
  if (incident.kind === 'overlap') {
    const back = `clocks go back from ${formatClock(event.windowEnd)} to ${formatClock(event.windowStart)}`;
    return `${listClocks(nominal)} ${plural(n, 'happens', 'happen')} twice in ${zoneId}: ${back}.`;
  }
  return `The host clock (${hostZoneId}) goes back ${formatDuration(event.deltaSeconds)}. Until it catches up, cronie only starts jobs that have * in the minute or hour field.`;
}

function gapResult(incident, scheduler, zone, schedule) {
  const { nominal, replays, outcome, event } = incident;
  const n = nominal.length;
  if (outcome === 'cadence-ok') {
    return {
      headline: 'Unaffected',
      result: `The job runs every hour, so the ${plural(n, 'run', `${n} runs`)} written for the skipped ${formatDuration(event.deltaSeconds)} ${plural(n, 'is', 'are')} simply not due. The spacing in real time does not change.`,
    };
  }
  if (outcome === 'skipped') {
    const dayStart = startOfWallDay(nominal[0]);
    const others = wallMatchesBetween(schedule, dayStart, dayStart + DAY).length - n;
    const tail = others === 0 ? ` The job does not run at all on ${formatDate(nominal[0])}.` : '';
    return {
      headline: 'Does not run',
      result: `${scheduler.on} ${plural(n, 'this run does', `these ${n} runs do`)} not happen.${tail}`,
    };
  }
  const where = [...new Set(replays.map((run) => clockAt(zone, run.at)))];
  const at = where.join(' and ');
  let result;
  if (outcome === 'burst' && scheduler.id === 'github') {
    result = `${scheduler.name} advances the skipped ${plural(n, 'run', 'runs')} to ${at}, the next valid time, so the job has an extra run there between its regular ones.`;
  } else if (outcome === 'burst') {
    result = `${scheduler.name} treats this line as a fixed-time job, because neither the minute nor the hour field starts with *. It replays the skipped ${plural(n, 'run', 'runs')} at ${at}, in the same minute as the regular run.`;
  } else if (scheduler.id === 'freebsd') {
    result = `${scheduler.on} it runs at ${at}: the moment the old clock would have shown ${formatClock(replays[0].nominalWall)}.`;
  } else if (scheduler.id === 'github') {
    result = `${scheduler.name} advances it to ${at}, the next valid time.`;
  } else {
    result = `${scheduler.on} it runs at ${at}, right after the jump.`;
  }
  if (outcome === 'shifted' && replays.length < n) {
    result += ` It runs ${replays.length === 1 ? 'once' : `${replays.length} times`} for the ${n} skipped times.`;
  }
  if (outcome === 'shifted' && incident.collides) {
    result += ' A regular run is due in the same minute, so the command starts twice within seconds.';
  }
  if (outcome === 'shifted' && incident.merged) {
    result += ' A regular run is due at that time too. The documentation does not say whether that makes one run or two.';
  }
  const extra = scheduler.id === 'github' ? `Extra run at ${at}` : `Runs twice at ${at}`;
  return { headline: outcome === 'burst' ? extra : `Runs at ${at} instead`, result };
}

function overlapResult(incident, scheduler, zone) {
  const { nominal, firstPass, secondPass, outcome, event } = incident;
  const n = nominal.length;
  const apart = formatDuration(event.deltaSeconds);
  switch (outcome) {
    case 'cadence-ok':
      return { headline: 'Unaffected', result: 'The job runs every hour and runs in both passes of the repeated time, so the spacing in real time does not change.' };
    case 'doubled': {
      if (n === 1 && firstPass.length === 1 && secondPass.length === 1) {
        return {
          headline: 'Runs twice',
          result: `${scheduler.on} it runs twice: at ${stamped(zone, firstPass[0].at)} and again at ${stamped(zone, secondPass[0].at)}, ${apart} later.`,
        };
      }
      const total = firstPass.length + secondPass.length;
      return { headline: 'Runs twice', result: `${scheduler.on} it runs in both passes, ${apart} apart: ${total} runs for ${n} written ${plural(n, 'time', 'times')}.` };
    }
    case 'once': {
      const inFirst = firstPass.length > 0;
      const ran = inFirst ? firstPass : secondPass;
      const which = inFirst ? 'first' : 'second';
      const count = ran.length === 1 ? 'once' : `${ran.length} times`;
      return {
        headline: 'Runs once',
        result: `${scheduler.on} it runs ${count}, in the ${which} pass (${formatOffset(offsetAt(zone, ran[0].at))}). It is not repeated in the ${inFirst ? 'second' : 'first'} pass.`,
      };
    }
    case 'cadence-hole': {
      const { silence } = incident;
      const width = formatDuration(silence.width / 1000);
      return {
        headline: `No run for ${width}`,
        result: `${scheduler.on} each of these times runs once, not in both passes. No run starts between ${stamped(zone, silence.from)} and ${stamped(zone, silence.to)}: ${width} of real time without a run.`,
      };
    }
    case 'unknown':
      return {
        headline: 'Not documented',
        result: `The ${scheduler.name} documentation describes the skipped hour only. It does not say whether a repeated time runs once or twice, so plan for both.`,
      };
    default:
      return { headline: 'Does not run', result: `${scheduler.on} ${plural(n, 'this run does', 'these runs do')} not happen.` };
  }
}

/**
 * @returns {{date:string, headline:string, what:string, result:string}}
 */
export function explainIncident(incident, jobResult, result) {
  const zone = result.zones.get(jobResult.zoneId);
  const what = whatHappens(incident, jobResult.zoneId, result.hostZoneId);
  let detail;
  if (incident.kind === 'gap') detail = gapResult(incident, result.scheduler, zone, jobResult.job.schedule);
  else if (incident.kind === 'overlap') detail = overlapResult(incident, result.scheduler, zone);
  else {
    const due = incident.missingAt.map((at) => `${clockAt(zone, at)} ${jobResult.zoneId}`).join(', ');
    detail = {
      headline: 'Not started',
      result: `This job is due at ${due}, inside that window, and its minute and hour fields are fixed, so cronie does not start it.`,
    };
  }
  const dateWall = incident.kind === 'host-change' ? incident.event.windowStart : incident.nominal[0];
  return { date: formatDate(dateWall), what, ...detail };
}

/** The visual family of an outcome: which mark and colour it gets. */
export function outcomeKind(outcome) {
  switch (outcome) {
    case 'skipped':
    case 'suppressed':
      return 'never';
    case 'doubled':
      return 'twice';
    case 'shifted':
    case 'burst':
      return 'moved';
    case 'once':
      return 'once';
    case 'cadence-hole':
      return 'silence';
    case 'unknown':
      return 'unknown';
    default:
      return 'safe';
  }
}

/** One word per outcome, for the cross-scheduler comparison. */
export function outcomeWord(incident, zone) {
  if (!incident) return 'no change';
  switch (incident.outcome) {
    case 'skipped':
      return 'does not run';
    case 'shifted':
      return `runs at ${clockAt(zone, incident.replays[0].at)}`;
    case 'burst':
      return `extra run at ${clockAt(zone, incident.replays[0].at)}`;
    case 'doubled':
      return 'runs twice';
    case 'once':
      return 'runs once';
    case 'cadence-hole':
      return `no run for ${formatDuration(incident.silence.width / 1000)}`;
    case 'unknown':
      return 'not documented';
    case 'suppressed':
      return 'not started';
    default:
      return 'unaffected';
  }
}
