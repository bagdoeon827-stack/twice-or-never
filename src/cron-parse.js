// Cron expression parser. One implementation, switched by dialect flags
// (src/dialects.js), so the same code is exercised by every scheduler.

const MONTH_NAMES = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DOW_NAMES = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

const FIELDS = [
  { key: 'minute', label: 'minute', min: 0, max: 59 },
  { key: 'hour', label: 'hour', min: 0, max: 23 },
  { key: 'dom', label: 'day of month', min: 1, max: 31 },
  { key: 'month', label: 'month', min: 1, max: 12, names: MONTH_NAMES },
  { key: 'dow', label: 'day of week', min: 0, max: 7, names: DOW_NAMES },
];

const MACRO_FIELDS = {
  '@yearly': '0 0 1 1 *',
  '@annually': '0 0 1 1 *',
  '@monthly': '0 0 1 * *',
  '@weekly': '0 0 * * 0',
  '@daily': '0 0 * * *',
  '@midnight': '0 0 * * *',
  '@hourly': '0 * * * *',
  '@every_minute': '* * * * *',
};

/** A syntax error tied to a character span of the text that was parsed. */
export class CronSyntaxError extends Error {
  constructor(message, start, end, fieldKey = null) {
    super(message);
    this.name = 'CronSyntaxError';
    this.start = start;
    this.end = end;
    this.fieldKey = fieldKey;
  }
}

function tokenize(text) {
  const tokens = [];
  const pattern = /\S+/g;
  let match;
  while ((match = pattern.exec(text))) tokens.push({ text: match[0], start: match.index, end: match.index + match[0].length });
  return tokens;
}

function parseNumber(text, field, at) {
  const fail = (message) => {
    throw new CronSyntaxError(message, at, at + Math.max(text.length, 1), field.key);
  };
  if (text === '') fail(`The ${field.label} field has an empty value here.`);
  if (/^\d+$/.test(text)) return Number(text);
  if (text === '?') fail(`The ${field.label} field: "?" is not part of this scheduler's syntax. Use "*".`);
  if (field.names) {
    const index = field.names.indexOf(text.toLowerCase());
    if (index >= 0) return index + field.min;
    fail(`The ${field.label} field: "${text}" is not a number or a three-letter name (${field.names[0]} to ${field.names.at(-1)}).`);
  }
  return fail(`The ${field.label} field: "${text}" is not a number.`);
}

function fieldMax(field, dialect) {
  return field.key === 'dow' && !dialect.sundaySeven ? 6 : field.max;
}

function checkBounds(value, field, dialect, at, length) {
  const max = fieldMax(field, dialect);
  if (value >= field.min && value <= max) return;
  let message = `The ${field.label} field: ${value} is out of range (${field.min} to ${max}).`;
  if (field.key === 'dow' && value === 7 && !dialect.sundaySeven) {
    message = 'The day of week field: 7 is not accepted by this scheduler (0 to 6). Use 0 for Sunday.';
  }
  throw new CronSyntaxError(message, at, at + length, field.key);
}

function parseStep(text, field, at) {
  if (!/^\d+$/.test(text)) {
    throw new CronSyntaxError(`The ${field.label} field: the step "${text}" is not a number.`, at, at + Math.max(text.length, 1), field.key);
  }
  const step = Number(text);
  if (step === 0) throw new CronSyntaxError(`The ${field.label} field: a step of 0 never advances. Use 1 or more.`, at, at + text.length, field.key);
  return step;
}

// One comma-separated item: "*", "*/5", "7", "1-5", "1-5/2", "5/10", "?", "2~8".
function parseItem(text, field, dialect, at) {
  const fail = (message) => {
    throw new CronSyntaxError(message, at, at + Math.max(text.length, 1), field.key);
  };
  const max = fieldMax(field, dialect);
  if (text === '') fail(`The ${field.label} field has an empty list item (check for a stray comma).`);

  if (text.includes('~')) {
    if (!dialect.randomRange) fail(`The ${field.label} field: "~" (random value) is a cronie extension that this scheduler does not accept.`);
    const [lowText, highText, extra] = text.split('~');
    if (extra !== undefined || text.includes('/')) fail(`The ${field.label} field: "${text}" is not a valid random range. Write low~high.`);
    const low = lowText === '' ? field.min : parseNumber(lowText, field, at);
    const high = highText === '' ? max : parseNumber(highText, field, at + lowText.length + 1);
    checkBounds(low, field, dialect, at, text.length);
    checkBounds(high, field, dialect, at, text.length);
    if (low > high) fail(`The ${field.label} field: the random range ${text} runs backwards.`);
    return { low, high, step: 1, star: false, random: true };
  }

  const slash = text.indexOf('/');
  const rangeText = slash < 0 ? text : text.slice(0, slash);
  const step = slash < 0 ? 1 : parseStep(text.slice(slash + 1), field, at + slash + 1);

  if (rangeText === '*' || (rangeText === '?' && dialect.questionMark)) {
    return { low: field.min, high: max, step, star: true, random: false };
  }

  const dash = rangeText.indexOf('-');
  if (dash < 0) {
    const value = parseNumber(rangeText, field, at);
    checkBounds(value, field, dialect, at, rangeText.length);
    if (slash < 0) return { low: value, high: value, step: 1, star: false, random: false };
    if (dialect.singleStep === 'reject') {
      fail(`The ${field.label} field: "${text}" has a step without a range, which this cron rejects. Write ${value}-${max}/${step}.`);
    }
    return { low: value, high: max, step, star: false, random: false };
  }

  const lowText = rangeText.slice(0, dash);
  const highText = rangeText.slice(dash + 1);
  if (highText.includes('-')) fail(`The ${field.label} field: "${rangeText}" has more than one hyphen.`);
  const low = parseNumber(lowText, field, at);
  let high = parseNumber(highText, field, at + dash + 1);
  if (field.key === 'dow' && dialect.dowRangeToZero && low > high && high === 0) high = 7;
  checkBounds(low, field, dialect, at, lowText.length);
  checkBounds(high, field, dialect, at + dash + 1, highText.length);
  if (low > high) fail(`The ${field.label} field: the range ${rangeText} runs backwards (${low} is after ${high}).`);
  return { low, high, step, star: false, random: false };
}

function isStar(items, text, dialect) {
  if (dialect.starRule === 'leading-star') return text.startsWith('*');
  if (dialect.starRule === 'plain-star') return items.some((item) => item.star && item.step === 1);
  return text === '*';
}

function parseField(token, field, dialect) {
  const size = field.key === 'dow' ? 7 : field.max + 1;
  const values = new Array(size).fill(false);
  const items = [];
  let cursor = token.start;
  for (const part of token.text.split(',')) {
    const item = parseItem(part, field, dialect, cursor);
    items.push(item);
    for (let value = item.low; value <= item.high; value += item.step) {
      values[field.key === 'dow' ? value % 7 : value] = true;
    }
    cursor += part.length + 1;
  }
  return {
    values,
    star: isStar(items, token.text, dialect),
    random: items.some((item) => item.random),
    text: token.text,
    start: token.start,
    end: token.end,
  };
}

function buildSchedule(tokens, dialect, expression) {
  const parsed = FIELDS.map((field, index) => parseField(tokens[index], field, dialect));
  const [minute, hour, dom, month, dow] = parsed;
  return {
    kind: 'calendar',
    expression,
    minute: minute.values,
    hour: hour.values,
    dom: dom.values,
    month: month.values,
    dow: dow.values,
    minuteStar: minute.star,
    hourStar: hour.star,
    domStar: dom.star,
    dowStar: dow.star,
    randomized: parsed.some((field) => field.random),
    fields: parsed.map(({ text, start, end }) => ({ text, start, end })),
    fieldTexts: parsed.map((field) => field.text),
  };
}

function parseMacro(tokens, dialect) {
  const macro = tokens[0];
  const name = macro.text;
  const known = dialect.macros;
  const fail = (message) => {
    throw new CronSyntaxError(message, macro.start, macro.end, 'macro');
  };

  if (dialect.secondsInterval && /^@\d+$/.test(name)) {
    const seconds = Number(name.slice(1));
    if (seconds <= 0) fail('The interval after "@" must be a positive number of seconds.');
    return { schedule: { kind: 'interval', expression: name, seconds }, consumed: macro.end };
  }
  if (known.length === 0) fail(`This scheduler does not support "${name}" or any other @ shortcut. Write the five fields.`);
  if (!known.includes(name)) fail(`Unknown shortcut "${name}". This scheduler knows: ${known.join(', ')}.`);

  if (name === '@reboot') return { schedule: { kind: 'reboot', expression: name }, consumed: macro.end };
  if (name === '@every_second') return { schedule: { kind: 'interval', expression: name, seconds: 1 }, consumed: macro.end };
  if (name === '@every') {
    const duration = tokens[1];
    if (!duration || !/^(\d+(\.\d+)?(ns|us|µs|ms|s|m|h))+$/.test(duration.text)) {
      throw new CronSyntaxError('"@every" needs a duration such as 90m or 1h30m.', macro.start, duration ? duration.end : macro.end, 'macro');
    }
    return { schedule: { kind: 'interval', expression: `${name} ${duration.text}`, duration: duration.text }, consumed: duration.end };
  }

  const fieldTokens = tokenize(MACRO_FIELDS[name]).map((token) => ({ ...token, start: macro.start, end: macro.end }));
  const schedule = buildSchedule(fieldTokens, dialect, name);
  schedule.macro = name;
  schedule.fields = [{ text: name, start: macro.start, end: macro.end }];
  return { schedule, consumed: macro.end };
}

/**
 * Parses the schedule at the start of `text`.
 * @returns {{schedule: object, rest: string}} `rest` is whatever follows the
 *   schedule (user and command in a crontab line).
 * @throws {CronSyntaxError}
 */
export function parseSchedule(text, dialect) {
  const tokens = tokenize(text);
  if (tokens.length === 0) throw new CronSyntaxError('Nothing to parse.', 0, 0);

  if (tokens[0].text.startsWith('@')) {
    const { schedule, consumed } = parseMacro(tokens, dialect);
    return { schedule, rest: text.slice(consumed).trim() };
  }

  if (tokens.length < 5) {
    const missing = FIELDS.slice(tokens.length).map((field) => field.label).join(', ');
    throw new CronSyntaxError(
      `Only ${tokens.length} of 5 time fields found. Missing: ${missing}.`,
      tokens[0].start,
      tokens.at(-1).end,
    );
  }
  const expression = text.slice(tokens[0].start, tokens[4].end);
  const schedule = buildSchedule(tokens, dialect, expression);
  return { schedule, rest: text.slice(tokens[4].end).trim() };
}
