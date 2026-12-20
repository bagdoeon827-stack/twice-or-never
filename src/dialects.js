// Syntax differences between the cron parsers this tool models.
// Each flag was read from the parser source named in src/evidence.js.

const VIXIE_MACROS = ['@reboot', '@yearly', '@annually', '@monthly', '@weekly', '@daily', '@midnight', '@hourly'];

// singleStep: what `5/10` means. 'reject', or 'to-max' (5, 15, 25 ... up to the field maximum).
// starRule: when a day field counts as "any day" for the day-of-month / day-of-week rule.
//   'leading-star': the field text starts with `*` (a bare star and a star with a step both count).
//   'plain-star':   a `*` or `?` item with no step, or step 1 (a star with a larger step does not count).
//   'posix':        the field is exactly `*`.
export const DIALECTS = {
  cronie: {
    id: 'cronie',
    macros: VIXIE_MACROS,
    sundaySeven: true,
    questionMark: false,
    singleStep: 'reject',
    randomRange: true,
    dowRangeToZero: true,
    leadingDash: true,
    starRule: 'leading-star',
  },
  debian: {
    id: 'debian',
    macros: VIXIE_MACROS,
    sundaySeven: true,
    questionMark: false,
    singleStep: 'reject',
    randomRange: false,
    dowRangeToZero: false,
    leadingDash: false,
    starRule: 'leading-star',
  },
  bsd: {
    id: 'bsd',
    macros: [...VIXIE_MACROS, '@every_minute', '@every_second'],
    secondsInterval: true,
    sundaySeven: true,
    questionMark: false,
    singleStep: 'to-max',
    randomRange: false,
    dowRangeToZero: false,
    leadingDash: false,
    starRule: 'leading-star',
  },
  macos: {
    id: 'macos',
    macros: VIXIE_MACROS,
    sundaySeven: true,
    questionMark: false,
    singleStep: 'to-max',
    randomRange: false,
    dowRangeToZero: false,
    leadingDash: false,
    starRule: 'leading-star',
  },
  robfig: {
    id: 'robfig',
    macros: ['@yearly', '@annually', '@monthly', '@weekly', '@daily', '@midnight', '@hourly', '@every'],
    sundaySeven: false,
    questionMark: true,
    singleStep: 'to-max',
    randomRange: false,
    dowRangeToZero: false,
    leadingDash: false,
    starRule: 'plain-star',
  },
  github: {
    id: 'github',
    macros: [],
    sundaySeven: false,
    questionMark: false,
    singleStep: 'to-max',
    randomRange: false,
    dowRangeToZero: false,
    leadingDash: false,
    starRule: 'posix',
  },
};
