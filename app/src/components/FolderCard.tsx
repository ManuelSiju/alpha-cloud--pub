import React, { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import FastImage from 'react-native-fast-image';
import { Folder as FolderIcon, FolderPlus } from 'lucide-react-native';
import ScalePressable from '../ui/Pressable';
import Text from '../ui/Text';
import { initialsOf } from '../ui/Layout';
import { getThumbnailUrl } from '../api/files';
import { borderRadius, spacing, useTokens, withAlpha } from '../theme';
import { folderSummary } from '../utils/folders';
import type { Folder } from '../types/models';
import { authedSource } from '../api/session';

interface FolderCardProps {
  folder: Folder;
  width: number;
  onPress: (folder: Folder) => void;
  onLongPress?: (folder: Folder) => void;
  /** Family view: whose folder it is. */
  showOwner?: boolean;
}

const COVER_RATIO = 0.78;

function Thumb({ id, style }: { id: number; style: object }) {
  return (
    <FastImage
      source={authedSource(getThumbnailUrl(id), { priority: FastImage.priority.normal })}
      style={style}
      resizeMode={FastImage.resizeMode.cover}
    />
  );
}

/** A folder: a cover made from its newest photos (or a folder icon), its name and size. */
function FolderCard({ folder, width, onPress, onLongPress, showOwner }: FolderCardProps) {
  const t = useTokens();
  const height = Math.round(width * COVER_RATIO);
  const covers = folder.coverFileIds;
  const owner = showOwner && folder.ownerName ? folder.ownerName.split(' ')[0] : null;

  return (
    <ScalePressable
      onPress={() => onPress(folder)}
      onLongPress={onLongPress ? () => onLongPress(folder) : undefined}
      delayLongPress={350}
      accessibilityRole="button"
      accessibilityLabel={`Folder ${folder.name}, ${folderSummary(folder)}${
        owner ? `, by ${folder.ownerName}` : ''
      }`}
      style={{ width }}
    >
      <View
        style={[
          styles.cover,
          { height, backgroundColor: withAlpha(t.accent, 0.08), borderColor: t.border },
        ]}
      >
        {covers.length >= 3 ? (
          <View style={[styles.mosaic, { backgroundColor: t.bg }]}>
            <Thumb id={covers[0]} style={styles.mosaicMain} />
            <View style={styles.mosaicSide}>
              <Thumb id={covers[1]} style={styles.flex} />
              <Thumb id={covers[2]} style={styles.flex} />
            </View>
          </View>
        ) : covers.length ? (
          <Thumb id={covers[0]} style={StyleSheet.absoluteFill} />
        ) : (
          <View style={styles.center}>
            <FolderIcon
              size={Math.round(height * 0.42)}
              color={t.accent}
              fill={withAlpha(t.accent, 0.18)}
              strokeWidth={1.6}
            />
          </View>
        )}
        {covers.length ? (
          <View style={[styles.glyph, { backgroundColor: withAlpha('#000000', 0.55) }]}>
            <FolderIcon size={12} color="#FFFFFF" />
          </View>
        ) : null}
        {owner ? (
          <View style={[styles.owner, { backgroundColor: withAlpha('#000000', 0.55) }]}>
            <Text variant="tiny" weight="700" color="#FFFFFF" style={styles.ownerText}>
              {initialsOf(folder.ownerName ?? undefined)}
            </Text>
          </View>
        ) : null}
      </View>
      <Text variant="small" weight="600" numberOfLines={1} style={styles.name}>
        {folder.name}
      </Text>
      <Text variant="tiny" color={t.textMuted} numberOfLines={1}>
        {owner ? `${folderSummary(folder)} · ${owner}` : folderSummary(folder)}
      </Text>
    </ScalePressable>
  );
}

export default memo(FolderCard);

/** Same size as a folder card: starts a new folder. */
export function NewFolderCard({ width, onPress }: { width: number; onPress: () => void }) {
  const t = useTokens();
  return (
    <ScalePressable
      onPress={onPress}
      hapticOnPress
      accessibilityRole="button"
      accessibilityLabel="New folder"
      style={{ width }}
    >
      <View
        style={[
          styles.cover,
          styles.centerBox,
          styles.dashed,
          { height: Math.round(width * COVER_RATIO), borderColor: withAlpha(t.accent, 0.5) },
        ]}
      >
        <FolderPlus size={26} color={t.accent} />
      </View>
      <Text variant="small" weight="600" color={t.accent} style={styles.name}>
        New folder
      </Text>
      <Text variant="tiny" color={t.textMuted}>
        Group your uploads
      </Text>
    </ScalePressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  cover: {
    borderRadius: borderRadius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  dashed: { borderWidth: 1.5, borderStyle: 'dashed' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  centerBox: { alignItems: 'center', justifyContent: 'center' },
  mosaic: { ...StyleSheet.absoluteFillObject, flexDirection: 'row', gap: 2 },
  mosaicMain: { flex: 2 },
  mosaicSide: { flex: 1, gap: 2 },
  glyph: {
    position: 'absolute',
    top: 6,
    left: 6,
    width: 22,
    height: 22,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  owner: {
    position: 'absolute',
    right: 6,
    bottom: 6,
    minWidth: 22,
    height: 22,
    borderRadius: 11,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ownerText: { fontSize: 10, lineHeight: 12 },
  name: { marginTop: spacing.sm },
});
