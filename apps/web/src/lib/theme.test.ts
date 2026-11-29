import { describe, expect, test } from 'bun:test';
import { isDark, parseTheme } from './theme.ts';

describe('theme', () => {
  test('an unknown stored value falls back to the system setting', () => {
    expect(parseTheme('dark')).toBe('dark');
    expect(parseTheme('purple')).toBe('system');
    expect(parseTheme(null)).toBe('system');
  });

  test('system follows the OS, explicit choices win', () => {
    expect(isDark('system', true)).toBe(true);
    expect(isDark('system', false)).toBe(false);
    expect(isDark('light', true)).toBe(false);
    expect(isDark('dark', false)).toBe(true);
  });
});
