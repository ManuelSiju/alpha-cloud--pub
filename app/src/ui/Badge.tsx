import React from 'react';
import { StyleSheet, View } from 'react-native';
import type { LucideIcon } from 'lucide-react-native';
import Text from './Text';
import { borderRadius, spacing, useTokens, withAlpha } from '../theme';

export type BadgeTone = 'accent' | 'success' | 'warning' | 'error' | 'info' | 'neutral';

interface BadgeProps {
  label: string;
  tone?: BadgeTone;
  icon?: LucideIcon;
}

export default function Badge({ label, tone = 'neutral', icon: Icon }: BadgeProps) {
  const t = useTokens();
  const color = {
    accent: t.accent,
    success: t.success,
    warning: t.warning,
    error: t.error,
    info: t.info,
    neutral: t.textSecondary,
  }[tone];
  return (
    <View
      style={[
        styles.badge,
        { backgroundColor: withAlpha(color, 0.14), borderColor: withAlpha(color, 0.35) },
      ]}
    >
      {Icon ? <Icon size={12} color={color} strokeWidth={2.4} /> : null}
      <Text variant="tiny" weight="600" color={color}>
        {label}
      </Text>
    </View>
  );
}

/** Small red count bubble for icons (notification bell). */
export function CountBubble({ count }: { count: number }) {
  const t = useTokens();
  if (count <= 0) {
    return null;
  }
  return (
    <View style={[styles.bubble, { backgroundColor: t.error, borderColor: t.bg }]}>
      <Text variant="tiny" weight="700" color="#FFFFFF" style={styles.bubbleText}>
        {count > 9 ? '9+' : String(count)}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 4,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    borderRadius: borderRadius.full,
    borderWidth: 1,
  },
  bubble: {
    position: 'absolute',
    top: -4,
    right: -6,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 4,
    borderRadius: 9,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bubbleText: { fontSize: 10, lineHeight: 12 },
});
