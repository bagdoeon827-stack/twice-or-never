// Time zone offsets and transitions, taken from the runtime's Intl API.
// Nothing here ships zone rules: the browser (or Node) is the source.

const MIN = 60_000;
const SCAN_STEP = 12 * 60 * MIN;

const formatters = new Map();

function formatterFor(zoneId) {
  let fmt = formatters.get(zoneId);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: zoneId,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    formatters.set(zoneId, fmt);
  }
  return fmt;
}

/** UTC offset in seconds (east of Greenwich is positive) at the instant `ms`. */
export function offsetSecondsAt(zoneId, ms) {
  const parts = formatterFor(zoneId).formatToParts(ms);
  const get = (type) => Number(parts.find((p) => p.type === type).value);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return Math.round((asUtc - Math.floor(ms / 1000) * 1000) / 1000);
}

/** True when the runtime accepts `zoneId` as an IANA time zone name. */
export function isKnownZone(zoneId) {
  try {
    formatterFor(zoneId);
    return true;
  } catch {
    return false;
  }
}

/** Every zone name the runtime lists, plus UTC, sorted. */
export function listZones() {
  const listed = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [];
  return [...new Set(['UTC', ...listed])].sort();
}

export function browserZone() {
  return new Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}

function firstInstantWithOffset(zoneId, lo, hi, offsetAfter) {
  // Invariant: offset(lo) differs from offsetAfter, offset(hi) equals it.
  while (hi - lo > 1000) {
    const mid = lo + Math.floor((hi - lo) / 2000) * 1000;
    if (offsetSecondsAt(zoneId, mid) === offsetAfter) hi = mid;
    else lo = mid;
  }
  return hi;
}

/**
 * Every change of UTC offset for `zoneId` with fromMs <= at < toMs.
 * Not limited to one-hour daylight saving flips: any change counts.
 * @returns {{at:number, before:number, after:number}[]} `at` is the first
 *   instant (ms) of the new offset; offsets are in seconds.
 */
export function findTransitions(zoneId, fromMs, toMs) {
  const transitions = [];
  let cursor = Math.floor(fromMs / 1000) * 1000;
  let offset = offsetSecondsAt(zoneId, cursor);
  while (cursor < toMs) {
    const next = Math.min(cursor + SCAN_STEP, toMs);
    const nextOffset = offsetSecondsAt(zoneId, next);
    if (nextOffset !== offset) {
      const at = firstInstantWithOffset(zoneId, cursor, next, nextOffset);
      if (at < toMs) transitions.push({ at, before: offset, after: nextOffset });
      offset = nextOffset;
    }
    cursor = next;
  }
  return transitions;
}

/**
 * A zone snapshot for a span of time: the offset at the start plus every
 * transition inside the span. All lookups below are answered from it.
 */
export function loadZone(zoneId, fromMs, toMs) {
  return {
    id: zoneId,
    fromMs,
    toMs,
    baseOffset: offsetSecondsAt(zoneId, fromMs),
    transitions: findTransitions(zoneId, fromMs, toMs),
  };
}

/** A zone with a constant offset and no transitions (used for UTC). */
export function fixedZone(id, offsetSeconds = 0) {
  return { id, fromMs: -Infinity, toMs: Infinity, baseOffset: offsetSeconds, transitions: [] };
}

export function offsetAt(zone, ms) {
  let offset = zone.baseOffset;
  for (const t of zone.transitions) {
    if (t.at > ms) break;
    offset = t.after;
  }
  return offset;
}

/** Wall-clock reading of an instant, as "fake UTC" milliseconds. */
export function wallAt(zone, ms) {
  return ms + offsetAt(zone, ms) * 1000;
}

/**
 * The instants at which a wall-clock reading occurs in the zone:
 * none inside a gap, two inside an overlap, otherwise one.
 */
export function instantsForWall(zone, wallMs) {
  const offsets = new Set([zone.baseOffset]);
  for (const t of zone.transitions) offsets.add(t.after);
  const instants = [];
  for (const offset of offsets) {
    const candidate = wallMs - offset * 1000;
    if (offsetAt(zone, candidate) === offset) instants.push(candidate);
  }
  return instants.sort((a, b) => a - b);
}

/**
 * Describes what a transition does to the wall clock.
 * Forward: wall readings in [gapStart, gapEnd) never occur.
 * Backward: wall readings in [overlapStart, overlapEnd) occur twice.
 */
export function describeTransition(t) {
  const wallBefore = t.at + t.before * 1000;
  const wallAfter = t.at + t.after * 1000;
  const forward = t.after > t.before;
  return {
    at: t.at,
    before: t.before,
    after: t.after,
    deltaSeconds: t.after - t.before,
    direction: forward ? 'forward' : 'backward',
    windowStart: forward ? wallBefore : wallAfter,
    windowEnd: forward ? wallAfter : wallBefore,
  };
}
