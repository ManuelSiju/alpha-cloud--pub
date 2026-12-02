import React, { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { ArchiveRestore, CloudOff, Trash2 } from 'lucide-react-native';
import Text from '../ui/Text';
import EmptyState from '../ui/EmptyState';
import ActionSheet from '../ui/ActionSheet';
import { Screen, SubHeader } from '../ui/Layout';
import { toast } from '../ui/Toast';
import MediaTile from '../components/MediaTile';
import { deleteForever, emptyTrash, getTrash, restoreFile, type TrashItem } from '../api/files';
import { usePaged } from '../hooks/usePaged';
import { useAuthStore } from '../store/authStore';
import { useFilesStore } from '../store/filesStore';
import { getGridColumns } from '../utils/helpers';
import { haptic } from '../utils/haptics';
import { spacing, useTokens, withAlpha } from '../theme';
import type { MainStackParamList } from '../types/navigation';

type Props = NativeStackScreenProps<MainStackParamList, 'RecycleBin'>;

const GAP = 2;

/** Deleted files, kept on the server for 30 days. Restore or delete for good. */
export default function RecycleBinScreen({ navigation }: Props) {
  const t = useTokens();
  const { width } = useWindowDimensions();
  const cols = getGridColumns(width);
  const tile = Math.floor((width - GAP * (cols + 1)) / cols);
  const isAdmin = useAuthStore((s) => s.user?.role === 'admin');
  const bump = useFilesStore((s) => s.bump);
  const [selected, setSelected] = useState<TrashItem | null>(null);

  const fetchPage = useCallback(async (page: number) => {
    const res = await getTrash(page, 60);
    return { items: res.files, total: res.total };
  }, []);
  const { items, total, loading, refreshing, loadingMore, error, refresh, loadMore } = usePaged(
    fetchPage,
    'trash',
  );

  const restore = async (f: TrashItem) => {
    try {
      await restoreFile(f.id);
      haptic.success();
      toast.success('Restored', `${f.originalName} is back where it was.`);
      bump();
    } catch (err) {
      toast.error('Could not restore', err instanceof Error ? err.message : undefined);
    }
  };

  const removeForever = (f: TrashItem) =>
    Alert.alert(
      'Delete forever?',
      `"${f.originalName}" will be removed from the server. This can't be undone.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete forever',
          style: 'destructive',
          onPress: async () => {
            try {
              await deleteForever(f.id);
              haptic.success();
              toast.success('Deleted forever');
              bump();
            } catch (err) {
              toast.error('Could not delete', err instanceof Error ? err.message : undefined);
            }
          },
        },
      ],
    );

  const empty = () =>
    Alert.alert(
      'Empty the Recycle Bin?',
      `${total} item${total === 1 ? '' : 's'} will be removed from the server for good.` +
        (isAdmin ? ' This includes files deleted by other family members.' : ''),
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Empty bin',
          style: 'destructive',
          onPress: async () => {
            try {
              const { removed } = await emptyTrash();
              haptic.success();
              toast.success(`Removed ${removed} item${removed === 1 ? '' : 's'}`);
              bump();
            } catch (err) {
              toast.error(
                'Could not empty the bin',
                err instanceof Error ? err.message : undefined,
              );
            }
          },
        },
      ],
    );

  return (
    <Screen>
      <SubHeader
        title="Recycle Bin"
        onBack={() => navigation.goBack()}
        right={
          total > 0 ? (
            <Pressable onPress={empty} hitSlop={10} accessibilityRole="button">
              <Text variant="small" weight="600" color={t.error}>
                Empty bin
              </Text>
            </Pressable>
          ) : null
        }
      />
      {loading && !items.length ? (
        <ActivityIndicator color={t.accent} style={styles.loading} />
      ) : (
        <FlatList
          data={items}
          key={cols}
          numColumns={cols}
          keyExtractor={(f) => String(f.id)}
          columnWrapperStyle={styles.row}
          contentContainerStyle={styles.list}
          onEndReached={loadMore}
          onEndReachedThreshold={0.5}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={refresh}
              tintColor={t.accent}
              colors={[t.accent]}
              progressBackgroundColor={t.surface}
            />
          }
          ListHeaderComponent={
            items.length ? (
              <Text variant="small" color={t.textMuted} style={styles.note}>
                Deleted files stay on the server for 30 days, then they are removed for good.
                {isAdmin ? ' As an admin you see everyone’s deleted files.' : ''}
              </Text>
            ) : null
          }
          renderItem={({ item }) => (
            <View>
              <MediaTile
                file={item}
                size={tile}
                selecting={false}
                selected={false}
                onPress={() => setSelected(item)}
                onLongPress={() => setSelected(item)}
              />
              <View style={[styles.days, { backgroundColor: withAlpha('#000000', 0.55) }]}>
                <Text variant="tiny" weight="600" color="#FFFFFF" style={styles.daysText}>
                  {item.daysLeft} day{item.daysLeft === 1 ? '' : 's'}
                </Text>
              </View>
            </View>
          )}
          ListEmptyComponent={
            error ? (
              <EmptyState
                icon={CloudOff}
                title="Could not load"
                subtitle={error}
                actionLabel="Try again"
                onAction={refresh}
              />
            ) : (
              <EmptyState
                icon={Trash2}
                title="Recycle Bin is empty"
                subtitle="Deleted files appear here for 30 days, so you can restore them."
              />
            )
          }
          ListFooterComponent={
            loadingMore ? <ActivityIndicator color={t.accent} style={styles.loading} /> : null
          }
        />
      )}

      <ActionSheet
        visible={!!selected}
        onClose={() => setSelected(null)}
        title={selected?.originalName}
        subtitle={
          selected
            ? `Deleted${
                selected.deletedByName ? ` by ${selected.deletedByName}` : ''
              } · removed in ${selected.daysLeft} day${selected.daysLeft === 1 ? '' : 's'}`
            : undefined
        }
        actions={
          selected
            ? [
                { label: 'Restore', icon: ArchiveRestore, onPress: () => restore(selected) },
                {
                  label: 'Delete forever',
                  icon: Trash2,
                  destructive: true,
                  onPress: () => removeForever(selected),
                },
              ]
            : []
        }
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  loading: { padding: spacing.xl },
  list: { paddingHorizontal: GAP, paddingBottom: spacing.xxxl, gap: GAP },
  row: { gap: GAP },
  note: { paddingHorizontal: spacing.lg, paddingVertical: spacing.md },
  days: {
    position: 'absolute',
    right: 4,
    top: 4,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 8,
  },
  daysText: { fontSize: 10, lineHeight: 12 },
});
