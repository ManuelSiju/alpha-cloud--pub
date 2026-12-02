import React, { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  interpolate,
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, Path } from 'react-native-svg';
import { useReduceMotion, useTokens, withAlpha } from '../theme';
import { DURATION, useMotion } from '../utils/motion';

interface ProgressBarProps {
  /** 0..1 */
  progress: number;
  color?: string;
  /** Moving highlight while work is in progress (spec 5.1.5). */
  wave?: boolean;
  height?: number;
}

export function ProgressBar({ progress, color, wave = false, height = 6 }: ProgressBarProps) {
  const t = useTokens();
  const reduce = useReduceMotion();
  const { timing } = useMotion();
  const fill = useSharedValue(0);
  const waveX = useSharedValue(0);
  const c = color ?? t.accent;

  useEffect(() => {
    fill.value = timing(Math.min(Math.max(progress, 0), 1), DURATION.slow);
  }, [progress, fill, timing]);

  useEffect(() => {
    if (!wave || reduce) {
      cancelAnimation(waveX);
      return;
    }
    waveX.value = 0;
    waveX.value = withRepeat(withTiming(1, { duration: 1500, easing: Easing.linear }), -1, false);
    return () => cancelAnimation(waveX);
  }, [wave, reduce, waveX]);

  const fillStyle = useAnimatedStyle(() => ({ width: `${fill.value * 100}%` }));
  const waveStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: interpolate(waveX.value, [0, 1], [-60, 260]) }],
  }));

  return (
    <View
      style={[styles.track, { height, borderRadius: height / 2, backgroundColor: t.surfaceAlt }]}
    >
      <Animated.View
        style={[styles.fill, { backgroundColor: c, borderRadius: height / 2 }, fillStyle]}
      >
        {wave && !reduce ? (
          <Animated.View
            style={[styles.wave, { backgroundColor: withAlpha('#FFFFFF', 0.35) }, waveStyle]}
          />
        ) : null}
      </Animated.View>
    </View>
  );
}

const AnimatedCircle = Animated.createAnimatedComponent(Circle);
const AnimatedPath = Animated.createAnimatedComponent(Path);

/** Stroke-drawn success tick (replaces a Lottie checkmark). */
export function SuccessCheck({ size = 72, color }: { size?: number; color?: string }) {
  const t = useTokens();
  const { timing } = useMotion();
  const c = color ?? t.success;
  const draw = useSharedValue(0);
  const LENGTH = 40;

  useEffect(() => {
    draw.value = timing(1, 600);
  }, [draw, timing]);

  const circleProps = useAnimatedProps(() => ({ opacity: draw.value }));
  const tickProps = useAnimatedProps(() => ({ strokeDashoffset: LENGTH * (1 - draw.value) }));

  return (
    <Svg width={size} height={size} viewBox="0 0 48 48">
      <AnimatedCircle
        cx={24}
        cy={24}
        r={22}
        fill={withAlpha(c, 0.15)}
        animatedProps={circleProps}
      />
      <AnimatedPath
        d="M14 25 L21 32 L34 17"
        stroke={c}
        strokeWidth={4}
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
        strokeDasharray={LENGTH}
        animatedProps={tickProps}
      />
    </Svg>
  );
}

const styles = StyleSheet.create({
  track: { width: '100%', overflow: 'hidden' },
  fill: { height: '100%', overflow: 'hidden' },
  wave: { position: 'absolute', top: 0, bottom: 0, width: 50 },
  center: { alignItems: 'center', justifyContent: 'center' },
});
