// Alpha Cloud design tokens (spec Part 1.1). Dark is the default.
export interface Tokens {
  accent: string;
  /** Text and icons placed on an accent background. */
  onAccent: string;
  bg: string;
  surface: string;
  /** Pressed rows, tracks of progress bars, skeletons. */
  surfaceAlt: string;
  border: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  success: string;
  warning: string;
  error: string;
  info: string;
  overlay: string;
}

export const darkTokens: Tokens = {
  accent: '#00D9FF',
  onAccent: '#0F1419',
  bg: '#0F1419',
  surface: '#1A1F28',
  surfaceAlt: '#222934',
  border: '#252D37',
  textPrimary: '#FFFFFF',
  textSecondary: '#8B95A8',
  textMuted: '#5A6370',
  success: '#10B981',
  warning: '#F59E0B',
  error: '#EF4444',
  info: '#3B82F6',
  overlay: 'rgba(0,0,0,0.6)',
};

export const lightTokens: Tokens = {
  accent: '#0891B2',
  onAccent: '#FFFFFF',
  bg: '#FFFFFF',
  surface: '#F9FAFB',
  surfaceAlt: '#F1F3F5',
  border: '#E5E7EB',
  textPrimary: '#0F1419',
  textSecondary: '#6B7280',
  textMuted: '#9CA3AF',
  success: '#10B981',
  warning: '#F59E0B',
  error: '#EF4444',
  info: '#3B82F6',
  overlay: 'rgba(15,20,25,0.45)',
};

export const tokens = { dark: darkTokens, light: lightTokens };

export type ThemeMode = 'dark' | 'light';

/** Adds an alpha channel to a #RRGGBB colour. */
export function withAlpha(hex: string, alpha: number): string {
  const a = Math.round(Math.min(Math.max(alpha, 0), 1) * 255)
    .toString(16)
    .padStart(2, '0');
  return `${hex}${a}`;
}
