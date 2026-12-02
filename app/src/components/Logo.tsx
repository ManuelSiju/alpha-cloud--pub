import React from 'react';
import { Image, StyleSheet, type StyleProp, type ImageStyle } from 'react-native';
import Animated from 'react-native-reanimated';
import { useTokens } from '../theme';

interface LogoProps {
  size?: number;
  style?: StyleProp<ImageStyle>;
  animatedStyle?: any;
  /** Line colour. Defaults to the theme's main text colour. */
  color?: string;
}

// Transparent line-art version of the app logo, tinted to match the theme so it
// sits cleanly on light and dark backgrounds.
const MARK = require('../assets/images/alphacloud-mark.png');

export default function Logo({ size = 80, style, animatedStyle, color }: LogoProps) {
  const t = useTokens();
  return (
    <Animated.View style={[styles.container, { width: size, height: size }, animatedStyle]}>
      <Image
        source={MARK}
        style={[{ width: size, height: size, tintColor: color ?? t.textPrimary }, style]}
        resizeMode="contain"
      />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: { alignItems: 'center', justifyContent: 'center' },
});
