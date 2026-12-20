// Turns a pasted crontab, a scheduler and a time zone into verdicts.
// For every clock change in the period it simulates the scheduler around the
// change and compares what ran with what the crontab line says.

import { parseCrontab } from './crontab.js';
import { schedulerById } from './schedulers.js';
import { loadZone, fixedZone, describeTransition, wallAt, offsetAt } from './zones.js';
import { matchesWall, wallMatchesBetween, runsEveryHour } from './schedule.js';
import { MINUTE, HOUR, DAY } from './walltime.js';

const PAD = 3 * HOUR;
const SEVERITY_ORDER = ['none', 'low', 'medium', 'high'];
const OUTCOME_SEVERITY = {
  skipped: 'high',
  doubled: 'high',
  suppressed: 'high',
  shifted: 'medium',
  burst: 'medium',
  'cadence-hole': 'medium',
  unknown: 'medium',
  once: 'low',
  'cadence-ok': 'none',
};

// Scanning a zone through Intl costs about a thousand offset lookups, and the
// same zone and period are analysed again for comparisons and fix re-checks.
const zoneCache = new Map();
function cachedZone(id, period) {
  if (id === 'UTC') return fixedZone('UTC');
  const key = `${id}|${period.fromMs}|${period.toMs}`;
  if (!zoneCache.has(key)) zoneCache.set(key, loadZone(id, period.fromMs - 2 * DAY, period.toMs + 2 * DAY));
  return zoneCache.get(key);
}

const worst = (a, b) => (SEVERITY_ORDER.indexOf(a) >= SEVERITY_ORDER.indexOf(b) ? a : b);

function isWildcardJob(schedule) {
  return schedule.minuteStar || schedule.hourStar;
}

// Which evidence entry (src/evidence.js) backs an incident.
function ruleFor(scheduler, kind, schedule) {
  const direction = kind === 'gap' ? 'forward' : 'backward';
  switch (scheduler.id) {
    case 'cronie':
    case 'debian':
      if (kind === 'host-change') return 'cronie.crontz-host';
      return `${scheduler.id}.${direction}-${isWildcardJob(schedule) ? 'wildcard' : 'fixed'}`;
    case 'freebsd':
      return `freebsd.${direction}`;
    case 'macos':
      return 'macos.wall-clock';
    case 'kubernetes':
      return `kubernetes.${direction}`;
    case 'systemd':
      return `systemd.${direction}`;
    default:
      return `github.${direction}`;
  }
}

function largestSilence(runs, fromMs, toMs) {
  const inside = runs.filter((run) => run.at >= fromMs - PAD && run.at < toMs + PAD);
  let widest = null;
  for (let i = 1; i < inside.length; i += 1) {
    const width = inside[i].at - inside[i - 1].at;
    if (!widest || width > widest.width) widest = { from: inside[i - 1].at, to: inside[i].at, width };
  }
  return widest;
}

function gapIncident(entry, event, runs) {
  const nominal = wallMatchesBetween(entry.job.schedule, event.windowStart, event.windowEnd);
  if (nominal.length === 0) return null;
  const replays = runs.filter((run) => run.replayed && run.nominalWall >= event.windowStart && run.nominalWall < event.windowEnd);
  const merged = replays.length > 0 && replays.every((replay) => replay.merged);
  const collides = !merged && replays.some((replay) => runs.some((run) => !run.replayed && Math.abs(run.at - replay.at) < MINUTE));
  const everyHour = runsEveryHour(entry.job.schedule);
  let outcome;
  if (everyHour) outcome = replays.length === 0 || merged ? 'cadence-ok' : 'burst';
  else outcome = replays.length === 0 ? 'skipped' : 'shifted';
  return { kind: 'gap', nominal, outcome, replays, collides, merged };
}

function overlapIncident(entry, event, runs) {
  const nominal = wallMatchesBetween(entry.job.schedule, event.windowStart, event.windowEnd);
  if (nominal.length === 0) return null;
  const span = Math.abs(event.deltaSeconds) * 1000;
  const inNominal = (run) => nominal.includes(Math.floor(wallAt(entry.zone, run.at) / MINUTE) * MINUTE);
  const firstPass = runs.filter((run) => run.at >= event.at - span && run.at < event.at && inNominal(run));
  const secondPass = runs.filter((run) => run.at >= event.at && run.at < event.at + span && inNominal(run));
  const undocumented = secondPass.some((run) => run.undocumented);
  const everyHour = runsEveryHour(entry.job.schedule);
  let outcome;
  if (undocumented) outcome = 'unknown';
  else if (everyHour) outcome = firstPass.length === nominal.length && secondPass.length === nominal.length ? 'cadence-ok' : 'cadence-hole';
  else if (firstPass.length > 0 && secondPass.length > 0) outcome = 'doubled';
  else if (firstPass.length + secondPass.length > 0) outcome = 'once';
  else outcome = 'skipped';
  const silence = outcome === 'cadence-hole' ? largestSilence(runs, event.at - span, event.at + span) : null;
  return { kind: 'overlap', nominal, outcome, firstPass, secondPass, silence };
}

// A job with its own CRON_TZ on a host whose clock changes: find runs the
// scheduler leaves out although the job's own zone had no change.
function hostChangeIncident(entry, event, runs) {
  const span = Math.abs(event.deltaSeconds) * 1000;
  const ran = new Set(runs.map((run) => Math.floor(run.at / MINUTE)));
  const missing = [];
  for (let at = event.at - 5 * MINUTE; at < event.at + span + 5 * MINUTE; at += MINUTE) {
    if (matchesWall(entry.job.schedule, wallAt(entry.zone, at)) && !ran.has(at / MINUTE)) missing.push(at);
  }
  if (missing.length === 0) return null;
  return { kind: 'host-change', nominal: missing.map((at) => wallAt(entry.zone, at)), missingAt: missing, outcome: 'suppressed' };
}

function buildEntries(jobs, scheduler, hostZone, zoneFor) {
  return jobs.map((job) => {
    const own = job.cronTz && scheduler.cronTz === 'honoured' ? zoneFor(job.cronTz) : null;
    const analysable = job.schedule.kind === 'calendar' && !job.schedule.randomized;
    return { job, zone: own ?? hostZone, ownZone: own, analysable };
  });
}

/**
 * @param {{text:string, schedulerId:string, zoneId:string, clock:'zone'|'utc',
 *   period:{fromMs:number,toMs:number}, userColumn:boolean}} input
 */
export function analyze(input) {
  const { text, zoneId, clock, period } = input;
  const scheduler = schedulerById(input.schedulerId);
  const parsed = parseCrontab(text, scheduler, { userColumn: input.userColumn });

  const zones = new Map();
  const zoneFor = (id) => {
    if (!zones.has(id)) zones.set(id, cachedZone(id, period));
    return zones.get(id);
  };
  const teamZone = zoneFor(zoneId);
  const hostZone = clock === 'utc' ? zoneFor('UTC') : teamZone;
  const entries = buildEntries(parsed.jobs, scheduler, hostZone, zoneFor);
  const analysable = entries.filter((entry) => entry.analysable);

  const inPeriod = (t) => t.at >= period.fromMs && t.at < period.toMs;
  const eventsOf = (zone) => zone.transitions.filter(inPeriod).map((t) => ({ zoneId: zone.id, ...describeTransition(t) }));
  const involved = [...new Set([hostZone, ...analysable.map((entry) => entry.zone)])];
  const events = involved.flatMap(eventsOf).sort((a, b) => a.at - b.at);

  const incidentsByJob = new Map(entries.map((entry) => [entry.job.id, []]));
  const simJobs = analysable.map((entry) => ({ id: entry.job.id, schedule: entry.job.schedule, zone: entry.ownZone }));

  for (const event of events) {
    const span = Math.abs(event.deltaSeconds) * 1000;
    const runsByJob = scheduler.simulate(simJobs, { hostZone }, event.at - span - PAD, event.at + span + PAD);
    for (const entry of analysable) {
      const runs = runsByJob.get(entry.job.id);
      let found = null;
      if (event.zoneId === entry.zone.id) {
        found = event.direction === 'forward' ? gapIncident(entry, event, runs) : overlapIncident(entry, event, runs);
      } else if (entry.ownZone && event.zoneId === hostZone.id) {
        found = hostChangeIncident(entry, event, runs);
      }
      if (!found) continue;
      incidentsByJob.get(entry.job.id).push({
        id: `${entry.job.id}@${event.at}`,
        jobId: entry.job.id,
        event,
        ...found,
        severity: OUTCOME_SEVERITY[found.outcome],
        ruleId: ruleFor(scheduler, found.kind, entry.job.schedule),
      });
    }
  }

  const jobs = entries.map((entry) => {
    const all = incidentsByJob.get(entry.job.id);
    const incidents = all.filter((incident) => incident.severity !== 'none');
    const unaffected = all.filter((incident) => incident.severity === 'none');
    const severity = incidents.reduce((level, incident) => worst(level, incident.severity), 'none');
    return {
      job: entry.job,
      zoneId: entry.zone.id,
      ownZone: Boolean(entry.ownZone),
      analysable: entry.analysable,
      incidents,
      unaffected,
      severity,
      baseOffset: offsetAt(entry.zone, period.fromMs),
    };
  });

  return {
    scheduler,
    zoneId,
    clock,
    period,
    hostZoneId: hostZone.id,
    lines: parsed.lines,
    jobs,
    events,
    teamEvents: eventsOf(teamZone),
    zones,
  };
}

/** Totals for the headline. */
export function summarize(result) {
  const counts = { jobs: result.jobs.length, high: 0, medium: 0, low: 0, none: 0, unchecked: 0, incidents: 0, errors: 0 };
  for (const job of result.jobs) {
    counts[job.analysable ? job.severity : 'unchecked'] += 1;
    counts.incidents += job.incidents.length;
  }
  counts.errors = result.lines.filter((line) => line.type === 'error').length;
  return counts;
}
