import React from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import ScalePressable from './Pressable';
import { borderRadius, spacing, useTokens } from '../theme';

interface CardProps {
  children: React.ReactNode;
  onPress?: () => void;
  onLongPress?: () => void;
  style?: StyleProp<ViewStyle>;
  /** Dashed, transparent card for empty states. */
  variant?: 'default' | 'empty';
  padded?: boolean;
  accessibilityLabel?: string;
}

export default function Card({
  children,
  onPress,
  onLongPress,
  style,
  variant = 'default',
  padded = true,
  accessibilityLabel,
}: CardProps) {
  const t = useTokens();
  const look = [
    styles.card,
    padded && styles.padded,
    variant === 'empty'
      ? { borderStyle: 'dashed' as const, borderColor: t.border, backgroundColor: 'transparent' }
      : { backgroundColor: t.surface, borderColor: t.border },
    style,
  ];
  if (onPress || onLongPress) {
    return (
      <ScalePressable
        onPress={onPress}
        onLongPress={onLongPress}
        delayLongPress={350}
        style={look}
        pressScale={0.98}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
      >
        {children}
      </ScalePressable>
    );
  }
  return <View style={look}>{children}</View>;
}

const styles = StyleSheet.create({
  card: { borderRadius: borderRadius.lg, borderWidth: 1 },
  padded: { padding: spacing.lg },
});
