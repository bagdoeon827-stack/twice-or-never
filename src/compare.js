// "The same line on other schedulers": re-runs the analysis for one job on
// every scheduler, so an incident can show how much the answer depends on
// the scheduler.

import { analyze } from './analyze.js';
import { SCHEDULERS } from './schedulers.js';
import { outcomeWord, outcomeKind } from './explain.js';

/**
 * @returns {{schedulerId:string, name:string, word:string, kind:string}[]}
 *   one entry per scheduler, for the clock change of `incident`.
 */
export function compareAcrossSchedulers(incident, jobResult, result) {
  const line = jobResult.job.schedule.expression;
  return SCHEDULERS.map((scheduler) => {
    const other = analyze({
      text: line,
      schedulerId: scheduler.id,
      zoneId: jobResult.zoneId,
      clock: 'zone',
      period: result.period,
      userColumn: false,
    });
    const [job] = other.jobs;
    if (!job) return { schedulerId: scheduler.id, name: scheduler.name, word: 'rejects this line', kind: 'rejected' };
    const match = [...job.incidents, ...job.unaffected].find((candidate) => candidate.event.at === incident.event.at);
    return {
      schedulerId: scheduler.id,
      name: scheduler.name,
      word: outcomeWord(match, other.zones.get(job.zoneId)),
      kind: outcomeKind(match?.outcome),
    };
  });
}
