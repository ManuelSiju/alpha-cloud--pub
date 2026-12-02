import React from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import ScalePressable from './Pressable';
import Text from './Text';
import { borderRadius, spacing, useTokens, withAlpha } from '../theme';
import { haptic } from '../utils/haptics';

interface ChipProps {
  label: string;
  selected?: boolean;
  onPress: () => void;
  /** Initials avatar shown before the label (family members). */
  initials?: string;
}

export default function Chip({ label, selected, onPress, initials }: ChipProps) {
  const t = useTokens();
  return (
    <ScalePressable
      onPress={() => {
        haptic.selection();
        onPress();
      }}
      accessibilityRole="button"
      accessibilityState={{ selected: !!selected }}
      style={[
        styles.chip,
        {
          backgroundColor: selected ? withAlpha(t.accent, 0.15) : t.surface,
          borderColor: selected ? t.accent : t.border,
        },
      ]}
    >
      {initials ? (
        <View style={[styles.avatar, { backgroundColor: selected ? t.accent : t.surfaceAlt }]}>
          <Text variant="tiny" weight="700" color={selected ? t.onAccent : t.textSecondary}>
            {initials}
          </Text>
        </View>
      ) : null}
      <Text variant="small" weight="600" color={selected ? t.accent : t.textSecondary}>
        {label}
      </Text>
    </ScalePressable>
  );
}

export function ChipRow({ children }: { children: React.ReactNode }) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.row}
      keyboardShouldPersistTaps="handled"
    >
      {children}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    height: 34,
    paddingHorizontal: spacing.md,
    borderRadius: borderRadius.full,
    borderWidth: 1,
  },
  avatar: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: -6,
  },
  row: { gap: spacing.sm, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
});
