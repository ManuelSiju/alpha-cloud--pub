import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { RotateCcw, X } from 'lucide-react-native';
import Text from '../ui/Text';
import Badge, { type BadgeTone } from '../ui/Badge';
import { ProgressBar } from '../ui/Progress';
import { borderRadius, spacing, useTokens, withAlpha } from '../theme';
import { fileIconFor } from '../utils/fileIcons';
import { formatBytes } from '../utils/helpers';
import { useUploadStore } from '../store/uploadStore';
import type { UploadItem } from '../types/models';

const STATUS: Record<UploadItem['status'], { label: string; tone: BadgeTone }> = {
  queued: { label: 'Waiting', tone: 'neutral' },
  uploading: { label: 'Uploading', tone: 'info' },
  done: { label: 'Synced', tone: 'success' },
  error: { label: 'Error', tone: 'error' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
};

/** One file in the upload queue: name, %, wave bar, cancel/retry (spec 4.5). */
export default function UploadRow({ item }: { item: UploadItem }) {
  const t = useTokens();
  const { cancel, retry } = useUploadStore();
  const Icon = fileIconFor(
    item.type.split('/')[0] === 'image'
      ? 'photo'
      : item.type.split('/')[0] === 'video'
      ? 'video'
      : null,
    item.type,
  );
  const s = STATUS[item.status];
  const pct = Math.round(item.progress * 100);
  const color = item.status === 'error' ? t.error : item.status === 'done' ? t.success : t.accent;
  const sizeText = item.sizeBytes
    ? item.status === 'uploading'
      ? `${formatBytes(item.sizeBytes * item.progress)} / ${formatBytes(item.sizeBytes)}`
      : formatBytes(item.sizeBytes)
    : '';

  return (
    <View style={[styles.row, { backgroundColor: t.surface, borderColor: t.border }]}>
      <View style={[styles.icon, { backgroundColor: withAlpha(color, 0.12) }]}>
        <Icon size={20} color={color} />
      </View>
      <View style={styles.body}>
        <View style={styles.top}>
          <Text variant="small" weight="500" numberOfLines={1} style={styles.flex}>
            {item.name}
          </Text>
          <Badge label={item.status === 'uploading' ? `${pct}%` : s.label} tone={s.tone} />
        </View>
        {item.status === 'uploading' || item.status === 'queued' || item.status === 'error' ? (
          <ProgressBar progress={item.progress} wave={item.status === 'uploading'} color={color} />
        ) : null}
        <Text
          variant="tiny"
          color={item.status === 'error' ? t.error : t.textMuted}
          numberOfLines={1}
        >
          {item.status === 'error'
            ? item.error
            : [sizeText, item.folderName ? `to ${item.folderName}` : '']
                .filter(Boolean)
                .join(' · ')}
        </Text>
      </View>
      {item.status === 'queued' || item.status === 'uploading' ? (
        <Pressable
          onPress={() => cancel(item.id)}
          hitSlop={10}
          accessibilityLabel={`Cancel ${item.name}`}
        >
          <X size={18} color={t.textMuted} />
        </Pressable>
      ) : null}
      {item.status === 'error' || item.status === 'cancelled' ? (
        <Pressable
          onPress={() => retry(item.id)}
          hitSlop={10}
          accessibilityLabel={`Retry ${item.name}`}
        >
          <RotateCcw size={18} color={t.accent} />
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: borderRadius.md,
    borderWidth: 1,
  },
  icon: {
    width: 40,
    height: 40,
    borderRadius: borderRadius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: { flex: 1, gap: 6 },
  top: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  flex: { flex: 1 },
});
