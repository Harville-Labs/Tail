import { describe, expect, test } from 'bun:test';
import {
  DIGEST_HOUR_OPTIONS,
  initialTimeZone,
  parseProjectLevel,
  parseWatchChoice,
  watchChoices,
} from './alerts.ts';

describe('email alert form helpers', () => {
  test('a project level of default clears the override and an unknown level is invalid', () => {
    expect(parseProjectLevel('default')).toBeNull();
    expect(parseProjectLevel('mentions')).toBe('mentions');
    expect(parseProjectLevel('loud')).toBeUndefined();
  });

  test('digest hours cover the whole day as two-digit local times', () => {
    expect(DIGEST_HOUR_OPTIONS).toHaveLength(24);
    expect(DIGEST_HOUR_OPTIONS[0]).toEqual({ value: '0', label: '00:00' });
    expect(DIGEST_HOUR_OPTIONS[23]).toEqual({ value: '23', label: '23:00' });
  });

  test('the browser time zone replaces only the default UTC', () => {
    expect(initialTimeZone('UTC', 'Europe/Berlin')).toBe('Europe/Berlin');
    expect(initialTimeZone('UTC', undefined)).toBe('UTC');
    expect(initialTimeZone('America/Chicago', 'Europe/Berlin')).toBe('America/Chicago');
  });

  test('the watch control offers the two states you are not in', () => {
    expect(watchChoices('watching').map((c) => c.value)).toEqual(['default', 'mute']);
    expect(watchChoices('muted').map((c) => c.value)).toEqual(['default', 'watch']);
    expect(watchChoices('participating').map((c) => c.value)).toEqual(['watch', 'mute']);
    expect(watchChoices('not_watching').map((c) => c.value)).toEqual(['watch', 'mute']);
  });

  test('watch choices map to watch, mute, and back to default', () => {
    expect(parseWatchChoice('watch')).toBe(true);
    expect(parseWatchChoice('mute')).toBe(false);
    expect(parseWatchChoice('default')).toBeNull();
    expect(parseWatchChoice('toString')).toBeUndefined();
  });
});
