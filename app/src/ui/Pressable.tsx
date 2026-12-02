import React from 'react';
import {
  Pressable as RNPressable,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { DURATION, useMotion } from '../utils/motion';
import { haptic } from '../utils/haptics';

const AnimatedPressable = Animated.createAnimatedComponent(RNPressable);

export interface ScalePressableProps extends Omit<PressableProps, 'style'> {
  style?: StyleProp<ViewStyle>;
  /** Scale while pressed (spec: 1.0 → 0.95 → 1.0, 150ms). */
  pressScale?: number;
  hapticOnPress?: boolean;
}

/** Pressable with the spec's press-scale feedback and optional light haptic. */
export default function ScalePressable({
  style,
  pressScale = 0.96,
  hapticOnPress = false,
  onPressIn,
  onPressOut,
  onPress,
  children,
  ...rest
}: ScalePressableProps) {
  const scale = useSharedValue(1);
  const { timing } = useMotion();
  const animated = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));

  return (
    <AnimatedPressable
      {...rest}
      onPressIn={(e) => {
        scale.value = timing(pressScale, DURATION.fast);
        onPressIn?.(e);
      }}
      onPressOut={(e) => {
        scale.value = timing(1, DURATION.fast);
        onPressOut?.(e);
      }}
      onPress={(e) => {
        if (hapticOnPress) {
          haptic.light();
        }
        onPress?.(e);
      }}
      style={[style, animated]}
    >
      {children}
    </AnimatedPressable>
  );
}
