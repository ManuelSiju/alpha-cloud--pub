import React from 'react';
import { StyleSheet, View } from 'react-native';
import type { LucideIcon } from 'lucide-react-native';
import Text from './Text';
import Button from './Button';
import { spacing, useTokens } from '../theme';

interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  subtitle?: string;
  actionLabel?: string;
  onAction?: () => void;
}

export default function EmptyState({
  icon: Icon,
  title,
  subtitle,
  actionLabel,
  onAction,
}: EmptyStateProps) {
  const t = useTokens();
  return (
    <View style={styles.container}>
      <Icon size={48} color={t.textMuted} strokeWidth={1.5} />
      <Text variant="h3" center>
        {title}
      </Text>
      {subtitle ? (
        <Text variant="small" color={t.textMuted} center>
          {subtitle}
        </Text>
      ) : null}
      {actionLabel && onAction ? (
        <Button
          title={actionLabel}
          onPress={onAction}
          variant="secondary"
          size="sm"
          style={styles.action}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
    paddingVertical: spacing.xxxl,
    paddingHorizontal: spacing.xl,
  },
  action: { marginTop: spacing.sm },
});
