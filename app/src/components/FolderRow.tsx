import React from 'react';
import { FlatList, StyleSheet, View } from 'react-native';
import Text from '../ui/Text';
import FolderCard, { NewFolderCard } from './FolderCard';
import { spacing, useTokens } from '../theme';
import type { Folder } from '../types/models';

interface FolderRowProps {
  folders: Folder[];
  onOpen: (folder: Folder) => void;
  onLongPress?: (folder: Folder) => void;
  /** Shows a "New folder" card first. */
  onCreate?: () => void;
  showOwner?: boolean;
  title?: string;
}

const CARD = 136;

/** Horizontal strip of folders above a photo grid (My Stash, Family Stash, inside a folder). */
export default function FolderRow({
  folders,
  onOpen,
  onLongPress,
  onCreate,
  showOwner,
  title = 'Folders',
}: FolderRowProps) {
  const t = useTokens();
  if (!folders.length && !onCreate) {
    return null;
  }
  return (
    <View style={styles.wrap}>
      <View style={styles.head}>
        <Text variant="h3">{title}</Text>
        {folders.length ? (
          <Text variant="small" color={t.textMuted}>
            {folders.length}
          </Text>
        ) : null}
      </View>
      <FlatList
        horizontal
        data={folders}
        keyExtractor={(f) => String(f.id)}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.list}
        ListHeaderComponent={
          onCreate ? (
            <View style={folders.length ? styles.lead : undefined}>
              <NewFolderCard width={CARD} onPress={onCreate} />
            </View>
          ) : null
        }
        renderItem={({ item }) => (
          <FolderCard
            folder={item}
            width={CARD}
            onPress={onOpen}
            onLongPress={onLongPress}
            showOwner={showOwner}
          />
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { paddingTop: spacing.md, paddingBottom: spacing.xs },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.md,
  },
  list: { paddingHorizontal: spacing.lg, gap: spacing.md },
  lead: { marginRight: spacing.md },
});
