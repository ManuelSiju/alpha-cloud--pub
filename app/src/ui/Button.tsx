import React from 'react';
import { ActivityIndicator, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import type { LucideIcon } from 'lucide-react-native';
import ScalePressable from './Pressable';
import Text from './Text';
import { borderRadius, spacing, useTokens, withAlpha } from '../theme';

type Variant = 'primary' | 'secondary' | 'ghost' | 'destructive';
type Size = 'sm' | 'md' | 'lg';

export interface ButtonProps {
  title?: string;
  onPress: () => void;
  variant?: Variant;
  size?: Size;
  icon?: LucideIcon;
  /** Circle: icon-only round button (FAB style). */
  shape?: 'default' | 'circle';
  disabled?: boolean;
  loading?: boolean;
  fullWidth?: boolean;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}

const HEIGHT: Record<Size, number> = { sm: 36, md: 44, lg: 52 };
const ICON: Record<Size, number> = { sm: 16, md: 18, lg: 20 };

export default function Button({
  title,
  onPress,
  variant = 'primary',
  size = 'md',
  icon: Icon,
  shape = 'default',
  disabled,
  loading,
  fullWidth,
  style,
  accessibilityLabel,
}: ButtonProps) {
  const t = useTokens();
  const colors: Record<Variant, { bg: string; fg: string; border: string }> = {
    primary: { bg: t.accent, fg: t.onAccent, border: t.accent },
    secondary: { bg: 'transparent', fg: t.textPrimary, border: t.border },
    ghost: { bg: 'transparent', fg: t.accent, border: 'transparent' },
    destructive: { bg: withAlpha(t.error, 0.12), fg: t.error, border: withAlpha(t.error, 0.4) },
  };
  const c = colors[variant];
  const h = HEIGHT[size];
  const circle = shape === 'circle';

  return (
    <ScalePressable
      onPress={onPress}
      disabled={disabled || loading}
      hapticOnPress
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      accessibilityState={{ disabled: !!(disabled || loading) }}
      style={[
        styles.base,
        {
          height: h,
          minWidth: circle ? h : undefined,
          width: circle ? h : undefined,
          borderRadius: circle ? h / 2 : borderRadius.md,
          backgroundColor: c.bg,
          borderColor: c.border,
        },
        circle ? styles.circlePad : size === 'sm' ? styles.smPad : styles.pad,
        disabled && styles.disabled,
        fullWidth && styles.full,
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={c.fg} size="small" />
      ) : (
        <View style={styles.row}>
          {Icon ? <Icon size={ICON[size]} color={c.fg} strokeWidth={2.2} /> : null}
          {title && !circle ? (
            <Text variant={size === 'sm' ? 'small' : 'body'} weight="600" color={c.fg}>
              {title}
            </Text>
          ) : null}
        </View>
      )}
    </ScalePressable>
  );
}

const styles = StyleSheet.create({
  base: {
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  full: { alignSelf: 'stretch' },
  pad: { paddingHorizontal: spacing.lg },
  smPad: { paddingHorizontal: spacing.md },
  circlePad: { paddingHorizontal: 0 },
  disabled: { opacity: 0.45 },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
});
