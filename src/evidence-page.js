// Renders evidence.html from the rule register and the saved test results.

import { h, replaceChildren } from './dom.js';
import { RULES, SOURCES, LEVELS, LIMITS, permalink } from './evidence.js';
import { SCHEDULERS, NOT_COVERED } from './schedulers.js';

const $ = (id) => document.getElementById(id);
const number = (n) => n.toLocaleString('en-US');

function reference(ref) {
  const lines = ref.from === ref.to ? `line ${ref.from}` : `lines ${ref.from} to ${ref.to}`;
  return h(
    'li',
    { class: 'ref' },
    h('a', { href: permalink(ref) }, h('code', null, ref.path), `, ${lines}`),
    h('span', { class: 'ref-repo' }, ` in ${SOURCES[ref.source].repo}`),
    h('p', { class: 'ref-says' }, ref.says),
  );
}

function rule(entry) {
  return h(
    'article',
    { class: `rule rule-${entry.level}`, id: entry.id },
    h('h3', { class: 'rule-title' }, entry.title),
    h('p', { class: 'rule-level' }, LEVELS[entry.level]),
    h('ul', { class: 'ref-list' }, entry.refs.map(reference)),
    entry.disagreement ? h('p', { class: 'rule-extra' }, h('b', null, 'Documentation and code disagree. '), entry.disagreement) : null,
    entry.caveat ? h('p', { class: 'rule-extra' }, h('b', null, 'Limit. '), entry.caveat) : null,
    entry.test ? h('p', { class: 'rule-test' }, 'Encoded in the test "', entry.test, '".') : null,
  );
}

function schedulerSection(scheduler) {
  const rules = RULES.filter((entry) => entry.scheduler === scheduler.id);
  return h('section', { class: 'evidence-scheduler', id: `scheduler-${scheduler.id}` }, h('h2', null, scheduler.name), h('p', { class: 'evidence-summary' }, `Modelled as: ${scheduler.summary}.`), rules.map(rule));
}

function sourcesTable() {
  return h(
    'table',
    { class: 'plain-table' },
    h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'Repository'), h('th', { scope: 'col' }, 'Commit'), h('th', { scope: 'col' }, 'What it is'))),
    h(
      'tbody',
      null,
      Object.values(SOURCES).map((source) =>
        h(
          'tr',
          null,
          h('td', null, h('a', { href: `https://github.com/${source.repo}` }, source.repo)),
          h('td', null, h('a', { href: `https://github.com/${source.repo}/tree/${source.commit}` }, h('code', null, source.commit.slice(0, 12)))),
          h('td', null, source.label),
        ),
      ),
    ),
  );
}

function fixtureList(facts) {
  const { croniter, zoneinfo, robfig, systemd } = facts;
  const matched = systemd.chainsCompared - 2;
  return h(
    'ul',
    { class: 'fixture-list' },
    h(
      'li',
      null,
      h('b', null, 'Cron parsing against croniter. '),
      `${number(croniter.expressions)} random expressions and ${number(croniter.fireTimes)} fire times, generated with ${croniter.madeWith}. Every fire time is reproduced.`,
    ),
    h(
      'li',
      null,
      h('b', null, 'Cron parsing against robfig/cron. '),
      `${number(robfig.parsedExpressions)} random expressions (${number(robfig.acceptedExpressions)} accepted, the rest rejected) parsed by ${robfig.madeWith}. The verdict and the exact value sets match for every one.`,
    ),
    h(
      'li',
      null,
      h('b', null, 'Time zone transitions against Python zoneinfo. '),
      `${number(zoneinfo.zones)} zone names, ${number(zoneinfo.transitions)} offset changes between 2025 and 2030 in ${number(zoneinfo.zonesWithChanges)} of them, from ${zoneinfo.madeWith}. The test compares every zone the JavaScript runtime knows.`,
    ),
    h(
      'li',
      null,
      h('b', null, 'Kubernetes model against the Go library. '),
      `${number(robfig.chains)} activation chains with ${number(robfig.activations)} activation times, in ${robfig.windows} windows around real clock changes in ${robfig.zones} zones. All are reproduced.`,
    ),
    h(
      'li',
      null,
      h('b', null, 'systemd model against systemd-analyze calendar. '),
      `${number(systemd.combinations)} expression and night combinations, run with ${systemd.madeWith}. In ${systemd.failedInSystemd} of them systemd-analyze itself reported "Infinite loop in calendar calculation" and gave no time. Of the remaining ${number(systemd.chainsCompared)}, the model reproduces ${number(matched)}. The 2 others are a Lord Howe Island case in which systemd-analyze repeats one elapse time forever; the test lists them by name.`,
    ),
  );
}

function testTable(results) {
  return h(
    'table',
    { class: 'plain-table test-table' },
    h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'Test'), h('th', { scope: 'col' }, 'Result'), h('th', { scope: 'col', class: 'num' }, 'Checks'))),
    results.suites.map((suite) =>
      h(
        'tbody',
        null,
        h('tr', { class: 'suite-row' }, h('th', { scope: 'rowgroup', colspan: '3' }, suite.name)),
        suite.tests.map((test) =>
          h('tr', null, h('td', null, test.name), h('td', { class: `status-${test.status}` }, test.status + (test.note ? ` (${test.note})` : '')), h('td', { class: 'num' }, number(test.checks))),
        ),
      ),
    ),
  );
}

async function renderTests() {
  try {
    const response = await fetch('tests/results.json');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const results = await response.json();
    const { totals } = results;
    $('test-summary').textContent = `${totals.tests} tests, ${totals.passed} passed, ${totals.failed} failed, ${totals.skipped} skipped, ${number(totals.checks)} individual checks. Last run on ${results.ranOn} (UTC) with Node ${results.node} and tzdata ${results.tzdata}.`;
    replaceChildren($('fixtures'), fixtureList(results.fixtures));
    replaceChildren($('tests'), testTable(results));
  } catch (error) {
    $('test-summary').textContent = `The saved test results could not be loaded (${error.message}). Run "node tests/run.mjs" in the repository to produce them.`;
  }
}

replaceChildren($('levels'), Object.values(LEVELS).map((label) => h('li', null, label)));
replaceChildren($('sources'), sourcesTable());
replaceChildren($('rules'), SCHEDULERS.map(schedulerSection));
replaceChildren($('limits'), LIMITS.map((limit) => h('li', null, limit)));
replaceChildren($('not-covered'), NOT_COVERED.map((name) => h('li', null, name)));
replaceChildren($('contents'), SCHEDULERS.map((scheduler) => h('li', null, h('a', { href: `#scheduler-${scheduler.id}` }, scheduler.name))));
renderTests();

// The rule a result page linked to is rendered after load, so go there now.
if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
