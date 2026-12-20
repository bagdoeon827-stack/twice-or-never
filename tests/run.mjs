// Runs every test file and writes tests/results.json, which the Evidence
// page shows. Usage: node tests/run.mjs

import { writeFileSync } from 'node:fs';
import { runAll, fixture } from './harness.mjs';
import { RULES } from '../src/evidence.js';

await import('./parser.test.mjs');
await import('./zones.test.mjs');
await import('./engines.test.mjs');
await import('./analyze.test.mjs');

const suites = await runAll();
const totals = { tests: 0, passed: 0, failed: 0, skipped: 0, checks: 0 };

for (const suite of suites) {
  console.log(`\n${suite.name}`);
  for (const result of suite.tests) {
    totals.tests += 1;
    totals[result.status] += 1;
    totals.checks += result.checks;
    const mark = { passed: 'ok  ', failed: 'FAIL', skipped: 'skip' }[result.status];
    const count = `${result.checks} ${result.checks === 1 ? 'check' : 'checks'}`;
    console.log(`  ${mark} ${result.name} (${count})${result.note ? `: ${result.note}` : ''}`);
    for (const failure of result.failures) console.log(`       ${failure}`);
  }
}

// Every rule on the Evidence page names the test that encodes it.
const known = new Set(suites.flatMap((suite) => suite.tests.map((result) => `${suite.name}: ${result.name}`)));
const dangling = RULES.filter((rule) => rule.test && !known.has(rule.test));
for (const rule of dangling) console.log(`\nFAIL evidence rule ${rule.id} names a test that does not exist: ${rule.test}`);
totals.failed += dangling.length;

console.log(`\n${totals.tests} tests: ${totals.passed} passed, ${totals.failed} failed, ${totals.skipped} skipped. ${totals.checks} checks.`);

// What each fixture contains, counted from the files themselves.
function fixtureFacts() {
  const croniter = fixture('croniter.json');
  const zoneinfo = fixture('zoneinfo.json');
  const robfig = fixture('robfig.json');
  const systemd = fixture('systemd.json');
  const sum = (list, pick) => list.reduce((total, item) => total + pick(item), 0);
  const zones = Object.values(zoneinfo.zones);
  const systemdChains = systemd.cases.flatMap((window) => window.chains);
  return {
    croniter: {
      madeWith: `croniter ${croniter.croniter}, Python ${croniter.python}`,
      expressions: croniter.cases.length,
      fireTimes: sum(croniter.cases, (item) => item.next.length),
    },
    zoneinfo: {
      madeWith: `Python ${zoneinfo.python} zoneinfo, tzdata ${zoneinfo.tzdata}`,
      zones: zones.length,
      zonesWithChanges: zones.filter((zone) => zone.transitions.length > 0).length,
      transitions: sum(zones, (zone) => zone.transitions.length),
    },
    robfig: {
      madeWith: `${robfig.library}, ${robfig.go}, tzdata ${robfig.tzdata}`,
      parsedExpressions: robfig.parse.length,
      acceptedExpressions: robfig.parse.filter((item) => item.ok).length,
      zones: new Set(robfig.next.map((window) => window.zone)).size,
      windows: robfig.next.length,
      chains: sum(robfig.next, (window) => window.chains.length),
      activations: sum(robfig.next, (window) => sum(window.chains, (chain) => chain.length)),
    },
    systemd: {
      madeWith: `${systemd.systemd}, tzdata ${systemd.tzdata}`,
      combinations: systemdChains.length,
      failedInSystemd: systemdChains.filter((chain) => chain === null).length,
      chainsCompared: systemdChains.filter((chain) => chain !== null).length,
      elapseTimes: sum(systemdChains, (chain) => (chain ? chain.length : 0)),
    },
  };
}

const summary = {
  node: process.version,
  tzdata: process.versions.tz,
  ranOn: new Date().toISOString().slice(0, 10),
  totals,
  fixtures: fixtureFacts(),
  suites: suites.map((suite) => ({
    name: suite.name,
    tests: suite.tests.map(({ name, status, checks, note }) => ({ name, status, checks, note })),
  })),
};
if (!process.argv.includes('--no-write')) {
  writeFileSync(new URL('./results.json', import.meta.url), `${JSON.stringify(summary, null, 2)}\n`);
}

process.exit(totals.failed === 0 ? 0 : 1);
