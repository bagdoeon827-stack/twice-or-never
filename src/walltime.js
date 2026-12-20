// Calendar arithmetic on wall-clock readings.
// A wall reading is stored as "fake UTC" milliseconds: the number Date.UTC
// would return for the same year, month, day, hour and minute.

export const MINUTE = 60_000;
export const HOUR = 3_600_000;
export const DAY = 86_400_000;

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function wallFields(wallMs) {
  const d = new Date(wallMs);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
    second: d.getUTCSeconds(),
    weekday: d.getUTCDay(),
  };
}

export function startOfWallDay(wallMs) {
  return Math.floor(wallMs / DAY) * DAY;
}

const pad = (n) => String(n).padStart(2, '0');

/** "02:30" */
export function formatClock(wallMs) {
  const f = wallFields(wallMs);
  return `${pad(f.hour)}:${pad(f.minute)}`;
}

/** "Sun 14 Mar 2027" */
export function formatDate(wallMs) {
  const f = wallFields(wallMs);
  return `${WEEKDAYS[f.weekday]} ${f.day} ${MONTHS[f.month - 1]} ${f.year}`;
}

/** "14 Mar" */
export function formatShortDate(wallMs) {
  const f = wallFields(wallMs);
  return `${f.day} ${MONTHS[f.month - 1]}`;
}

/** "2027-03-14" */
export function formatIsoDate(wallMs) {
  const f = wallFields(wallMs);
  return `${f.year}-${pad(f.month)}-${pad(f.day)}`;
}

/** "UTC-05:00", "UTC+05:45", "UTC" */
export function formatOffset(offsetSeconds) {
  if (offsetSeconds === 0) return 'UTC';
  const sign = offsetSeconds < 0 ? '-' : '+';
  const abs = Math.abs(offsetSeconds);
  return `UTC${sign}${pad(Math.floor(abs / 3600))}:${pad(Math.floor((abs % 3600) / 60))}`;
}

/** "1 hour", "30 minutes", "2 hours" */
export function formatDuration(seconds) {
  const minutes = Math.round(Math.abs(seconds) / 60);
  if (minutes % 60 === 0) {
    const hours = minutes / 60;
    return hours === 1 ? '1 hour' : `${hours} hours`;
  }
  return minutes === 1 ? '1 minute' : `${minutes} minutes`;
}

export const monthName = (month) => MONTHS[month - 1];
