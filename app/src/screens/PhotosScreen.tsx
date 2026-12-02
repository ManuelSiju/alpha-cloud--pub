import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  RefreshControl,
  SectionList,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import type { CompositeScreenProps } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import {
  CloudOff,
  Download,
  FileText,
  Film,
  FolderInput,
  FolderOpen,
  Images,
  Link2,
  LayoutGrid,
  Share2,
  Trash2,
} from 'lucide-react-native';
import Header from '../ui/Header';
import Text from '../ui/Text';
import EmptyState from '../ui/EmptyState';
import Skeleton from '../ui/Skeleton';
import ActionSheet from '../ui/ActionSheet';
import { FocusFade, Screen, SegmentedTabs } from '../ui/Layout';
import MediaTile from '../components/MediaTile';
import { openUploadSheet } from '../components/UploadSheet';
import SelectionBar from '../components/SelectionBar';
import FolderRow from '../components/FolderRow';
import FolderNameSheet from '../components/FolderNameSheet';
import FolderOptionsSheet from '../components/FolderOptionsSheet';
import MoveToFolderSheet from '../components/MoveToFolderSheet';
import { listFiles } from '../api/files';
import { createFolder, listFolders } from '../api/folders';
import { usePaged } from '../hooks/usePaged';
import { useFolders } from '../hooks/useFolders';
import { useFilesStore } from '../store/filesStore';
import { ownFiles } from '../utils/folderActions';
import { haptic } from '../utils/haptics';
import { toast } from '../ui/Toast';
import { useSelection } from '../hooks/useSelection';
import {
  canDelete,
  canShareLink,
  confirmDelete,
  downloadFiles,
  shareFiles,
} from '../utils/fileActions';
import { openShareLink } from '../components/ShareLinkSheet';
import { formatDateHeader, getGridColumns, isoDay } from '../utils/helpers';
import { spacing, useTokens } from '../theme';
import type { FileItem, FileType, Folder } from '../types/models';
import type { MainStackParamList, MainTabParamList, StashFilter } from '../types/navigation';

type Props = CompositeScreenProps<
  BottomTabScreenProps<MainTabParamList, 'Stash'>,
  NativeStackScreenProps<MainStackParamList>
>;

type Filter = StashFilter;
const TYPES: Record<Filter, FileType[]> = {
  all: ['photo', 'video', 'document', 'audio'],
  photo: ['photo'],
  video: ['video'],
  docs: ['document', 'audio'],
};
const EMPTY: Record<Filter, { title: string; icon: typeof Images }> = {
  all: { title: 'No uploads yet', icon: FolderOpen },
  photo: { title: 'No photos yet', icon: Images },
  video: { title: 'No videos yet', icon: Film },
  docs: { title: 'No documents yet', icon: FileText },
};
const GAP = 2;

/**
 * My Stash: your own uploads (everyone's for admins) — photos, videos and
 * documents. "All" shows your folders on top and the files not in a folder;
 * the type filters show every photo, video or document wherever it is.
 */
export default function PhotosScreen({ navigation, route }: Props) {
  const t = useTokens();
  const { width } = useWindowDimensions();
  const [filter, setFilter] = useState<Filter>(route.params?.filter ?? 'all');

  // Home's shortcuts open a specific filter.
  const requested = route.params?.filter;
  useEffect(() => {
    if (requested) {
      setFilter(requested);
      navigation.setParams({ filter: undefined });
    }
  }, [requested, navigation]);
  const [sheet, setSheet] = useState<'actions' | 'move' | 'newFolder' | null>(null);
  const [folderMenu, setFolderMenu] = useState<Folder | null>(null);
  const showFolders = filter === 'all';
  const selection = useSelection<FileItem>();
  const cols = getGridColumns(width);
  const tile = Math.floor((width - GAP * (cols + 1)) / cols);

  const fetchPage = useCallback(
    async (page: number) => {
      const res = await listFiles(TYPES[filter], page, 90, filter === 'all');
      return { items: res.files, total: res.total };
    },
    [filter],
  );
  const { items, loading, refreshing, loadingMore, error, refresh, loadMore } = usePaged(
    fetchPage,
    filter,
  );
  const { folders } = useFolders(() => listFolders('mine'), 'mine', showFolders);

  // Day sections, each split into rows of `cols` tiles.
  const sections = useMemo(() => {
    const byDay = new Map<string, FileItem[]>();
    for (const f of items) {
      const day = isoDay(new Date(f.uploadedAt));
      byDay.set(day, [...(byDay.get(day) || []), f]);
    }
    return [...byDay].map(([day, files]) => {
      const rows: FileItem[][] = [];
      for (let i = 0; i < files.length; i += cols) {
        rows.push(files.slice(i, i + cols));
      }
      return {
        title: formatDateHeader(files[0].uploadedAt),
        count: files.length,
        key: day,
        data: rows,
      };
    });
  }, [items, cols]);

  const open = useCallback(
    (file: FileItem) => {
      if (selection.active) {
        selection.toggle(file);
        return;
      }
      navigation.navigate(file.fileType === 'video' ? 'VideoPlayer' : 'FileViewer', {
        fileId: file.id,
        scope: 'personal',
      });
    },
    [navigation, selection],
  );

  const openFolder = useCallback(
    (f: Folder) => navigation.navigate('Folder', { folderId: f.id, name: f.name }),
    [navigation],
  );

  const single = selection.count === 1 ? selection.items[0] : null;
  const folderHeader = showFolders ? (
    <FolderRow
      folders={folders}
      onOpen={openFolder}
      onLongPress={setFolderMenu}
      onCreate={() => setSheet('newFolder')}
    />
  ) : null;
  const filesTitle =
    showFolders && folders.length && items.length ? (
      <Text variant="h3" style={styles.filesTitle}>
        Files
      </Text>
    ) : null;

  return (
    <Screen>
      {selection.active ? (
        <SelectionBar
          count={selection.count}
          onCancel={selection.clear}
          onSelectAll={() => selection.selectAll(items)}
          onActions={() => setSheet('actions')}
        />
      ) : (
        <Header />
      )}
      <FocusFade>
        <View style={styles.tabs}>
          <SegmentedTabs
            value={filter}
            onChange={(f) => {
              selection.clear();
              setFilter(f);
            }}
            tabs={[
              { key: 'all', label: 'All', icon: LayoutGrid },
              { key: 'photo', label: 'Photos', icon: Images },
              { key: 'video', label: 'Videos', icon: Film },
              { key: 'docs', label: 'Docs', icon: FileText },
            ]}
          />
        </View>

        {loading && !items.length ? (
          <View>
            {folderHeader}
            <View style={styles.skeletonGrid}>
              {Array.from({ length: cols * 5 }).map((_, i) => (
                <Skeleton key={i} width={tile} height={tile} radius={0} />
              ))}
            </View>
          </View>
        ) : (
          <SectionList
            sections={sections}
            keyExtractor={(row) => row.map((f) => f.id).join('-')}
            stickySectionHeadersEnabled={false}
            ListHeaderComponent={
              <>
                {folderHeader}
                {filesTitle}
              </>
            }
            contentContainerStyle={styles.list}
            onEndReached={loadMore}
            onEndReachedThreshold={0.6}
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={refresh}
                tintColor={t.accent}
                colors={[t.accent]}
                progressBackgroundColor={t.surface}
              />
            }
            renderSectionHeader={({ section }) => (
              <Text
                variant="tiny"
                weight="600"
                color={t.textSecondary}
                style={styles.sectionHeader}
              >
                {section.title.toUpperCase()} · {section.count}
              </Text>
            )}
            renderItem={({ item: row }) => (
              <View style={styles.row}>
                {row.map((f) => (
                  <MediaTile
                    key={f.id}
                    file={f}
                    size={tile}
                    selecting={selection.active}
                    selected={selection.isSelected(f.id)}
                    onPress={open}
                    onLongPress={selection.toggle}
                  />
                ))}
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
              ) : showFolders && folders.length ? null : (
                <EmptyState
                  icon={EMPTY[filter].icon}
                  title={EMPTY[filter].title}
                  subtitle="Tap + Upload to get started"
                  actionLabel="Upload"
                  onAction={openUploadSheet}
                />
              )
            }
            ListFooterComponent={
              loadingMore ? <ActivityIndicator color={t.accent} style={styles.more} /> : null
            }
          />
        )}
      </FocusFade>

      <ActionSheet
        visible={sheet === 'actions'}
        onClose={() => setSheet(null)}
        title={single ? single.originalName : `${selection.count} items`}
        actions={[
          {
            label: single ? 'Download' : `Download ${selection.count}`,
            icon: Download,
            onPress: () => downloadFiles(selection.items),
          },
          { label: 'Share', icon: Share2, onPress: () => shareFiles(selection.items) },
          {
            label: 'Share link',
            afterClose: true,
            icon: Link2,
            disabled: !selection.items.some((f) => canShareLink(f)),
            onPress: () => {
              const files = selection.items.filter((f) => canShareLink(f));
              openShareLink(
                { fileIds: files.map((f) => f.id) },
                files.length === 1 ? files[0].originalName : `${files.length} files`,
              );
            },
          },
          {
            label: 'Move to folder',
            icon: FolderInput,
            afterClose: true,
            disabled: !ownFiles(selection.items).length,
            onPress: () => setSheet('move'),
          },
          {
            label: 'Delete',
            icon: Trash2,
            destructive: true,
            disabled: !selection.items.some((f) => canDelete(f)),
            onPress: () => confirmDelete(selection.items, selection.clear),
          },
        ]}
      />
      <MoveToFolderSheet
        visible={sheet === 'move'}
        onClose={() => setSheet(null)}
        files={selection.items}
        onMoved={selection.clear}
      />
      <FolderOptionsSheet
        folder={folderMenu}
        onClose={() => setFolderMenu(null)}
        onOpen={openFolder}
      />
      <FolderNameSheet
        visible={sheet === 'newFolder'}
        onClose={() => setSheet(null)}
        title="New folder"
        subtitle="Shown in My Stash, and to the family in the Family Stash."
        submitLabel="Create"
        onSubmit={async (name) => {
          const folder = await createFolder(name);
          haptic.success();
          useFilesStore.getState().bump();
          toast.success(`Folder "${folder.name}" created`, 'Tap + inside it to add files.');
          openFolder(folder);
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  tabs: { paddingVertical: spacing.md },
  list: { paddingBottom: spacing.xxxl, paddingHorizontal: GAP },
  sectionHeader: {
    paddingHorizontal: spacing.md,
    paddingTop: spacing.lg,
    paddingBottom: spacing.sm,
    letterSpacing: 0.8,
  },
  row: { flexDirection: 'row', gap: GAP, marginBottom: GAP, paddingHorizontal: GAP / 2 },
  skeletonGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: GAP, paddingHorizontal: GAP },
  filesTitle: { paddingHorizontal: spacing.lg - GAP, paddingTop: spacing.lg },
  more: { padding: spacing.lg },
});
