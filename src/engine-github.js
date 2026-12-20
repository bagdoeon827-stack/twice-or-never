// Model of the GitHub Actions `schedule` trigger as documented in github/docs.
// Without `timezone` the expression is read in UTC, which has no transitions.
// With `timezone`, the documentation states one rule: a time inside the
// skipped hour "advances to the next valid time". It does not say what
// happens to a time that occurs twice, so those runs are marked `undocumented`
// and the tool reports them as unknown instead of guessing.

import { instantsForWall, wallAt, describeTransition } from './zones.js';
import { nextWallMatch, matchesWall } from './schedule.js';

/**
 * @param {{id:string, schedule:object, zone:object}[]} jobs
 * @returns {Map<string, {at:number, nominalWall:number, replayed:boolean, merged?:boolean, undocumented?:boolean}[]>}
 */
export function simulateGithub(jobs, env, fromMs, toMs) {
  const runs = new Map();
  for (const job of jobs) {
    const zone = job.zone ?? env.hostZone;
    const gaps = zone.transitions.map(describeTransition).filter((t) => t.direction === 'forward');
    const list = [];
    const advancedGaps = new Set();
    const limitWall = wallAt(zone, toMs) + 86_400_000;
    let wall = nextWallMatch(job.schedule, wallAt(zone, fromMs) - 86_400_000, limitWall);
    while (wall !== null) {
      const instants = instantsForWall(zone, wall);
      if (instants.length === 0) {
        const gap = gaps.find((g) => wall >= g.windowStart && wall < g.windowEnd);
        if (gap && !advancedGaps.has(gap.at)) {
          advancedGaps.add(gap.at);
          // When the schedule also matches the first valid minute, the advanced
          // run lands on a regular one; the documentation does not count them.
          const merged = matchesWall(job.schedule, gap.windowEnd);
          list.push({ at: gap.at, nominalWall: wall, replayed: true, merged });
        }
      } else {
        list.push({ at: instants[0], nominalWall: wall, replayed: false });
        if (instants.length === 2) list.push({ at: instants[1], nominalWall: wall, replayed: false, undocumented: true });
      }
      wall = nextWallMatch(job.schedule, wall, limitWall);
    }
    runs.set(job.id, list.filter((run) => run.at >= fromMs && run.at < toMs).sort((a, b) => a.at - b.at));
  }
  return runs;
}
