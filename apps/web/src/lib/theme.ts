export const THEMES = ['system', 'light', 'dark'] as const;
export type Theme = (typeof THEMES)[number];

export const THEME_STORAGE_KEY = 'tail-theme';

export function parseTheme(value: string | null | undefined): Theme {
  return THEMES.find((t) => t === value) ?? 'system';
}

export function isDark(theme: Theme, prefersDark: boolean): boolean {
  return theme === 'dark' || (theme === 'system' && prefersDark);
}
