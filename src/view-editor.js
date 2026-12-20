// The layer behind the crontab textarea: line numbers with a verdict mark
// per job, an underline under the exact characters of a syntax error, and
// the list of messages below the editor.

import { h, replaceChildren } from './dom.js';
import { outcomeKind } from './explain.js';

const SEVERITY_ORDER = ['low', 'medium', 'high'];

function markKind(jobResult) {
  if (!jobResult.analysable) return 'skip';
  const worst = [...jobResult.incidents].sort((a, b) => SEVERITY_ORDER.indexOf(b.severity) - SEVERITY_ORDER.indexOf(a.severity))[0];
  return worst ? outcomeKind(worst.outcome) : 'safe';
}

function mirrorLine(line) {
  if (line.type !== 'error') return h('span', { class: 'ed-line' }, line.raw || ' ');
  const { start, end } = line.error;
  const until = Math.max(end, start + 1);
  return h('span', { class: 'ed-line' }, line.raw.slice(0, start), h('mark', null, line.raw.slice(start, until) || ' '), line.raw.slice(until));
}

function problemItems(result) {
  return result.lines
    .filter((line) => line.type === 'error' || line.note)
    .map((line) =>
      h(
        'li',
        { class: line.type === 'error' ? 'line-error' : 'line-note' },
        h('b', null, `Line ${line.number}${line.type === 'error' ? ' was not read' : ''}. `),
        line.type === 'error' ? line.error.message : line.note,
      ),
    );
}

/**
 * @param {{mirror:Element, gutter:Element, problems:Element}} parts
 * @param {object} result from analyze()
 */
export function renderEditor({ mirror, gutter, problems }, result) {
  const kindByLine = new Map(result.jobs.map((jobResult) => [jobResult.job.lineNumber, markKind(jobResult)]));
  replaceChildren(mirror, result.lines.map((line) => [mirrorLine(line), '\n']));
  replaceChildren(
    gutter,
    result.lines.map((line) => {
      const kind = kindByLine.get(line.number);
      return h('span', { class: `ed-number${line.type === 'error' ? ' ed-error' : ''}` }, kind ? h('span', { class: `mark mark-${kind}` }) : null, String(line.number));
    }),
  );
  replaceChildren(problems, problemItems(result));
}
