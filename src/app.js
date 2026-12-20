// Page wiring: reads the controls, runs the analysis, renders the result and
// keeps the URL in step so that a link reproduces the check.

import { analyze } from './analyze.js';
import { SCHEDULERS, schedulerById, NOT_COVERED } from './schedulers.js';
import { EXAMPLE_CRONTAB, EXAMPLE_ZONE } from './example.js';
import { looksLikeSystemCrontab } from './crontab.js';
import { browserZone, findTransitions, isKnownZone, listZones, offsetSecondsAt } from './zones.js';
import { encodeState, decodeState } from './state.js';
import { toMarkdown, toIcs } from './report.js';
import { renderResult } from './view-result.js';
import { renderEditor } from './view-editor.js';
import { h, replaceChildren, copyText, downloadText } from './dom.js';
import { DAY } from './walltime.js';

const SITE_URL = 'https://bagdoeon827-stack.github.io/twice-or-never/';
const LAST_YEAR = 2030;
const $ = (id) => document.getElementById(id);

const now = Date.now();

// Midnight at the start of 1 January of `year` on the clock of `zoneId`.
function startOfYear(year, zoneId) {
  const asUtc = Date.UTC(year, 0, 1);
  return asUtc - offsetSecondsAt(zoneId, asUtc) * 1000;
}

function periodFor(choice, zoneId) {
  if (choice === 'next') {
    const fromMs = Math.floor(now / 60_000) * 60_000;
    return { fromMs, toMs: fromMs + 365 * DAY };
  }
  const year = Number(choice);
  return { fromMs: startOfYear(year, zoneId), toMs: startOfYear(year + 1, zoneId) };
}

function hasClockChanges(zoneId) {
  const { fromMs, toMs } = periodFor('next', zoneId);
  return findTransitions(zoneId, fromMs, toMs).length > 0;
}

function initialState() {
  const fromLink = decodeState(location.hash);
  const local = browserZone();
  const exampleShown = fromLink.text === undefined;
  const zoneId = fromLink.zoneId && isKnownZone(fromLink.zoneId) ? fromLink.zoneId : exampleShown && !hasClockChanges(local) ? EXAMPLE_ZONE : local;
  const scheduler = schedulerById(fromLink.schedulerId);
  const text = fromLink.text ?? EXAMPLE_CRONTAB;
  const years = new Set(['next', ...yearChoices().map(String)]);
  return {
    text,
    schedulerId: scheduler.id,
    zoneId,
    clock: scheduler.clocks.some((clock) => clock.id === fromLink.clock) ? fromLink.clock : scheduler.clocks[0].id,
    period: years.has(fromLink.period) ? fromLink.period : 'next',
    userColumn: fromLink.userColumn ?? looksLikeSystemCrontab(text),
    zoneSwapped: zoneId !== local && !fromLink.zoneId ? local : null,
  };
}

function yearChoices() {
  const first = new Date(now).getUTCFullYear();
  const years = [];
  for (let year = first; year <= LAST_YEAR; year += 1) years.push(year);
  return years;
}

const state = initialState();
let result = null;

function buildControls() {
  replaceChildren(
    $('scheduler-list'),
    SCHEDULERS.map((scheduler) =>
      h(
        'label',
        { class: 'choice' },
        h('input', { type: 'radio', name: 'scheduler', value: scheduler.id, checked: scheduler.id === state.schedulerId }),
        h('span', { class: 'choice-name' }, scheduler.name),
      ),
    ),
  );
  replaceChildren($('zone-list'), listZones().map((zone) => h('option', { value: zone })));
  replaceChildren(
    $('period'),
    h('option', { value: 'next' }, 'The next 12 months'),
    yearChoices().map((year) => h('option', { value: String(year) }, `Calendar year ${year}`)),
  );
  $('period').value = state.period;
  $('zone').value = state.zoneId;
  $('crontab').value = state.text;
  $('user-column').checked = state.userColumn;
  $('not-covered').textContent = `Not covered, because their behaviour was not verified in a primary source: ${NOT_COVERED.join(', ')}.`;
  buildClockChoices();
}

function buildClockChoices() {
  const scheduler = schedulerById(state.schedulerId);
  replaceChildren(
    $('clock-list'),
    scheduler.clocks.map((clock) =>
      h(
        'label',
        { class: 'choice choice-inline' },
        h('input', { type: 'radio', name: 'clock', value: clock.id, checked: clock.id === state.clock }),
        h('span', { class: 'choice-name' }, clock.label.replace('this zone', state.zoneId)),
      ),
    ),
  );
}

const EXAMPLE_HINT =
  'This is an example. Press "Paste your own", then paste: comments, blank lines, NAME=value lines and @daily style shortcuts are fine. Nothing leaves this page.';

function editorHint() {
  if (!state.zoneSwapped) return EXAMPLE_HINT;
  return `${EXAMPLE_HINT} Your browser reports ${state.zoneSwapped}, where clocks do not change, so the example is set in ${EXAMPLE_ZONE}.`;
}

function update() {
  result = analyze({
    text: state.text,
    schedulerId: state.schedulerId,
    zoneId: state.zoneId,
    clock: state.clock,
    period: periodFor(state.period, state.zoneId),
    userColumn: state.userColumn,
  });
  renderResult($('result-root'), result);
  renderEditor({ mirror: $('editor-mirror'), gutter: $('editor-gutter'), problems: $('line-problems') }, result);
  if (state.text === EXAMPLE_CRONTAB) $('editor-hint').textContent = editorHint();
  $('scheduler-note').textContent = `${result.scheduler.name}: ${result.scheduler.summary}.`;
  $('result-live').textContent = $('result-headline').textContent;
  $('editor-hint').hidden = state.text !== EXAMPLE_CRONTAB;
  history.replaceState(null, '', `#${encodeState(state)}`);
}

let pending = 0;
function updateSoon() {
  clearTimeout(pending);
  pending = setTimeout(update, 150);
}

function setExportStatus(message) {
  $('export-status').textContent = message;
}

function wire() {
  const textarea = $('crontab');
  textarea.addEventListener('input', () => {
    state.text = textarea.value;
    updateSoon();
  });
  textarea.addEventListener('scroll', () => {
    $('editor-mirror').scrollTop = textarea.scrollTop;
    $('editor-mirror').scrollLeft = textarea.scrollLeft;
    $('editor-gutter').scrollTop = textarea.scrollTop;
  });
  textarea.addEventListener('paste', () => {
    // Runs after the pasted text has landed in the field.
    setTimeout(() => {
      state.userColumn = looksLikeSystemCrontab(textarea.value);
      $('user-column').checked = state.userColumn;
      state.text = textarea.value;
      update();
    }, 0);
  });

  $('paste-own').addEventListener('click', () => {
    textarea.focus();
    textarea.select();
    $('editor-hint').hidden = false;
    $('editor-hint').textContent = 'The text is selected. Paste now (Ctrl+V or Cmd+V) to replace it, or just start typing.';
  });
  $('load-example').addEventListener('click', () => {
    state.text = EXAMPLE_CRONTAB;
    state.userColumn = true;
    textarea.value = state.text;
    $('user-column').checked = true;
    update();
  });
  $('user-column').addEventListener('change', (event) => {
    state.userColumn = event.target.checked;
    update();
  });

  $('scheduler-list').addEventListener('change', (event) => {
    state.schedulerId = event.target.value;
    state.clock = schedulerById(state.schedulerId).clocks[0].id;
    buildClockChoices();
    update();
  });
  $('clock-list').addEventListener('change', (event) => {
    state.clock = event.target.value;
    update();
  });
  $('period').addEventListener('change', (event) => {
    state.period = event.target.value;
    update();
  });

  const applyZone = (value) => {
    const zoneId = value.trim();
    if (!isKnownZone(zoneId) || zoneId === '') {
      $('zone-error').textContent = `"${zoneId}" is not a time zone this browser knows. Use a name such as Europe/Berlin or America/Chicago.`;
      $('zone').setAttribute('aria-invalid', 'true');
      return;
    }
    $('zone-error').textContent = '';
    $('zone').removeAttribute('aria-invalid');
    state.zoneId = zoneId;
    state.zoneSwapped = null;
    $('zone').value = zoneId;
    buildClockChoices();
    update();
  };
  $('zone').addEventListener('change', (event) => applyZone(event.target.value));
  $('zone-browser').addEventListener('click', () => applyZone(browserZone()));

  $('copy-markdown').addEventListener('click', async () => {
    setExportStatus((await copyText(toMarkdown(result, SITE_URL))) ? 'Report copied. Paste it into a ticket.' : 'Copying was blocked by the browser.');
  });
  $('download-ics').addEventListener('click', () => {
    const incidents = result.jobs.reduce((sum, job) => sum + job.incidents.length, 0);
    if (incidents === 0) {
      setExportStatus('There are no incidents to put in a calendar.');
      return;
    }
    downloadText('clock-change-incidents.ics', 'text/calendar', toIcs(result, Date.now(), SITE_URL));
    setExportStatus(`Calendar file with ${incidents} ${incidents === 1 ? 'event' : 'events'} downloaded.`);
  });
  $('copy-link').addEventListener('click', async () => {
    setExportStatus((await copyText(location.href)) ? 'Link copied.' : 'Copying was blocked by the browser.');
  });
}

buildControls();
wire();
update();
