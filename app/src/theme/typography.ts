import type { TextStyle } from 'react-native';

// Spec Part 1.2: sizes are locked per screen-width breakpoint and only the
// in-app preference (85% / 100% / 115%) changes them. System font scaling is
// ignored on purpose (Text sets allowFontScaling={false}).

export type Variant = 'display' | 'h1' | 'h2' | 'h3' | 'body' | 'small' | 'tiny';
export type Weight = '400' | '500' | '600' | '700';
export type FontSizePref = 'small' | 'normal' | 'large';

interface Scale {
  size: number;
  weight: Weight;
  lineHeight: number;
  letterSpacing: number;
}

export const mobileTypography: Record<Variant, Scale> = {
  display: { size: 28, weight: '700', lineHeight: 1.2, letterSpacing: -0.5 },
  h1: { size: 24, weight: '700', lineHeight: 1.3, letterSpacing: -0.25 },
  h2: { size: 20, weight: '600', lineHeight: 1.4, letterSpacing: -0.25 },
  h3: { size: 18, weight: '600', lineHeight: 1.4, letterSpacing: 0 },
  body: { size: 14, weight: '400', lineHeight: 1.6, letterSpacing: 0 },
  small: { size: 13, weight: '500', lineHeight: 1.5, letterSpacing: 0 },
  tiny: { size: 11, weight: '500', lineHeight: 1.4, letterSpacing: 0 },
};

export const tabletTypography: Record<Variant, Scale> = {
  display: { size: 32, weight: '700', lineHeight: 1.2, letterSpacing: -0.5 },
  h1: { size: 28, weight: '700', lineHeight: 1.3, letterSpacing: -0.25 },
  h2: { size: 24, weight: '600', lineHeight: 1.4, letterSpacing: -0.25 },
  h3: { size: 20, weight: '600', lineHeight: 1.4, letterSpacing: 0 },
  body: { size: 16, weight: '400', lineHeight: 1.6, letterSpacing: 0 },
  small: { size: 14, weight: '500', lineHeight: 1.5, letterSpacing: 0 },
  tiny: { size: 12, weight: '500', lineHeight: 1.4, letterSpacing: 0 },
};

export const FONT_SIZE_MULTIPLIER: Record<FontSizePref, number> = {
  small: 0.85,
  normal: 1,
  large: 1.15,
};

export const TABLET_MIN_WIDTH = 480;

// Bundled Inter files (android/app/src/main/assets/fonts). Android picks the
// face by family name, so weight is encoded in the name, not fontWeight.
export const INTER: Record<Weight, string> = {
  '400': 'Inter-Regular',
  '500': 'Inter-Medium',
  '600': 'Inter-SemiBold',
  '700': 'Inter-Bold',
};

export function textStyle(
  variant: Variant,
  width: number,
  pref: FontSizePref,
  weight?: Weight,
): TextStyle {
  const scale = (width < TABLET_MIN_WIDTH ? mobileTypography : tabletTypography)[variant];
  const size = Math.round(scale.size * FONT_SIZE_MULTIPLIER[pref]);
  return {
    fontSize: size,
    lineHeight: Math.round(size * scale.lineHeight),
    letterSpacing: scale.letterSpacing,
    fontFamily: INTER[weight ?? scale.weight],
  };
}
