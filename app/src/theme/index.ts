import { useColorScheme } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { useSettingsStore } from '../store/settingsStore';
import { tokens, type ThemeMode, type Tokens } from './colors';

export { tokens, darkTokens, lightTokens, withAlpha } from './colors';
export type { Tokens, ThemeMode } from './colors';
export { spacing, borderRadius, shadows, layout } from './spacing';
export { textStyle, INTER } from './typography';
export type { Variant, Weight, FontSizePref } from './typography';

/** The resolved theme: user choice, or the phone's setting when "System". */
export function useThemeMode(): ThemeMode {
  const pref = useSettingsStore((s) => s.themePref);
  const system = useColorScheme();
  if (pref === 'system') {
    return system === 'light' ? 'light' : 'dark';
  }
  return pref;
}

export function useTokens(): Tokens {
  return tokens[useThemeMode()];
}

/** True when animations should be skipped (phone setting or in-app toggle). */
export function useReduceMotion(): boolean {
  const system = useReducedMotion();
  const inApp = useSettingsStore((s) => s.reduceMotion);
  return system || inApp;
}
