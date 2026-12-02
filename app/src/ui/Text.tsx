import React from 'react';
import {
  StyleSheet,
  Text as RNText,
  useWindowDimensions,
  type TextProps as RNTextProps,
} from 'react-native';
import { useSettingsStore } from '../store/settingsStore';
import { textStyle, useTokens, type Variant, type Weight } from '../theme';

export interface TextProps extends RNTextProps {
  variant?: Variant;
  weight?: Weight;
  color?: string;
  center?: boolean;
}

/** Every piece of text in the app goes through this (spec 3.1). */
export default function Text({
  variant = 'body',
  weight,
  color,
  center,
  style,
  ...rest
}: TextProps) {
  const t = useTokens();
  const { width } = useWindowDimensions();
  const pref = useSettingsStore((s) => s.fontSize);
  return (
    <RNText
      allowFontScaling={false}
      {...rest}
      style={[
        textStyle(variant, width, pref, weight),
        { color: color ?? t.textPrimary },
        center && styles.center,
        style,
      ]}
    />
  );
}

const styles = StyleSheet.create({
  center: { textAlign: 'center' },
});
