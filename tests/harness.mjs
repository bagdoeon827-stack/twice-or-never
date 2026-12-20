// A very small test harness: no dependencies, counts every comparison.

import { readFileSync } from 'node:fs';

const suites = [];
let current = null;

export function suite(name, body) {
  current = { name, tests: [] };
  suites.push(current);
  body();
  current = null;
}

export function test(name, body) {
  current.tests.push({ name, body });
}

class Skip extends Error {}

/** Marks the running test as skipped, with the reason shown in the output. */
export function skip(reason) {
  throw new Skip(reason);
}

function makeChecker() {
  const state = { checks: 0, failures: [] };
  const fail = (message) => {
    if (state.failures.length < 8) state.failures.push(message);
    else if (state.failures.length === 8) state.failures.push('... more failures not shown');
  };
  const show = (value) => JSON.stringify(value);
  return {
    state,
    ok(condition, message) {
      state.checks += 1;
      if (!condition) fail(message);
    },
    equal(actual, expected, message) {
      state.checks += 1;
      if (actual !== expected) fail(`${message}: expected ${show(expected)}, got ${show(actual)}`);
    },
    same(actual, expected, message) {
      state.checks += 1;
      if (show(actual) !== show(expected)) fail(`${message}: expected ${show(expected)}, got ${show(actual)}`);
    },
    throws(body, pattern, message) {
      state.checks += 1;
      try {
        body();
        fail(`${message}: expected an error matching ${pattern}`);
      } catch (error) {
        if (!pattern.test(error.message)) fail(`${message}: error was "${error.message}"`);
        return error;
      }
      return null;
    },
  };
}

export function fixture(name) {
  return JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
}

/** Zone rules differ between tzdata releases; fixtures say which one they were made with. */
export function requireTzdata(version) {
  if (process.versions.tz !== version) {
    skip(`this Node has tzdata ${process.versions.tz}, the fixture was generated with ${version}`);
  }
}

export async function runAll() {
  const report = [];
  for (const { name, tests } of suites) {
    const results = [];
    for (const { name: testName, body } of tests) {
      const check = makeChecker();
      const started = Date.now();
      let status = 'passed';
      let note = null;
      try {
        await body(check);
        if (check.state.failures.length) status = 'failed';
      } catch (error) {
        if (error instanceof Skip) {
          status = 'skipped';
          note = error.message;
        } else {
          status = 'failed';
          check.state.failures.push(error.stack ?? String(error));
        }
      }
      results.push({ name: testName, status, checks: check.state.checks, note, failures: check.state.failures, ms: Date.now() - started });
    }
    report.push({ name, tests: results });
  }
  return report;
}
