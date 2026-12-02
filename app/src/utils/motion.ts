import { useCallback } from 'react';
import { Easing, withSpring, withTiming } from 'react-native-reanimated';
import { useReduceMotion } from '../theme';

// Spec 5.0.1: 150-300ms, ease-out cubic, subtle. Everything collapses to an
// instant change when reduced motion is on (spec 5.1.7).
export const DURATION = { fast: 150, base: 250, slow: 300 };
export const EASE_OUT = Easing.out(Easing.cubic);

export function useMotion() {
  const reduce = useReduceMotion();

  const timing = useCallback(
    (value: number, duration: number = DURATION.base) => {
      'worklet';
      return withTiming(value, { duration: reduce ? 0 : duration, easing: EASE_OUT });
    },
    [reduce],
  );

  const spring = useCallback(
    (value: number) => {
      'worklet';
      return reduce
        ? withTiming(value, { duration: 0 })
        : withSpring(value, { damping: 15, stiffness: 220, mass: 1 });
    },
    [reduce],
  );

  return { reduce, timing, spring };
}
