import React, { memo, useEffect } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import FastImage from 'react-native-fast-image';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { Play } from 'lucide-react-native';
import { getThumbnailUrl } from '../api/files';
import { SelectCheck } from '../ui/Layout';
import { useTokens, withAlpha } from '../theme';
import { DURATION, useMotion } from '../utils/motion';
import { formatDuration } from '../utils/helpers';
import Text from '../ui/Text';
import { initialsOf } from '../ui/Layout';
import { fileIconFor } from '../utils/fileIcons';
import type { FileItem } from '../types/models';
import { authedSource } from '../api/session';

interface MediaTileProps {
  file: FileItem;
  size: number;
  selecting: boolean;
  selected: boolean;
  onPress: (file: FileItem) => void;
  onLongPress: (file: FileItem) => void;
  /** Family view: small badge with the uploader's initials. */
  showUploader?: boolean;
}

/** Square thumbnail with fade-in, video badge and selection state (spec 4.2). */
function MediaTile({
  file,
  size,
  selecting,
  selected,
  onPress,
  onLongPress,
  showUploader,
}: MediaTileProps) {
  const t = useTokens();
  const { timing } = useMotion();
  const opacity = useSharedValue(0);
  const scale = useSharedValue(1);

  useEffect(() => {
    scale.value = timing(selected ? 0.9 : 1, DURATION.fast);
  }, [selected, scale, timing]);

  const imageStyle = useAnimatedStyle(() => ({ opacity: opacity.value }));
  const tileStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  const duration = Number((file.metadata as { duration?: number } | undefined)?.duration) || 0;
  const isMedia = file.fileType === 'photo' || file.fileType === 'video';
  const DocIcon = fileIconFor(file.fileType, file.mimeType);

  return (
    <Pressable
      onPress={() => onPress(file)}
      onLongPress={() => onLongPress(file)}
      delayLongPress={350}
      accessibilityRole="imagebutton"
      accessibilityLabel={file.originalName}
      accessibilityState={{ selected }}
      style={[styles.tile, { width: size, height: size, backgroundColor: t.surfaceAlt }]}
    >
      <Animated.View style={[StyleSheet.absoluteFill, tileStyle]}>
        {isMedia ? (
          <Animated.View style={[StyleSheet.absoluteFill, imageStyle]}>
            <FastImage
              source={authedSource(getThumbnailUrl(file.id), {
                priority: FastImage.priority.normal,
              })}
              style={StyleSheet.absoluteFill}
              resizeMode={FastImage.resizeMode.cover}
              onLoad={() => {
                opacity.value = timing(1, DURATION.base);
              }}
            />
          </Animated.View>
        ) : (
          // Documents and audio: an icon and the name instead of a picture.
          <View
            style={[
              StyleSheet.absoluteFill,
              styles.doc,
              { backgroundColor: withAlpha(t.accent, 0.08) },
            ]}
          >
            <DocIcon size={Math.round(size * 0.28)} color={t.accent} />
            <Text
              variant="tiny"
              color={t.textSecondary}
              numberOfLines={2}
              center
              style={styles.docName}
            >
              {file.originalName}
            </Text>
          </View>
        )}
        {file.fileType === 'video' ? (
          <View style={[styles.videoBadge, { backgroundColor: withAlpha('#000000', 0.55) }]}>
            <Play size={10} color="#FFFFFF" fill="#FFFFFF" />
            {duration ? (
              <Text variant="tiny" weight="600" color="#FFFFFF" style={styles.badgeText}>
                {formatDuration(duration)}
              </Text>
            ) : null}
          </View>
        ) : null}
      </Animated.View>
      {showUploader && file.uploaderName ? (
        <View style={[styles.uploader, { backgroundColor: withAlpha('#000000', 0.55) }]}>
          <Text variant="tiny" weight="700" color="#FFFFFF" style={styles.badgeText}>
            {initialsOf(file.uploaderName)}
          </Text>
        </View>
      ) : null}
      {selecting ? (
        <View style={styles.check}>
          <SelectCheck selected={selected} />
        </View>
      ) : null}
    </Pressable>
  );
}

export default memo(MediaTile);

const styles = StyleSheet.create({
  tile: { overflow: 'hidden' },
  videoBadge: {
    position: 'absolute',
    right: 4,
    bottom: 4,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 5,
    paddingVertical: 2,
    borderRadius: 6,
  },
  badgeText: { fontSize: 10, lineHeight: 12 },
  check: { position: 'absolute', top: 6, left: 6 },
  doc: { alignItems: 'center', justifyContent: 'center', gap: 6, padding: 8 },
  docName: { paddingHorizontal: 4 },
  uploader: {
    position: 'absolute',
    left: 4,
    bottom: 4,
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
