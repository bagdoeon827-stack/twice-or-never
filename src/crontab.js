// Splits pasted text into jobs. Accepts a real crontab (comments, blank
// lines, NAME=value lines, optional user column) and, for schedulers that
// are configured in YAML, lines such as `schedule: "0 2 * * *"`.

import { parseSchedule, CronSyntaxError } from './cron-parse.js';
import { isKnownZone } from './zones.js';

const ENV_LINE = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/;
// robfig/cron's own syntax for a per-schedule zone: "CRON_TZ=Asia/Tokyo 0 6 * * *".
const INLINE_ZONE = /^(CRON_)?TZ=\S+\s+[\d*@?]/;
const YAML_SCHEDULE = /^-?\s*(?:schedule|cron)\s*:\s*(.*)$/i;
const YAML_OTHER = /^-?\s*[A-Za-z_][\w.-]*\s*:(\s.*)?$/;
const USUAL_SYSTEM_USERS = new Set(['root', 'www-data', 'nobody', 'daemon', 'postgres', 'mysql']);

function unquote(value) {
  const trimmed = value.trim();
  const quote = trimmed[0];
  if ((quote === '"' || quote === "'") && trimmed.endsWith(quote) && trimmed.length >= 2) return trimmed.slice(1, -1);
  return trimmed;
}

/** Guesses whether job lines carry a user column, as /etc/crontab and /etc/cron.d files do. */
export function looksLikeSystemCrontab(text) {
  return text.split('\n').some((line) => {
    const tokens = line.trim().split(/\s+/);
    if (tokens[0]?.startsWith('@')) return USUAL_SYSTEM_USERS.has(tokens[1]);
    return tokens.length > 6 && /^[\d*]/.test(tokens[0]) && USUAL_SYSTEM_USERS.has(tokens[5]);
  });
}

// A short name for a job: the program it starts, without its directory.
function shortLabel(command, expression) {
  const program = command.split(/\s+/).find((word) => /[A-Za-z]/.test(word) && !/^\w+=/.test(word) && !/^[[({!]/.test(word));
  if (!program) return expression;
  return program.split('/').filter(Boolean).at(-1) ?? expression;
}

function envNote(name, value, scheduler) {
  if (name === 'CRON_TZ') {
    if (scheduler.cronTz === 'honoured') {
      return isKnownZone(value) ? null : `CRON_TZ=${value}: the browser does not know this time zone, so the lines below it are checked in the selected zone instead.`;
    }
    if (scheduler.cronTz === 'rejected') return `${scheduler.name} rejects CRON_TZ and TZ in a schedule. Set the time zone with the control above (${scheduler.zoneField}).`;
    return `${scheduler.name} does not read CRON_TZ for scheduling. It only passes it to the command. Times are checked in the scheduler's own zone.`;
  }
  if (name === 'TZ' && scheduler.cronTz !== 'rejected') {
    return 'TZ is only passed to the command. It does not change when the job is scheduled.';
  }
  if (name === 'TZ') return `${scheduler.name} rejects CRON_TZ and TZ in a schedule. Set the time zone with the control above (${scheduler.zoneField}).`;
  if (name === 'RANDOM_DELAY' && scheduler.id === 'cronie') {
    return 'RANDOM_DELAY shifts every job below by a random number of minutes that cronie fixes when it starts. The results here do not include that shift.';
  }
  return null;
}

/**
 * @param {string} text pasted crontab
 * @param {object} scheduler entry from src/schedulers.js
 * @param {{userColumn?: boolean}} options
 * @returns {{jobs: object[], lines: object[]}} `lines` has one record per
 *   input line (type: blank, comment, env, job, error, ignored).
 */
export function parseCrontab(text, scheduler, options = {}) {
  const lines = [];
  const jobs = [];
  let cronTz = null;

  text.split('\n').forEach((raw, index) => {
    const number = index + 1;
    const indent = raw.length - raw.trimStart().length;
    let body = raw.trim();
    const record = { number, raw, type: 'blank' };
    lines.push(record);
    if (body === '') return;
    if (body.startsWith('#')) {
      record.type = 'comment';
      return;
    }

    let offset = indent;
    const yaml = scheduler.yamlInput ? body.match(YAML_SCHEDULE) : null;
    if (yaml) {
      const value = unquote(yaml[1]);
      offset += body.indexOf(value, body.indexOf(':') + 1);
      body = value;
    } else if (scheduler.yamlInput && YAML_OTHER.test(body) && !/^[\d*@?]/.test(body)) {
      record.type = 'ignored';
      record.note = 'Not a schedule line. Only lines with a cron expression are checked.';
      return;
    }

    if (INLINE_ZONE.test(body)) {
      record.type = 'error';
      record.error = {
        message: `${scheduler.name}: a TZ= or CRON_TZ= prefix inside the schedule is ${scheduler.cronTz === 'rejected' ? 'rejected' : 'not supported'}. Remove it and set the zone with the control above.`,
        start: offset,
        end: offset + body.indexOf(' '),
      };
      return;
    }

    const env = body.match(ENV_LINE);
    if (env && !yaml) {
      const [, name, rawValue] = env;
      const value = unquote(rawValue);
      record.type = 'env';
      record.name = name;
      record.value = value;
      record.note = envNote(name, value, scheduler);
      if (name === 'CRON_TZ' && scheduler.cronTz === 'honoured') cronTz = isKnownZone(value) ? value : null;
      return;
    }

    const notes = [];
    if (body.startsWith('-') && scheduler.dialect.leadingDash) {
      body = body.slice(1);
      offset += 1;
      notes.push('The leading "-" only turns off syslog logging for this job in cronie.');
    }

    try {
      const { schedule, rest } = parseSchedule(body, scheduler.dialect);
      let user = null;
      let command = rest;
      if (options.userColumn) {
        const split = rest.match(/^(\S+)\s*(.*)$/);
        if (split) [, user, command] = split;
      }
      if (schedule.fields) {
        schedule.fields = schedule.fields.map((field) => ({ ...field, start: field.start + offset, end: field.end + offset }));
      }
      const job = {
        id: `L${number}`,
        lineNumber: number,
        raw,
        schedule,
        user,
        command,
        label: shortLabel(command, schedule.expression),
        cronTz,
        notes,
      };
      record.type = 'job';
      record.job = job;
      jobs.push(job);
    } catch (error) {
      if (!(error instanceof CronSyntaxError)) throw error;
      record.type = 'error';
      record.error = { message: error.message, start: error.start + offset, end: error.end + offset, fieldKey: error.fieldKey };
    }
  });

  return { jobs, lines };
}
