// The result sheet: headline, year overview, the nights, the job timetable.

import { h, replaceChildren } from './dom.js';
import { summarize } from './analyze.js';
import { renderYear } from './view-year.js';
import { renderNight } from './view-night.js';
import { renderJob } from './view-job.js';
import { driftFor } from './drift.js';
import { wallAt } from './zones.js';
import { formatDate, formatDuration, formatIsoDate } from './walltime.js';

const OPEN_AT_START = 3;
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function headline(result, counts, drifting) {
  if (counts.jobs === 0) return 'No job lines found. Paste a crontab on the left.';
  if (result.events.length === 0) {
    if (drifting > 0) return `Nothing is skipped or doubled, but ${count(drifting, 'job moves', 'jobs move')} by the clock in ${result.zoneId}.`;
    return `Nothing to fix: no clock change touches ${counts.jobs === 1 ? 'this job' : `these ${counts.jobs} jobs`} in this period.`;
  }
  const parts = [];
  if (counts.high) parts.push(count(counts.high, 'goes wrong', 'go wrong'));
  if (counts.medium) parts.push(count(counts.medium, 'runs differently', 'run differently'));
  if (counts.low) parts.push(`${count(counts.low, 'is', 'are')} handled by ${result.scheduler.short}`);
  if (counts.none) parts.push(count(counts.none, 'is safe', 'are safe'));
  if (counts.unchecked) parts.push(count(counts.unchecked, 'is not checked', 'are not checked'));
  // "1 job runs differently, 2 are handled by cronie, 5 are safe."
  parts[0] = parts[0].replace(/^(\d+) /, (_, n) => `${n} ${n === '1' ? 'job' : 'jobs'} `);
  return `${parts.join(', ')}.`;
}

function context(result) {
  const zone = result.zones.get(result.zoneId);
  const changes = result.teamEvents.map((event) => {
    const amount = formatDuration(event.deltaSeconds);
    return `${formatDate(wallAt(zone, event.at))} (${event.direction === 'forward' ? 'forward' : 'back'} ${amount})`;
  });
  const clock = result.clock === 'utc' ? 'UTC' : result.zoneId;
  const period = `${formatIsoDate(wallAt(zone, result.period.fromMs))} to ${formatIsoDate(wallAt(zone, result.period.toMs - 1))}`;
  const changesText = changes.length ? `Clocks in ${result.zoneId} change on ${changes.join(' and ')}.` : `Clocks in ${result.zoneId} do not change in this period.`;
  return `${result.scheduler.name}, schedule read on ${clock} time, ${period}. ${changesText}`;
}

function nights(result) {
  const zoneIds = new Set(result.jobs.filter((job) => job.analysable).map((job) => job.zoneId));
  zoneIds.add(result.hostZoneId);
  return result.events
    .filter((event) => zoneIds.has(event.zoneId))
    .map((event) => {
      const hits = [];
      for (const jobResult of result.jobs) {
        for (const incident of jobResult.incidents) {
          if (incident.event.at === event.at && incident.event.zoneId === event.zoneId && incident.kind !== 'host-change') hits.push({ jobResult, incident });
        }
      }
      return renderNight(event, hits, result);
    });
}

function legend() {
  const item = (kind, label) => h('span', { class: 'legend-item' }, h('span', { class: `night-dot night-dot-${kind}` }), label);
  return h(
    'p',
    { class: 'legend' },
    item('run', 'runs'),
    item('missing', 'written for a time that does not exist'),
    item('again', 'runs again in the repeated time'),
    item('held', 'not run again'),
  );
}

/** Renders the whole result into `root`. */
export function renderResult(root, result) {
  const counts = summarize(result);
  const affected = new Map();
  for (const jobResult of result.jobs) {
    for (const incident of jobResult.incidents) affected.set(incident.event.at, (affected.get(incident.event.at) ?? 0) + 1);
  }

  const drifting = result.jobs.filter((jobResult) => driftFor(jobResult, result)).length;
  // The first affected rows start open; with only drift to show, the first drifting rows do.
  const affectedJobs = result.jobs.filter((jobResult) => jobResult.severity === 'high' || jobResult.severity === 'medium');
  const driftingJobs = result.events.length === 0 ? result.jobs.filter((jobResult) => driftFor(jobResult, result)) : [];
  const openAtStart = new Set([...affectedJobs, ...driftingJobs].slice(0, OPEN_AT_START));
  const driftOnly =
    result.events.length === 0 && drifting > 0
      ? h('p', { class: 'result-note' }, `The schedule is read on UTC, which never changes, so no run is lost or repeated. What moves is the time of day in ${result.zoneId}: each job below shows its drift.`)
      : null;

  replaceChildren(
    root,
    h('h2', { class: 'result-headline', id: 'result-headline' }, headline(result, counts, drifting)),
    h('p', { class: 'result-context' }, context(result)),
    renderYear(result, affected),
    driftOnly,
    h('div', { class: 'nights' }, nights(result)),
    result.events.length ? legend() : null,
    result.jobs.length
      ? h(
          'div',
          { class: 'timetable-wrap' },
          h('div', { class: 'timetable-head', 'aria-hidden': 'true' }, h('span', null, 'Line'), h('span', null, 'Schedule'), h('span', null, 'Command'), h('span', null, 'What happens')),
          h('ol', { class: 'timetable' }, result.jobs.map((jobResult) => renderJob(jobResult, result, openAtStart.has(jobResult)))),
        )
      : null,
  );
}
