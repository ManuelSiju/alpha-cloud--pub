import React, { memo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import FastImage from 'react-native-fast-image';
import { ChevronRight } from 'lucide-react-native';
import { getThumbnailUrl } from '../api/files';
import Text from '../ui/Text';
import { SelectCheck } from '../ui/Layout';
import { borderRadius, spacing, useTokens, withAlpha } from '../theme';
import { fileIconFor } from '../utils/fileIcons';
import { formatBytes, formatDate, formatRelative } from '../utils/helpers';
import type { FileItem } from '../types/models';
import { authedSource } from '../api/session';

interface FileRowProps {
  file: FileItem;
  onPress: (file: FileItem) => void;
  onLongPress?: (file: FileItem) => void;
  selecting?: boolean;
  selected?: boolean;
  /** Family view: "Mom • Today at 2:34 pm" instead of size • date. */
  showUploader?: boolean;
}

/** File list row (spec 3.2 File Card): icon/thumb · name · size • date · chevron. */
function FileRow({ file, onPress, onLongPress, selecting, selected, showUploader }: FileRowProps) {
  const t = useTokens();
  const Icon = fileIconFor(file.fileType, file.mimeType);
  const hasThumb = file.fileType === 'photo' || file.fileType === 'video';
  const meta = showUploader
    ? `${file.uploaderName || 'Someone'} • ${formatRelative(file.uploadedAt)}`
    : `${formatBytes(file.sizeBytes || 0)} • ${formatDate(file.uploadedAt)}`;

  return (
    <Pressable
      onPress={() => onPress(file)}
      onLongPress={onLongPress ? () => onLongPress(file) : undefined}
      delayLongPress={350}
      accessibilityRole="button"
      accessibilityLabel={`${file.originalName}, ${meta}`}
      style={({ pressed }) => [
        styles.row,
        (pressed || selected) && {
          backgroundColor: selected ? withAlpha(t.accent, 0.1) : t.surfaceAlt,
        },
      ]}
    >
      {selecting ? <SelectCheck selected={!!selected} /> : null}
      <View style={[styles.icon, { backgroundColor: withAlpha(t.accent, 0.1) }]}>
        {hasThumb ? (
          <FastImage
            source={authedSource(getThumbnailUrl(file.id))}
            style={styles.thumb}
            resizeMode="cover"
          />
        ) : (
          <Icon size={22} color={t.accent} />
        )}
      </View>
      <View style={styles.body}>
        <Text variant="small" weight="500" numberOfLines={1}>
          {file.originalName}
        </Text>
        <Text variant="tiny" color={t.textMuted} numberOfLines={1}>
          {meta}
        </Text>
      </View>
      {!selecting ? <ChevronRight size={18} color={t.textMuted} /> : null}
    </Pressable>
  );
}

export default memo(FileRow);

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  icon: {
    width: 44,
    height: 44,
    borderRadius: borderRadius.md,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  thumb: { width: 44, height: 44 },
  body: { flex: 1, gap: 2 },
});
