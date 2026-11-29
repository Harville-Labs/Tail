import {
  ALERT_DELIVERIES,
  ALERT_LEVEL_LABELS,
  ALERT_LEVELS,
  type AlertDelivery,
  AlertLevel,
} from '@tail/domain';
import type { IssueWatchState } from '@tail/server';

export const ALERT_LEVEL_DESCRIPTIONS: Record<AlertLevel, string> = {
  off: 'No email alerts.',
  mentions: 'Only when someone @mentions you or assigns you an issue.',
  participating: 'Issues you reported, are assigned to, commented on, or watch.',
  all: 'Everything from Participating, plus all activity in projects you watch.',
};

export const ALERT_LEVEL_CHOICES = ALERT_LEVELS.map((value) => ({
  value,
  label:
    value === 'participating'
      ? `${ALERT_LEVEL_LABELS[value]} (default)`
      : ALERT_LEVEL_LABELS[value],
  description: ALERT_LEVEL_DESCRIPTIONS[value],
}));

const DELIVERY_LABELS: Record<AlertDelivery, { label: string; description: string }> = {
  immediate: { label: 'Immediately', description: 'One email for each update.' },
  digest: {
    label: 'Daily digest',
    description: 'One email a day with every update since the last.',
  },
};

export const DELIVERY_CHOICES = ALERT_DELIVERIES.map((value) => ({
  value,
  ...DELIVERY_LABELS[value],
}));

export const PROJECT_LEVEL_DEFAULT = 'default';

export const PROJECT_LEVEL_OPTIONS = [
  { value: PROJECT_LEVEL_DEFAULT, label: 'Use my default' },
  ...ALERT_LEVELS.map((value) => ({ value, label: ALERT_LEVEL_LABELS[value] })),
];

/** A project's level override from the form: null means use my default, undefined is invalid. */
export function parseProjectLevel(value: string): AlertLevel | null | undefined {
  if (value === PROJECT_LEVEL_DEFAULT) return null;
  const level = AlertLevel.safeParse(value);
  return level.success ? level.data : undefined;
}

export const DIGEST_HOUR_OPTIONS = Array.from({ length: 24 }, (_, hour) => ({
  value: String(hour),
  label: `${String(hour).padStart(2, '0')}:00`,
}));

/** The zone to show in the form: the browser's when nothing but the default UTC was saved. */
export function initialTimeZone(saved: string, browser: string | undefined): string {
  return saved === 'UTC' && browser ? browser : saved;
}

export const WATCH_STATE_LABELS: Record<IssueWatchState, string> = {
  watching: 'Watching',
  muted: 'Muted',
  participating: 'Participating',
  not_watching: 'Not watching',
};

export type WatchChoice = 'watch' | 'mute' | 'default';

const WATCH_VALUES: Record<WatchChoice, boolean | null> = {
  watch: true,
  mute: false,
  default: null,
};

export function watchChoices(state: IssueWatchState): { value: WatchChoice; label: string }[] {
  if (state === 'watching') {
    return [
      { value: 'default', label: 'Unwatch' },
      { value: 'mute', label: 'Mute' },
    ];
  }
  if (state === 'muted') {
    return [
      { value: 'default', label: 'Unmute' },
      { value: 'watch', label: 'Watch' },
    ];
  }
  return [
    { value: 'watch', label: 'Watch' },
    { value: 'mute', label: 'Mute' },
  ];
}

/** The issue subscription a Watch form asks for: true, false, null, or undefined when invalid. */
export function parseWatchChoice(value: string): boolean | null | undefined {
  return Object.hasOwn(WATCH_VALUES, value) ? WATCH_VALUES[value as WatchChoice] : undefined;
}
