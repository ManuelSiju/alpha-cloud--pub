import React, { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { useAnimatedProps, useSharedValue } from 'react-native-reanimated';
import Svg, { Circle } from 'react-native-svg';
import Text from './Text';
import { useTokens } from '../theme';
import { formatBytes } from '../utils/helpers';
import { DURATION, useMotion } from '../utils/motion';

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

interface StorageDonutProps {
  usedBytes: number;
  totalBytes: number;
  size?: number;
}

/** Server disk usage ring (spec 3.3). Turns amber at 75% and red at 90%. */
export default function StorageDonut({ usedBytes, totalBytes, size = 132 }: StorageDonutProps) {
  const t = useTokens();
  const { timing } = useMotion();
  const stroke = 12;
  const r = (size - stroke) / 2;
  const circumference = 2 * Math.PI * r;
  const ratio = totalBytes > 0 ? Math.min(usedBytes / totalBytes, 1) : 0;
  const color = ratio >= 0.9 ? t.error : ratio >= 0.75 ? t.warning : t.accent;
  const p = useSharedValue(0);

  useEffect(() => {
    p.value = timing(ratio, 600 + DURATION.base);
  }, [ratio, p, timing]);

  const props = useAnimatedProps(() => ({ strokeDashoffset: circumference * (1 - p.value) }));

  return (
    <View
      style={{ width: size, height: size }}
      accessibilityLabel={`${Math.round(ratio * 100)}% of server storage used`}
    >
      <Svg width={size} height={size}>
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke={t.surfaceAlt}
          strokeWidth={stroke}
          fill="none"
        />
        <AnimatedCircle
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          fill="none"
          strokeDasharray={circumference}
          animatedProps={props}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </Svg>
      <View style={[StyleSheet.absoluteFill, styles.center]}>
        <Text variant="h2" weight="700">
          {Math.round(ratio * 100)}%
        </Text>
        <Text variant="tiny" color={t.textSecondary}>
          {totalBytes > 0 ? `of ${formatBytes(totalBytes)}` : 'unknown'}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center' },
});
