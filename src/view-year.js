// The year overview: the period as a strip of months, the UTC offset in
// force along it, and a mark at each clock change.

import { h } from './dom.js';
import { offsetAt, wallAt } from './zones.js';
import { formatOffset, formatShortDate, monthName, wallFields } from './walltime.js';

function monthSegments(zone, fromMs, toMs) {
  const segments = [];
  let cursor = fromMs;
  while (cursor < toMs) {
    const f = wallFields(wallAt(zone, cursor));
    const nextMonthWall = Date.UTC(f.month === 12 ? f.year + 1 : f.year, f.month % 12, 1);
    const end = Math.min(toMs, cursor + (nextMonthWall - wallAt(zone, cursor)));
    segments.push({ from: cursor, to: end, month: f.month, year: f.year });
    cursor = end;
  }
  return segments;
}

function offsetSegments(zone, events, fromMs, toMs) {
  const cuts = [fromMs, ...events.map((event) => event.at), toMs];
  return cuts.slice(0, -1).map((from, index) => ({ from, to: cuts[index + 1], offset: offsetAt(zone, from) }));
}

/**
 * @param {object} result from analyze()
 * @param {Map<number, number>} affected clock change instant -> number of jobs with an incident
 */
export function renderYear(result, affected) {
  const zone = result.zones.get(result.zoneId);
  const { fromMs, toMs } = result.period;
  const span = toMs - fromMs;
  const share = (from, to) => `${(((to - from) / span) * 100).toFixed(3)}%`;
  const events = result.teamEvents;

  const months = monthSegments(zone, fromMs, toMs);
  const track = h(
    'div',
    { class: 'year-track' },
    months.map((segment) => h('span', { class: 'year-month', style: `flex-basis:${share(segment.from, segment.to)}` })),
    events.map((event) =>
      h('a', {
        class: `year-mark year-mark-${event.direction}`,
        style: `left:${share(fromMs, event.at)}`,
        href: `#night-${event.at}`,
        'aria-label': `${formatShortDate(wallAt(zone, event.at))}: clocks go ${event.direction === 'forward' ? 'forward' : 'back'}. Jump to the details.`,
      }),
    ),
  );

  const monthLabels = h(
    'div',
    { class: 'year-labels', 'aria-hidden': 'true' },
    months.map((segment) => {
      const wide = (segment.to - segment.from) / span > 0.045;
      return h('span', { style: `flex-basis:${share(segment.from, segment.to)}` }, wide ? monthName(segment.month) : '');
    }),
  );

  const offsets = h(
    'div',
    { class: 'year-offsets', 'aria-hidden': 'true' },
    offsetSegments(zone, events, fromMs, toMs).map((segment) =>
      h('span', { style: `flex-basis:${share(segment.from, segment.to)}` }, (segment.to - segment.from) / span > 0.1 ? formatOffset(segment.offset) : ''),
    ),
  );

  const flags = h(
    'div',
    { class: 'year-flags', 'aria-hidden': 'true' },
    events.map((event) => {
      const count = affected.get(event.at) ?? 0;
      const position = (event.at - fromMs) / span;
      return h(
        'span',
        { class: `year-flag year-flag-${event.direction}${position > 0.7 ? ' year-flag-left' : ''}`, style: `left:${(position * 100).toFixed(3)}%` },
        h('b', null, formatShortDate(wallAt(zone, event.at))),
        ` ${count === 0 ? 'no job affected' : `${count} ${count === 1 ? 'job' : 'jobs'} affected`}`,
      );
    }),
  );

  return h('div', { class: 'year' }, offsets, track, monthLabels, flags);
}
