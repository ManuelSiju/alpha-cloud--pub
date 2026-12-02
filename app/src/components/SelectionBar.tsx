import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { EllipsisVertical, X } from 'lucide-react-native';
import Text from '../ui/Text';
import { layout, spacing, useTokens } from '../theme';

interface SelectionBarProps {
  count: number;
  onCancel: () => void;
  onSelectAll: () => void;
  onActions: () => void;
}

/** Replaces the header while items are selected. */
export default function SelectionBar({
  count,
  onCancel,
  onSelectAll,
  onActions,
}: SelectionBarProps) {
  const t = useTokens();
  return (
    <View style={[styles.bar, { backgroundColor: t.surface, borderBottomColor: t.border }]}>
      <Pressable onPress={onCancel} hitSlop={10} accessibilityLabel="Cancel selection">
        <X size={22} color={t.textPrimary} />
      </Pressable>
      <Text variant="h3" style={styles.flex}>
        {count} selected
      </Text>
      <Pressable onPress={onSelectAll} hitSlop={10}>
        <Text variant="small" weight="600" color={t.accent}>
          Select All
        </Text>
      </Pressable>
      <Pressable onPress={onActions} hitSlop={10} accessibilityLabel="Actions">
        <EllipsisVertical size={22} color={t.textPrimary} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    height: layout.headerHeight,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
    paddingHorizontal: spacing.lg,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  flex: { flex: 1 },
});
