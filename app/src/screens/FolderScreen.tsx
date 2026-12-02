import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import {
  ChevronRight,
  CloudOff,
  Download,
  EllipsisVertical,
  FolderInput,
  FolderMinus,
  FolderOpen,
  FolderPlus,
  FolderX,
  Link2,
  Pencil,
  Plus,
  Share2,
  Trash2,
} from 'lucide-react-native';
import Text from '../ui/Text';
import Button from '../ui/Button';
import EmptyState from '../ui/EmptyState';
import Skeleton from '../ui/Skeleton';
import ActionSheet, { type SheetAction } from '../ui/ActionSheet';
import { Avatar, Screen, SubHeader } from '../ui/Layout';
import MediaTile from '../components/MediaTile';
import FolderRow from '../components/FolderRow';
import FolderNameSheet from '../components/FolderNameSheet';
import MoveToFolderSheet from '../components/MoveToFolderSheet';
import SelectionBar from '../components/SelectionBar';
import { openUploadSheetFor } from '../components/UploadSheet';
import { ApiError } from '../api/client';
import {
  createFolder,
  getFolder,
  getFolderFiles,
  renameFolder,
  type FolderDetail,
} from '../api/folders';
import { usePaged } from '../hooks/usePaged';
import { useSelection } from '../hooks/useSelection';
import { useFilesStore } from '../store/filesStore';
import {
  canDelete,
  canShareLink,
  confirmDelete,
  downloadFiles,
  shareFiles,
} from '../utils/fileActions';
import { openShareLink } from '../components/ShareLinkSheet';
import { confirmDeleteFolder, moveToFolder } from '../utils/folderActions';
import { folderSummary } from '../utils/folders';
import { formatBytes, getGridColumns } from '../utils/helpers';
import { haptic } from '../utils/haptics';
import { toast } from '../ui/Toast';
import { spacing, useTokens } from '../theme';
import type { FileItem, Folder } from '../types/models';
import type { MainStackParamList } from '../types/navigation';

type Props = NativeStackScreenProps<MainStackParamList, 'Folder'>;

type Sheet = 'menu' | 'rename' | 'subfolder' | 'actions' | 'move' | null;
const GAP = 2;

/**
 * One folder: its subfolders, then its photos, videos and documents. The
 * owner adds and organises; the rest of the family can look and download.
 */
export default function FolderScreen({ navigation, route }: Props) {
  const t = useTokens();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { folderId } = route.params;
  const version = useFilesStore((s) => s.version);
  const [detail, setDetail] = useState<FolderDetail | null>(null);
  const [gone, setGone] = useState(false);
  const [sheet, setSheet] = useState<Sheet>(null);
  const selection = useSelection<FileItem>();
  const cols = getGridColumns(width);
  const tile = Math.floor((width - GAP * (cols + 1)) / cols);

  const loadDetail = useCallback(async () => {
    try {
      setDetail(await getFolder(folderId));
      setGone(false);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setGone(true);
      }
    }
  }, [folderId]);

  useEffect(() => {
    loadDetail();
  }, [loadDetail, version]);

  const fetchPage = useCallback(
    async (page: number) => {
      const res = await getFolderFiles(folderId, page, 90);
      return { items: res.files, total: res.total };
    },
    [folderId],
  );
  const { items, total, loading, refreshing, loadingMore, error, refresh, loadMore } = usePaged(
    fetchPage,
    String(folderId),
  );

  const rows = useMemo(() => {
    const out: FileItem[][] = [];
    for (let i = 0; i < items.length; i += cols) {
      out.push(items.slice(i, i + cols));
    }
    return out;
  }, [items, cols]);

  const folder = detail?.folder;
  const canEdit = !!detail?.canEdit;
  const canManage = !!detail?.canManage;
  const scope = canEdit ? 'personal' : 'family';
  const title = folder?.name ?? route.params.name ?? 'Folder';
  const target = folder ? { folderId: folder.id, folderName: folder.name } : null;

  const open = useCallback(
    (file: FileItem) => {
      if (selection.active) {
        selection.toggle(file);
        return;
      }
      if (file.fileType === 'video') {
        navigation.navigate('VideoPlayer', { fileId: file.id, scope });
      } else {
        navigation.navigate('FileViewer', { fileId: file.id, scope });
      }
    },
    [navigation, selection, scope],
  );

  const openFolder = useCallback(
    (f: Folder) => navigation.push('Folder', { folderId: f.id, name: f.name }),
    [navigation],
  );

  const onRefresh = () => {
    loadDetail();
    refresh();
  };

  if (gone) {
    return (
      <Screen>
        <SubHeader title={title} onBack={() => navigation.goBack()} />
        <EmptyState
          icon={FolderX}
          title="This folder was deleted"
          subtitle="Its files are in the Recycle Bin of whoever deleted it."
          actionLabel="Go back"
          onAction={() => navigation.goBack()}
        />
      </Screen>
    );
  }

  const menu: SheetAction[] = [];
  if (canEdit && target) {
    menu.push(
      {
        label: 'Add files',
        icon: Plus,
        afterClose: true,
        onPress: () => openUploadSheetFor(target),
      },
      {
        label: 'New folder inside',
        icon: FolderPlus,
        afterClose: true,
        onPress: () => setSheet('subfolder'),
      },
    );
  }
  if (folder && canShareLink(folder, scope)) {
    menu.push({
      label: 'Share link',
      afterClose: true,
      icon: Link2,
      onPress: () => openShareLink({ folderId: folder.id }, folder.name),
    });
  }
  if (canManage && folder) {
    menu.push(
      { label: 'Rename', icon: Pencil, afterClose: true, onPress: () => setSheet('rename') },
      {
        label: 'Delete folder',
        icon: Trash2,
        destructive: true,
        onPress: () => confirmDeleteFolder(folder, () => navigation.goBack()),
      },
    );
  }

  const selected = selection.items;
  const single = selection.count === 1 ? selected[0] : null;
  const selectionActions: SheetAction[] = [
    {
      label: single ? 'Download' : `Download ${selection.count}`,
      icon: Download,
      onPress: () => downloadFiles(selected),
    },
    { label: 'Share', icon: Share2, onPress: () => shareFiles(selected) },
  ];
  const linkable = selected.filter((f) => canShareLink(f, scope));
  if (linkable.length) {
    selectionActions.push({
      label: 'Share link',
      afterClose: true,
      icon: Link2,
      onPress: () =>
        openShareLink(
          { fileIds: linkable.map((f) => f.id) },
          linkable.length === 1 ? linkable[0].originalName : `${linkable.length} files`,
        ),
    });
  }
  if (canEdit) {
    selectionActions.push(
      {
        label: 'Move to another folder',
        icon: FolderInput,
        afterClose: true,
        onPress: () => setSheet('move'),
      },
      {
        label: 'Take out of folder',
        icon: FolderMinus,
        onPress: async () => {
          if (await moveToFolder(selected, null)) {
            selection.clear();
          }
        },
      },
    );
  }
  if (selected.some((f) => canDelete(f, scope))) {
    selectionActions.push({
      label: 'Delete',
      icon: Trash2,
      destructive: true,
      onPress: () => confirmDelete(selected, selection.clear, scope),
    });
  }

  // Breadcrumb: where this folder lives, each step tappable.
  const ancestors = detail ? detail.path.slice(0, -1) : [];
  const rootLabel = canEdit ? 'My Stash' : 'Family Stash';

  const header = (
    <View>
      <View style={styles.info}>
        <View style={styles.crumbs}>
          <Pressable
            hitSlop={8}
            onPress={() =>
              navigation.navigate('MainTabs', { screen: canEdit ? 'Stash' : 'Family' })
            }
            accessibilityRole="link"
          >
            <Text variant="tiny" weight="600" color={t.accent}>
              {rootLabel}
            </Text>
          </Pressable>
          {ancestors.map((a) => (
            <View key={a.id} style={styles.crumb}>
              <ChevronRight size={12} color={t.textMuted} />
              <Pressable
                hitSlop={8}
                onPress={() => navigation.navigate('Folder', { folderId: a.id, name: a.name })}
                accessibilityRole="link"
              >
                <Text variant="tiny" weight="600" color={t.accent} numberOfLines={1}>
                  {a.name}
                </Text>
              </Pressable>
            </View>
          ))}
        </View>
        {folder ? (
          <View style={styles.owner}>
            <Avatar name={folder.ownerName ?? undefined} size={28} />
            <Text variant="small" color={t.textSecondary} style={styles.flex} numberOfLines={1}>
              {canEdit ? 'You' : folder.ownerName || 'Family member'} · {folderSummary(folder)}
              {folder.sizeBytes ? ` · ${formatBytes(folder.sizeBytes)}` : ''}
            </Text>
          </View>
        ) : (
          <Skeleton width={180} height={14} />
        )}
      </View>
      {detail ? (
        <FolderRow
          folders={detail.folders}
          onOpen={openFolder}
          onCreate={canEdit && detail.folders.length ? () => setSheet('subfolder') : undefined}
        />
      ) : null}
      {items.length ? (
        <Text variant="tiny" weight="600" color={t.textSecondary} style={styles.sectionHeader}>
          {total} FILE{total === 1 ? '' : 'S'}
        </Text>
      ) : null}
    </View>
  );

  const empty =
    !loading && !items.length && detail && !detail.folders.length ? (
      error ? (
        <EmptyState
          icon={CloudOff}
          title="Could not load"
          subtitle={error}
          actionLabel="Try again"
          onAction={onRefresh}
        />
      ) : canEdit && target ? (
        <EmptyState
          icon={FolderOpen}
          title="This folder is empty"
          subtitle="Add photos, videos or documents. Your family sees them in the Family Stash."
          actionLabel="Add files"
          onAction={() => openUploadSheetFor(target)}
        />
      ) : (
        <EmptyState icon={FolderOpen} title="Nothing here yet" />
      )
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
        <SubHeader
          title={title}
          onBack={() => navigation.goBack()}
          right={
            menu.length ? (
              <Pressable
                onPress={() => setSheet('menu')}
                hitSlop={12}
                accessibilityLabel="Folder options"
              >
                <EllipsisVertical size={22} color={t.textPrimary} />
              </Pressable>
            ) : null
          }
        />
      )}

      {loading && !items.length ? (
        <>
          {header}
          <View style={styles.skeleton}>
            {Array.from({ length: cols * 3 }).map((_, i) => (
              <Skeleton key={i} width={tile} height={tile} radius={0} />
            ))}
          </View>
        </>
      ) : (
        <FlatList
          data={rows}
          keyExtractor={(row) => row.map((f) => f.id).join('-')}
          ListHeaderComponent={header}
          ListEmptyComponent={empty}
          contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + 96 }]}
          onEndReached={loadMore}
          onEndReachedThreshold={0.6}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={t.accent}
              colors={[t.accent]}
              progressBackgroundColor={t.surface}
            />
          }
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
          ListFooterComponent={
            loadingMore ? <ActivityIndicator color={t.accent} style={styles.more} /> : null
          }
        />
      )}

      {canEdit && target && !selection.active ? (
        <Button
          icon={Plus}
          shape="circle"
          size="lg"
          onPress={() => openUploadSheetFor(target)}
          accessibilityLabel={`Add files to ${target.folderName}`}
          style={[styles.fab, { bottom: insets.bottom + spacing.xl }]}
        />
      ) : null}

      <ActionSheet
        visible={sheet === 'menu'}
        onClose={() => setSheet(null)}
        title={title}
        subtitle={folder ? folderSummary(folder) : undefined}
        actions={menu}
      />
      <ActionSheet
        visible={sheet === 'actions'}
        onClose={() => setSheet(null)}
        title={single ? single.originalName : `${selection.count} items`}
        actions={selectionActions}
      />
      <MoveToFolderSheet
        visible={sheet === 'move'}
        onClose={() => setSheet(null)}
        files={selected}
        onMoved={selection.clear}
      />
      <FolderNameSheet
        visible={sheet === 'rename'}
        onClose={() => setSheet(null)}
        title="Rename folder"
        initialName={folder?.name}
        submitLabel="Save"
        onSubmit={async (name) => {
          if (!folder) {
            return;
          }
          const updated = await renameFolder(folder.id, name);
          haptic.success();
          setDetail((d) => (d ? { ...d, folder: { ...d.folder, name: updated.name } } : d));
          useFilesStore.getState().bump();
          toast.success('Folder renamed');
        }}
      />
      <FolderNameSheet
        visible={sheet === 'subfolder'}
        onClose={() => setSheet(null)}
        title={`New folder in ${title}`}
        submitLabel="Create"
        onSubmit={async (name) => {
          const created = await createFolder(name, folderId);
          haptic.success();
          useFilesStore.getState().bump();
          toast.success(`Folder "${created.name}" created`);
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  info: { paddingHorizontal: spacing.lg, paddingTop: spacing.md, gap: spacing.sm },
  crumbs: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 4 },
  crumb: { flexDirection: 'row', alignItems: 'center', gap: 4, maxWidth: 160 },
  owner: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  list: { paddingHorizontal: GAP },
  sectionHeader: {
    paddingHorizontal: spacing.md,
    paddingTop: spacing.lg,
    paddingBottom: spacing.sm,
    letterSpacing: 0.8,
  },
  row: { flexDirection: 'row', gap: GAP, marginBottom: GAP, paddingHorizontal: GAP / 2 },
  skeleton: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: GAP,
    paddingHorizontal: GAP,
    paddingTop: spacing.md,
  },
  more: { padding: spacing.lg },
  fab: { position: 'absolute', right: spacing.lg },
});
