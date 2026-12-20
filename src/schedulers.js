// The schedulers the tool can answer for. A scheduler is listed here only if
// its behaviour around clock changes was read in a primary source; the
// sources are in src/evidence.js under the same ids.

import { DIALECTS } from './dialects.js';
import { simulateIsc } from './engine-isc.js';
import { simulateBsd } from './engine-bsd.js';
import { simulateRobfig } from './engine-robfig.js';
import { simulateSystemd } from './engine-systemd.js';
import { simulateGithub } from './engine-github.js';

// name: as shown in lists. short: inside a sentence ("handled by systemd").
// on: how a sentence about it starts ("As a systemd timer it runs once").
// cronTz: what a CRON_TZ= line does. 'honoured', 'ignored' (only passed to the
// command) or 'rejected'.
// clocks: which clock the schedule can be read on, with the wording this
// scheduler uses for it. The first entry is the default.
// overlapUndocumented: the primary source does not say what happens to a wall
// time that occurs twice.
export const SCHEDULERS = [
  {
    id: 'cronie',
    name: 'cronie',
    short: 'cronie',
    on: 'On cronie',
    summary: 'crond from the cronie project',
    dialect: DIALECTS.cronie,
    cronTz: 'honoured',
    zoneField: 'the host time zone',
    clocks: [
      { id: 'zone', label: 'Host clock is set to this zone' },
      { id: 'utc', label: 'Host clock is set to UTC' },
    ],
    simulate: (jobs, env, from, to) => simulateIsc(jobs, { ...env, flavour: 'cronie' }, from, to),
  },
  {
    id: 'debian',
    name: 'Debian cron',
    short: 'Debian cron',
    on: 'On Debian cron',
    summary: 'the cron package of Debian (3.0pl1 with Debian patches)',
    dialect: DIALECTS.debian,
    cronTz: 'ignored',
    zoneField: 'the host time zone',
    clocks: [
      { id: 'zone', label: 'Host clock is set to this zone' },
      { id: 'utc', label: 'Host clock is set to UTC' },
    ],
    simulate: (jobs, env, from, to) => simulateIsc(withoutOwnZones(jobs), { ...env, flavour: 'debian' }, from, to),
  },
  {
    id: 'freebsd',
    name: 'FreeBSD cron',
    short: 'FreeBSD cron',
    on: 'On FreeBSD cron',
    summary: 'cron with -s, the rc.conf default (cron_dst="YES")',
    dialect: DIALECTS.bsd,
    cronTz: 'ignored',
    zoneField: 'the host time zone',
    clocks: [
      { id: 'zone', label: 'Host clock is set to this zone' },
      { id: 'utc', label: 'Host clock is set to UTC' },
    ],
    simulate: (jobs, env, from, to) => simulateBsd(jobs, { ...env, dstHandling: true }, from, to),
  },
  {
    id: 'macos',
    name: 'macOS cron',
    short: 'macOS cron',
    on: 'On macOS cron',
    summary: 'cron as launchd starts it, also FreeBSD cron with -o',
    dialect: DIALECTS.macos,
    cronTz: 'ignored',
    zoneField: 'the host time zone',
    clocks: [
      { id: 'zone', label: 'Host clock is set to this zone' },
      { id: 'utc', label: 'Host clock is set to UTC' },
    ],
    simulate: (jobs, env, from, to) => simulateBsd(jobs, { ...env, dstHandling: false }, from, to),
  },
  {
    id: 'kubernetes',
    name: 'Kubernetes CronJob',
    short: 'Kubernetes',
    on: 'As a Kubernetes CronJob',
    summary: 'schedules computed by robfig/cron v3.0.1',
    dialect: DIALECTS.robfig,
    cronTz: 'rejected',
    zoneField: '.spec.timeZone',
    yamlInput: true,
    clocks: [
      { id: 'zone', label: '.spec.timeZone is this zone' },
      { id: 'utc', label: '.spec.timeZone is Etc/UTC' },
    ],
    simulate: simulateRobfig,
  },
  {
    id: 'systemd',
    name: 'systemd timer',
    short: 'systemd',
    on: 'As a systemd timer',
    summary: 'each line checked as its OnCalendar= equivalent',
    dialect: DIALECTS.debian,
    cronTz: 'ignored',
    zoneField: 'the zone at the end of OnCalendar=',
    yamlInput: true,
    showsOnCalendar: true,
    clocks: [
      { id: 'zone', label: 'OnCalendar= uses this zone' },
      { id: 'utc', label: 'OnCalendar= ends with UTC' },
    ],
    simulate: simulateSystemd,
  },
  {
    id: 'github',
    name: 'GitHub Actions',
    short: 'GitHub Actions',
    on: 'On GitHub Actions',
    summary: 'on.schedule in a workflow file',
    dialect: DIALECTS.github,
    cronTz: 'rejected',
    zoneField: 'the timezone key of the schedule',
    yamlInput: true,
    overlapUndocumented: true,
    clocks: [
      { id: 'utc', label: 'No timezone key (UTC)' },
      { id: 'zone', label: 'timezone is this zone' },
    ],
    simulate: simulateGithub,
  },
];

function withoutOwnZones(jobs) {
  return jobs.map((job) => ({ ...job, zone: null }));
}

export function schedulerById(id) {
  return SCHEDULERS.find((scheduler) => scheduler.id === id) ?? SCHEDULERS[0];
}

/** Schedulers that are not modelled, stated wherever coverage is described. */
export const NOT_COVERED = [
  'Quartz and Spring @Scheduled',
  'AWS EventBridge Scheduler',
  'Google Cloud Scheduler',
  'Azure Functions timers',
  'Jenkins',
  'Apache Airflow',
  'anacron, fcron, dcron and busybox crond',
  'Windows Task Scheduler',
];
