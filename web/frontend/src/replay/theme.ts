/**
 * The replay's light and dark themes. The reader picks Light, Dark or Auto
 * (follow the OS); Auto is the default.
 */
import { config } from '../analysis/config';

export type ThemeMode = 'light' | 'dark' | 'system';

/** The reader's saved choice, Auto when there is none. */
export function savedThemeMode(): ThemeMode {
  return config.getPreferences().theme ?? 'system';
}

/** Whether the page draws light: the reader's choice, or in Auto the OS's. */
export function isLightTheme(mode: ThemeMode, osPrefersLight: boolean): boolean {
  return mode === 'system' ? osPrefersLight : mode === 'light';
}

/** The browser chrome's colour (`<meta name="theme-color">`) for each theme. */
export const THEME_COLOUR = { light: '#f2f0e9', dark: '#0a0f1a' } as const;
