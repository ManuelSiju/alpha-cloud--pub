import { useCallback, useEffect } from 'react';
import {
  useSharedValue,
  cancelAnimation,
  withTiming,
  withDelay,
  withRepeat,
  withSequence,
  useAnimatedStyle,
  Easing,
} from 'react-native-reanimated';

export function useSplashAnimation() {
  const cloudOpacity = useSharedValue(0);
  const cloudScale = useSharedValue(0.7);
  const alphaOpacity = useSharedValue(0);
  const alphaScale = useSharedValue(0.5);
  const textOpacity = useSharedValue(0);
  const textTranslateY = useSharedValue(20);
  const dotsOpacity = useSharedValue(0);

  const cloudStyle = useAnimatedStyle(() => ({
    opacity: cloudOpacity.value,
    transform: [{ scale: cloudScale.value }],
  }));

  const alphaStyle = useAnimatedStyle(() => ({
    opacity: alphaOpacity.value,
    transform: [{ scale: alphaScale.value }],
  }));

  const textStyle = useAnimatedStyle(() => ({
    opacity: textOpacity.value,
    transform: [{ translateY: textTranslateY.value }],
  }));

  const dotsStyle = useAnimatedStyle(() => ({
    opacity: dotsOpacity.value,
  }));

  const play = useCallback(
    (onComplete?: () => void) => {
      cloudOpacity.value = withTiming(1, { duration: 500, easing: Easing.out(Easing.ease) });
      cloudScale.value = withTiming(1, { duration: 500, easing: Easing.out(Easing.back(1.2)) });

      alphaOpacity.value = withDelay(300, withTiming(1, { duration: 400 }));
      alphaScale.value = withDelay(
        300,
        withTiming(1, { duration: 400, easing: Easing.out(Easing.back(1.1)) }),
      );

      textOpacity.value = withDelay(600, withTiming(1, { duration: 300 }));
      textTranslateY.value = withDelay(600, withTiming(0, { duration: 300 }));

      dotsOpacity.value = withDelay(800, withTiming(1, { duration: 200 }));

      if (onComplete) {
        setTimeout(onComplete, 2000);
      }
    },
    [alphaOpacity, alphaScale, cloudOpacity, cloudScale, dotsOpacity, textOpacity, textTranslateY],
  );

  return { cloudStyle, alphaStyle, textStyle, dotsStyle, play };
}

export function useLogoPulse() {
  const scale = useSharedValue(1);
  const shadowOpacity = useSharedValue(0.3);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
    shadowOpacity: shadowOpacity.value,
  }));

  const start = useCallback(() => {
    scale.value = withRepeat(
      withSequence(
        withTiming(1.04, { duration: 1200, easing: Easing.inOut(Easing.ease) }),
        withTiming(1, { duration: 1200, easing: Easing.inOut(Easing.ease) }),
      ),
      -1,
      false,
    );
    shadowOpacity.value = withRepeat(
      withSequence(withTiming(0.6, { duration: 1200 }), withTiming(0.3, { duration: 1200 })),
      -1,
      false,
    );
  }, [scale, shadowOpacity]);

  // Stop looping animations when the screen unmounts.
  useEffect(
    () => () => {
      cancelAnimation(scale);
      cancelAnimation(shadowOpacity);
    },
    [scale, shadowOpacity],
  );

  return { animatedStyle, start };
}

export function useLoadingDots() {
  const dot1 = useSharedValue(0.3);
  const dot2 = useSharedValue(0.3);
  const dot3 = useSharedValue(0.3);

  const dot1Style = useAnimatedStyle(() => ({ opacity: dot1.value }));
  const dot2Style = useAnimatedStyle(() => ({ opacity: dot2.value }));
  const dot3Style = useAnimatedStyle(() => ({ opacity: dot3.value }));

  const start = useCallback(() => {
    dot1.value = withRepeat(
      withSequence(withTiming(1, { duration: 400 }), withTiming(0.3, { duration: 400 })),
      -1,
    );
    dot2.value = withRepeat(
      withSequence(
        withDelay(150, withTiming(1, { duration: 400 })),
        withTiming(0.3, { duration: 400 }),
      ),
      -1,
    );
    dot3.value = withRepeat(
      withSequence(
        withDelay(300, withTiming(1, { duration: 400 })),
        withTiming(0.3, { duration: 400 }),
      ),
      -1,
    );
  }, [dot1, dot2, dot3]);

  // Stop looping animations when the screen unmounts.
  useEffect(
    () => () => {
      cancelAnimation(dot1);
      cancelAnimation(dot2);
      cancelAnimation(dot3);
    },
    [dot1, dot2, dot3],
  );

  return { dot1Style, dot2Style, dot3Style, start };
}
