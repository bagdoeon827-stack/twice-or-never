// One panel per clock change: the wall clock through that night, drawn as a
// line with a hole (the time that does not exist) or a repeated stretch (the
// time that happens twice), and each affected job placed on it.

import { h } from './dom.js';
import { wallAt } from './zones.js';
import { explainIncident } from './explain.js';
import { HOUR, MINUTE, formatClock, formatDate, formatDuration, formatOffset } from './walltime.js';

const MARGIN = HOUR;

// The stretches of the axis, in the order the clock shows them.
function axisStretches(event) {
  const { windowStart, windowEnd, direction } = event;
  if (direction === 'forward') {
    return [
      { kind: 'plain', from: windowStart - MARGIN, to: windowStart, phase: 'before' },
      { kind: 'hole', from: windowStart, to: windowEnd, phase: 'hole' },
      { kind: 'plain', from: windowEnd, to: windowEnd + MARGIN, phase: 'after' },
    ];
  }
  return [
    { kind: 'plain', from: windowStart - MARGIN, to: windowStart, phase: 'before' },
    { kind: 'first', from: windowStart, to: windowEnd, phase: 'before' },
    { kind: 'again', from: windowStart, to: windowEnd, phase: 'after' },
    { kind: 'plain', from: windowEnd, to: windowEnd + MARGIN, phase: 'after' },
  ];
}

function makeLocator(stretches) {
  const total = stretches.reduce((sum, stretch) => sum + (stretch.to - stretch.from), 0);
  let start = 0;
  const placed = stretches.map((stretch) => {
    const entry = { ...stretch, start, width: (stretch.to - stretch.from) / total };
    start += entry.width;
    return entry;
  });
  // Position (0 to 1) of a wall reading in the given phase, or null when it is off the axis.
  const locate = (wall, phase) => {
    const stretch = placed.find((candidate) => candidate.phase === phase && wall >= candidate.from && wall < candidate.to + (candidate === placed.at(-1) ? MINUTE : 0));
    if (!stretch) return null;
    return stretch.start + ((wall - stretch.from) / (stretch.to - stretch.from)) * stretch.width;
  };
  return { placed, locate };
}

const pct = (fraction) => `${(fraction * 100).toFixed(2)}%`;

function axis(placed) {
  const labels = [];
  placed.forEach((stretch, index) => {
    labels.push(h('span', { class: `night-tick${index === 0 ? ' night-tick-start' : ''}`, style: `left:${pct(stretch.start)}` }, formatClock(stretch.from)));
    if (index === placed.length - 1) labels.push(h('span', { class: 'night-tick night-tick-end', style: `left:${pct(stretch.start + stretch.width)}` }, formatClock(stretch.to)));
  });
  const bands = placed.map((stretch) => {
    const caption = { hole: 'does not exist', again: 'again', first: '', plain: '' }[stretch.kind];
    return h('span', { class: `night-band night-band-${stretch.kind}`, style: `left:${pct(stretch.start)};width:${pct(stretch.width)}` }, caption);
  });
  return { labels, bands };
}

function marksFor(incident, zone, locate) {
  const marks = [];
  const add = (position, kind, title) => {
    if (position !== null) marks.push(h('span', { class: `night-dot night-dot-${kind}`, style: `left:${pct(position)}`, title }));
  };
  const { event } = incident;
  if (incident.kind === 'gap') {
    for (const wall of incident.nominal) add(locate(wall, 'hole'), 'missing', `${formatClock(wall)} does not exist`);
    for (const run of incident.replays) {
      const position = locate(wallAt(zone, run.at), 'after');
      const from = locate(run.nominalWall, 'hole');
      if (position !== null && from !== null) {
        marks.push(h('span', { class: 'night-move', style: `left:${pct(from)};width:${pct(position - from)}` }));
      }
      add(position, 'run', `runs at ${formatClock(wallAt(zone, run.at))}`);
    }
  } else if (incident.kind === 'overlap') {
    const ranIn = (runs) => new Set(runs.map((run) => Math.floor(wallAt(zone, run.at) / MINUTE) * MINUTE));
    const first = ranIn(incident.firstPass);
    const second = ranIn(incident.secondPass);
    const unknown = incident.outcome === 'unknown';
    for (const wall of incident.nominal) {
      add(locate(wall, 'before'), first.has(wall) ? 'run' : 'missing', `${formatClock(wall)} (${formatOffset(event.before)})`);
      const kind = unknown ? 'unknown' : second.has(wall) ? 'again' : 'held';
      add(locate(wall, 'after'), kind, `${formatClock(wall)} again (${formatOffset(event.after)})`);
    }
  }
  return marks;
}

function sentence(event, zoneId) {
  const amount = formatDuration(event.deltaSeconds);
  if (event.direction === 'forward') {
    return `At ${formatClock(event.windowStart)} the clock in ${zoneId} jumps to ${formatClock(event.windowEnd)}. ${amount[0].toUpperCase()}${amount.slice(1)} of wall-clock time does not exist.`;
  }
  return `At ${formatClock(event.windowEnd)} the clock in ${zoneId} goes back to ${formatClock(event.windowStart)}. ${amount[0].toUpperCase()}${amount.slice(1)} of wall-clock time happens twice.`;
}

/**
 * @param {object} event a clock change of the result
 * @param {{jobResult:object, incident:object}[]} hits incidents of that change
 */
export function renderNight(event, hits, result) {
  const zone = result.zones.get(event.zoneId);
  const { placed, locate } = makeLocator(axisStretches(event));
  const { labels, bands } = axis(placed);

  const rows = hits.map(({ jobResult, incident }) => {
    const text = explainIncident(incident, jobResult, result);
    return h(
      'li',
      { class: 'night-row' },
      h('a', { class: 'night-job', href: `#job-${jobResult.job.id}` }, jobResult.job.label),
      h('span', { class: 'night-outcome' }, text.headline),
      h('span', { class: 'night-lane', 'aria-hidden': 'true' }, marksFor(incident, zone, locate)),
    );
  });

  const title = event.direction === 'forward' ? 'The night with a missing hour' : 'The night with a repeated hour';
  const shortTitle = Math.abs(event.deltaSeconds) === 3600 ? title : title.replace('hour', formatDuration(event.deltaSeconds));

  return h(
    'section',
    { class: `night night-${event.direction}`, id: `night-${event.at}`, 'aria-label': `${formatDate(wallAt(zone, event.at))}, ${shortTitle}` },
    h('h3', { class: 'night-date' }, formatDate(wallAt(zone, event.at))),
    h('p', { class: 'night-title' }, shortTitle),
    h('p', { class: 'night-what' }, sentence(event, event.zoneId)),
    h(
      'div',
      { class: 'night-chart' },
      h('div', { class: 'night-lane night-scale', 'aria-hidden': 'true' }, bands, labels),
      rows.length
        ? h('ol', { class: 'night-rows' }, rows)
        : h('p', { class: 'night-empty' }, 'No job in this crontab is scheduled inside this window.'),
    ),
  );
}
