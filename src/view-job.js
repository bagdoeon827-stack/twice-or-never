// One row of the job timetable: the line, its verdict and, when opened, the
// incidents, the same line on other schedulers, the fixes and the drift.

import { h, copyText, replaceChildren } from './dom.js';
import { explainIncident, outcomeKind } from './explain.js';
import { compareAcrossSchedulers } from './compare.js';
import { suggestFixes } from './fixes.js';
import { driftFor } from './drift.js';
import { toOnCalendar } from './engine-systemd.js';
import { runsEveryHour } from './schedule.js';
import { wallAt } from './zones.js';
import { formatOffset, formatShortDate } from './walltime.js';

const mark = (kind) => h('span', { class: `mark mark-${kind}`, 'aria-hidden': 'true' });

function verdict(jobResult, result, drift) {
  if (!jobResult.analysable) return h('span', { class: 'verdict-part' }, mark('skip'), 'Not checked');
  if (jobResult.incidents.length === 0) {
    return h('span', { class: 'verdict-part' }, mark('safe'), drift ? 'No run lost. Local time drifts.' : 'Safe');
  }
  return jobResult.incidents.map((incident) => {
    const text = explainIncident(incident, jobResult, result);
    const day = text.date.split(' ').slice(1, 3).join(' ');
    return h('span', { class: 'verdict-part' }, mark(outcomeKind(incident.outcome)), `${text.headline} on ${day}`);
  });
}

function comparison(incident, jobResult, result) {
  if (incident.kind === 'host-change' || jobResult.ownZone) return null;
  const entries = compareAcrossSchedulers(incident, jobResult, result);
  return h(
    'div',
    { class: 'compare' },
    h('p', { class: 'compare-title' }, 'The same line, the same night, on each scheduler'),
    h(
      'dl',
      { class: 'compare-list' },
      entries.map((entry) =>
        h(
          'div',
          { class: `compare-item compare-${entry.kind}${entry.schedulerId === result.scheduler.id ? ' compare-current' : ''}` },
          h('dt', null, entry.name),
          h('dd', null, entry.word),
        ),
      ),
    ),
  );
}

function incidentBlock(incident, jobResult, result) {
  const text = explainIncident(incident, jobResult, result);
  return h(
    'div',
    { class: `incident incident-${outcomeKind(incident.outcome)}` },
    h('p', { class: 'incident-head' }, mark(outcomeKind(incident.outcome)), `${text.date}: ${text.headline[0].toLowerCase()}${text.headline.slice(1)}`),
    h('p', { class: 'incident-what' }, text.what),
    h('p', { class: 'incident-result' }, text.result, ' ', h('a', { class: 'source-link', href: `evidence.html#${incident.ruleId}` }, 'Rule and source')),
    comparison(incident, jobResult, result),
  );
}

function fixBlock(fix) {
  const code = fix.lines.join('\n');
  const status = h('span', { class: 'copy-status', role: 'status' });
  const copy = h(
    'button',
    {
      type: 'button',
      class: 'button-quiet',
      onclick: async () => {
        status.textContent = (await copyText(code)) ? 'Copied' : 'Copy failed';
      },
    },
    'Copy',
  );
  const { check } = fix;
  const checked =
    check.changesChecked === 0
      ? `Checked again on ${check.clockZoneId}: this clock never changes, no incidents.`
      : `Checked again over the clock ${check.changesChecked === 1 ? 'change' : 'changes'} of ${check.dates.join(' and ')}: no incidents.`;
  return h(
    'li',
    { class: 'fix' },
    h('p', { class: 'fix-title' }, fix.title),
    h('div', { class: 'fix-code' }, h('pre', null, h('code', null, code)), copy, status),
    h('p', { class: 'fix-tradeoff' }, h('b', null, 'Trade-off. '), fix.tradeoff),
    fix.caution ? h('p', { class: 'fix-caution' }, fix.caution) : null,
    h('p', { class: 'fix-check' }, checked),
  );
}

function driftBlock(drift, result) {
  const team = result.zones.get(result.zoneId);
  const span = result.period.toMs - result.period.fromMs;
  const parts = drift.segments.map((segment, index) => {
    const from = index === 0 ? 'now' : formatShortDate(wallAt(team, segment.fromMs));
    return `${segment.localTimes.join(', ')} ${index === 0 ? 'at first' : `from ${from}`}`;
  });
  return h(
    'div',
    { class: 'drift' },
    h(
      'p',
      null,
      h('b', null, 'Drift. '),
      `This job is on ${drift.scheduleZoneId} time, which does not follow the clock changes of ${drift.teamZoneId}. Local time there: ${parts.join(', then ')}.`,
    ),
    h(
      'div',
      { class: 'drift-bar', 'aria-hidden': 'true' },
      drift.segments.map((segment, index) =>
        h('span', { class: `drift-part drift-part-${index % 2}`, style: `flex-basis:${(((segment.toMs - segment.fromMs) / span) * 100).toFixed(2)}%` }, segment.localTimes[0]),
      ),
    ),
  );
}

function quietNote(jobResult, result) {
  const { job } = jobResult;
  if (!jobResult.analysable) {
    if (job.schedule.randomized) return 'Not checked: the "~" form lets cronie pick a random value when it loads the crontab, so the time is not known in advance.';
    if (job.schedule.kind === 'reboot') return 'Not checked: @reboot runs when the daemon starts, not at a time of day.';
    return 'Not checked: this line runs at a fixed interval, not at a time of day, so clock changes do not move it.';
  }
  if (result.events.length === 0) return `The schedule clock (${jobResult.zoneId}) has no clock changes in this period.`;
  if (jobResult.unaffected.length > 0 && runsEveryHour(job.schedule)) {
    return `Runs every hour. ${result.scheduler.on} the clock changes do not alter its spacing in real time.`;
  }
  return 'No scheduled time of this job falls inside a skipped or repeated stretch of the clock in this period.';
}

// Everything shown when a row is opened. Built on demand: the comparison and
// the fixes each re-run the analysis several times.
function jobBody(jobResult, result, drift) {
  const { job } = jobResult;
  const affected = jobResult.severity === 'high' || jobResult.severity === 'medium';
  const body = [];
  for (const incident of jobResult.incidents) body.push(incidentBlock(incident, jobResult, result));
  if (jobResult.incidents.length === 0) body.push(h('p', { class: 'job-note' }, quietNote(jobResult, result)));
  if (jobResult.ownZone) {
    body.push(h('p', { class: 'job-note' }, `Schedule read in ${jobResult.zoneId} (${formatOffset(jobResult.baseOffset)} at the start of the period) because of the CRON_TZ line above it.`));
  }
  if (result.scheduler.showsOnCalendar && jobResult.analysable) {
    const suffix = result.clock === 'utc' ? ' UTC' : '';
    body.push(h('p', { class: 'job-note' }, 'Checked as ', h('code', null, toOnCalendar(job.schedule).map((value) => `OnCalendar=${value}${suffix}`).join('  and  '))));
  }
  for (const note of job.notes) body.push(h('p', { class: 'job-note' }, note));
  if (drift) body.push(driftBlock(drift, result));
  const fixes = suggestFixes(jobResult, result);
  if (fixes.length) {
    body.push(h('div', { class: 'fixes' }, h('p', { class: 'fixes-title' }, fixes.length === 1 ? 'A fix' : 'Fixes, pick one'), h('ul', { class: 'fix-list' }, fixes.map(fixBlock))));
  } else if (affected) {
    body.push(h('p', { class: 'job-note' }, 'No automatic rewrite passed the re-check for this line. Move the affected times out of the window by hand and check again.'));
  }
  return body;
}

/**
 * @param {boolean} startOpen whether the row is expanded when first shown
 */
export function renderJob(jobResult, result, startOpen) {
  const { job } = jobResult;
  const drift = driftFor(jobResult, result);
  const bodyHolder = h('div', { class: 'job-body' });
  let built = false;
  const build = () => {
    if (built) return;
    built = true;
    replaceChildren(bodyHolder, jobBody(jobResult, result, drift));
  };
  const details = h(
    'details',
    { open: startOpen, ontoggle: (event) => event.target.open && build() },
    h(
      'summary',
      null,
      h('span', { class: 'job-line' }, String(job.lineNumber)),
      h('code', { class: 'job-when' }, job.schedule.expression),
      h('code', { class: 'job-what' }, job.command || ''),
      h('span', { class: 'job-verdict' }, verdict(jobResult, result, drift)),
    ),
    bodyHolder,
  );
  if (startOpen) build();
  return h('li', { class: 'job', id: `job-${job.id}` }, details);
}
