import React, { memo, useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import FastImage from 'react-native-fast-image';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import {
  CheckCircle2,
  ChevronRight,
  CloudOff,
  Download,
  File as FileIcon,
  Folder,
  FolderInput,
  Grid2x2,
  Grid3x3,
  Image as ImageIcon,
  LayoutGrid,
  LayoutList,
  Lock,
  Play,
  type LucideIcon,
} from 'lucide-react-native';
import Text from '../ui/Text';
import Badge from '../ui/Badge';
import Button from '../ui/Button';
import EmptyState from '../ui/EmptyState';
import ActionSheet from '../ui/ActionSheet';
import { SkeletonRow } from '../ui/Skeleton';
import { Screen, SelectCheck, SubHeader } from '../ui/Layout';
import { toast } from '../ui/Toast';
import SelectionBar from '../components/SelectionBar';
import {
  browseDisk,
  checkInCloud,
  diskDownloadLinks,
  diskThumbUrl,
  importFromDisk,
  type DiskEntry,
} from '../api/disks';
import { ApiError } from '../api/client';
import { authedSource } from '../api/session';
import { enqueueDownload, hasNativeDownloads } from '../utils/nativeFiles';
import { diskColumns, formatBytes, formatDate } from '../utils/helpers';
import { haptic } from '../utils/haptics';
import { useSettingsStore, type DiskView } from '../store/settingsStore';
import { borderRadius, spacing, useTokens, withAlpha } from '../theme';
import type { MainStackParamList } from '../types/navigation';

type Props = NativeStackScreenProps<MainStackParamList, 'DiskBrowse'>;

const errText = (err: unknown) => (err instanceof ApiError ? err.message : 'Try again.');
const hasPreview = (e: DiskEntry) => e.image || !!e.video;

const VIEWS: { view: DiskView; label: string; icon: LucideIcon }[] = [
  { view: 'list', label: 'List', icon: LayoutList },
  { view: 'large', label: 'Large tiles', icon: Grid2x2 },
  { view: 'medium', label: 'Tiles', icon: Grid3x3 },
  { view: 'small', label: 'Small tiles', icon: LayoutGrid },
];

const GAP = 2;

interface ItemProps {
  diskId: string;
  e: DiskEntry;
  inCloud?: boolean;
  selecting: boolean;
  selected: boolean;
  onPress: (e: DiskEntry) => void;
  onLongPress: (e: DiskEntry) => void;
}

function Thumb({
  diskId,
  e,
  style,
  onFail,
}: {
  diskId: string;
  e: DiskEntry;
  style: object;
  onFail: () => void;
}) {
  return (
    <FastImage
      source={authedSource(diskThumbUrl(diskId, e.path))}
      style={style}
      resizeMode="cover"
      onError={onFail}
    />
  );
}

const Row = memo(function Row({
  diskId,
  e,
  inCloud,
  selecting,
  selected,
  onPress,
  onLongPress,
}: ItemProps) {
  const t = useTokens();
  const [thumbFailed, setThumbFailed] = useState(false);
  const Icon = e.type === 'folder' ? Folder : e.image ? ImageIcon : FileIcon;
  return (
    <Pressable
      onPress={() => onPress(e)}
      onLongPress={() => onLongPress(e)}
      delayLongPress={350}
      accessibilityRole="button"
      accessibilityLabel={`${e.type === 'folder' ? 'Folder' : 'File'} ${e.name}`}
      style={({ pressed }) => [
        styles.row,
        (pressed || selected) && {
          backgroundColor: selected ? withAlpha(t.accent, 0.1) : t.surfaceAlt,
        },
      ]}
    >
      {selecting ? <SelectCheck selected={selected} /> : null}
      <View style={[styles.icon, { backgroundColor: withAlpha(t.accent, 0.1) }]}>
        {hasPreview(e) && !thumbFailed ? (
          <Thumb diskId={diskId} e={e} style={styles.thumb} onFail={() => setThumbFailed(true)} />
        ) : (
          <Icon size={22} color={t.accent} />
        )}
        {e.video && !thumbFailed ? (
          <View style={styles.playSmall}>
            <Play size={12} color="#fff" fill="#fff" />
          </View>
        ) : null}
      </View>
      <View style={styles.body}>
        <Text variant="small" weight="500" numberOfLines={1}>
          {e.name}
        </Text>
        <Text variant="tiny" color={t.textMuted} numberOfLines={1}>
          {e.type === 'folder'
            ? `Folder • ${formatDate(e.modifiedAt)}`
            : `${formatBytes(e.size || 0)} • ${formatDate(e.modifiedAt)}`}
        </Text>
      </View>
      {inCloud ? <Badge label="Already in cloud" tone="success" icon={CheckCircle2} /> : null}
      {!selecting && e.type === 'folder' ? <ChevronRight size={18} color={t.textMuted} /> : null}
    </Pressable>
  );
});

const Tile = memo(function Tile({
  diskId,
  e,
  inCloud,
  selecting,
  selected,
  onPress,
  onLongPress,
  size,
  caption,
}: ItemProps & { size: number; caption: boolean }) {
  const t = useTokens();
  const [thumbFailed, setThumbFailed] = useState(false);
  const media = hasPreview(e) && !thumbFailed;
  const Icon = e.type === 'folder' ? Folder : e.image ? ImageIcon : FileIcon;
  const small = size < 90;
  return (
    <Pressable
      onPress={() => onPress(e)}
      onLongPress={() => onLongPress(e)}
      delayLongPress={350}
      accessibilityRole="button"
      accessibilityLabel={`${e.type === 'folder' ? 'Folder' : 'File'} ${e.name}`}
      style={{ width: size, margin: GAP / 2 }}
    >
      <View
        style={[
          styles.tile,
          { width: size, height: size, backgroundColor: withAlpha(t.accent, 0.08) },
          selected && [styles.tileSelected, { borderColor: t.accent }],
        ]}
      >
        {media ? (
          <Thumb
            diskId={diskId}
            e={e}
            style={StyleSheet.absoluteFill}
            onFail={() => setThumbFailed(true)}
          />
        ) : (
          <View style={styles.tileIcon}>
            <Icon
              size={Math.round(size * (small ? 0.42 : 0.34))}
              color={t.accent}
              fill={e.type === 'folder' ? withAlpha(t.accent, 0.18) : 'none'}
              strokeWidth={1.6}
            />
            {!caption ? (
              <Text
                variant="tiny"
                weight="500"
                numberOfLines={small ? 1 : 2}
                center
                style={styles.tileName}
              >
                {e.name}
              </Text>
            ) : null}
          </View>
        )}
        {media && e.video ? (
          <View style={[styles.play, small && styles.playTiny]}>
            <Play size={small ? 10 : 14} color="#fff" fill="#fff" />
          </View>
        ) : null}
        {inCloud ? (
          <View style={[styles.cloud, { backgroundColor: t.success }]}>
            <CheckCircle2 size={small ? 10 : 14} color="#fff" />
          </View>
        ) : null}
        {selecting ? (
          <View style={styles.tileCheck}>
            <SelectCheck selected={selected} />
          </View>
        ) : null}
      </View>
      {caption ? (
        <Text variant="tiny" weight="500" numberOfLines={1} style={styles.caption}>
          {e.name}
        </Text>
      ) : null}
    </Pressable>
  );
});

/**
 * One folder on a plug-in disk. Read-only: open, view photos, download to the
 * phone, or import (copy). Shown as a list or as large, medium or small tiles.
 */
export default function DiskBrowseScreen({ navigation, route }: Props) {
  const t = useTokens();
  const { width } = useWindowDimensions();
  const { diskId, name, path = '' } = route.params;
  const view = useSettingsStore((s) => s.diskView);
  const updateSettings = useSettingsStore((s) => s.update);
  const [entries, setEntries] = useState<DiskEntry[] | null>(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [inCloud, setInCloud] = useState<Record<string, boolean>>({});
  const [selected, setSelected] = useState<Map<string, DiskEntry>>(new Map());
  const [sheet, setSheet] = useState<DiskEntry | null>(null);
  const [viewSheet, setViewSheet] = useState(false);
  const [importing, setImporting] = useState(false);
  const selecting = selected.size > 0;
  const title = path ? path.split('/').pop()! : name || 'Disk';
  const cols = diskColumns(view, width);
  const tileSize = Math.floor((width - GAP * (cols + 1)) / cols);
  const ViewIcon = VIEWS.find((v) => v.view === view)?.icon ?? LayoutList;

  const mark = useCallback(
    (list: DiskEntry[]) => {
      const files = list
        .filter((e) => e.type === 'file')
        .map((e) => e.path)
        .slice(0, 100);
      if (files.length) {
        checkInCloud(diskId, files)
          .then((r) => setInCloud((prev) => ({ ...prev, ...r })))
          .catch(() => {});
      }
    },
    [diskId],
  );

  const load = useCallback(async () => {
    try {
      const res = await browseDisk(diskId, path, 1);
      setEntries(res.entries);
      setTotal(res.total);
      setPage(1);
      setError('');
      mark(res.entries);
    } catch (err) {
      setError(errText(err));
      setEntries((e) => e ?? []);
    }
  }, [diskId, path, mark]);

  useEffect(() => {
    load();
  }, [load]);

  const loadMore = async () => {
    if (!entries || entries.length >= total) {
      return;
    }
    try {
      const res = await browseDisk(diskId, path, page + 1);
      setEntries((prev) => [...(prev || []), ...res.entries]);
      setPage((p) => p + 1);
      mark(res.entries);
    } catch {
      // Scrolling again retries.
    }
  };

  const toggle = (e: DiskEntry) => {
    haptic.selection();
    setSelected((prev) => {
      const next = new Map(prev);
      if (next.has(e.path)) {
        next.delete(e.path);
      } else {
        next.set(e.path, e);
      }
      return next;
    });
  };

  const open = (e: DiskEntry) => {
    if (selecting) {
      toggle(e);
    } else if (e.type === 'folder') {
      navigation.push('DiskBrowse', { diskId, name, path: e.path });
    } else if (e.image) {
      const images = (entries || []).filter((x) => x.image);
      navigation.navigate('DiskImageViewer', {
        diskId,
        images: images.map((x) => ({ path: x.path, name: x.name, size: x.size })),
        index: Math.max(
          0,
          images.findIndex((x) => x.path === e.path),
        ),
      });
    } else {
      setSheet(e);
    }
  };

  const doImport = async (paths: string[]) => {
    setImporting(true);
    try {
      const res = await importFromDisk(diskId, paths);
      haptic.success();
      toast.success(
        `Importing ${res.total} file${res.total === 1 ? '' : 's'}`,
        `Copies go to My Stash → "${res.folderName}". The disk is not changed.`,
      );
      setSelected(new Map());
    } catch (err) {
      toast.error('Could not import', errText(err));
    } finally {
      setImporting(false);
    }
  };

  const download = async (e: DiskEntry) => {
    try {
      const url = (await diskDownloadLinks(diskId, [e.path])).get(e.path);
      if (!url || !hasNativeDownloads) {
        throw new Error('Downloads are not available');
      }
      await enqueueDownload(url, e.name, 'application/octet-stream');
      toast.success('Download started', 'Saving to Downloads/Alpha Cloud.');
    } catch (err) {
      toast.error('Could not download', errText(err));
    }
  };

  const onRefresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  const renderItem = ({ item }: { item: DiskEntry }) => {
    const common = {
      diskId,
      e: item,
      inCloud: inCloud[item.path],
      selecting,
      selected: selected.has(item.path),
      onPress: open,
      onLongPress: toggle,
    };
    return view === 'list' ? (
      <Row {...common} />
    ) : (
      <Tile {...common} size={tileSize} caption={view === 'large'} />
    );
  };

  return (
    <Screen>
      {selecting ? (
        <SelectionBar
          count={selected.size}
          onCancel={() => setSelected(new Map())}
          onSelectAll={() => setSelected(new Map((entries || []).map((e) => [e.path, e])))}
          onActions={() => doImport([...selected.keys()])}
        />
      ) : (
        <SubHeader title={title} onBack={() => navigation.goBack()} />
      )}
      <View style={[styles.bar, { borderBottomColor: t.border }]}>
        <Lock size={14} color={t.textMuted} />
        <Text variant="tiny" color={t.textMuted} style={styles.flex} numberOfLines={1}>
          {name}
          {path ? ` / ${path}` : ''} · read-only
        </Text>
        <Pressable
          onPress={() => setViewSheet(true)}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="Change view"
          style={styles.viewButton}
        >
          <ViewIcon size={20} color={t.textSecondary} />
        </Pressable>
        {selecting ? (
          <Button
            title={`Import ${selected.size}`}
            icon={FolderInput}
            size="sm"
            loading={importing}
            onPress={() => doImport([...selected.keys()])}
          />
        ) : path && entries?.length ? (
          <Button
            title="Import folder"
            icon={FolderInput}
            size="sm"
            variant="secondary"
            loading={importing}
            onPress={() => doImport([path])}
          />
        ) : null}
      </View>

      {entries === null ? (
        <View style={styles.pad}>
          <SkeletonRow />
          <SkeletonRow />
          <SkeletonRow />
        </View>
      ) : (
        <FlatList
          // numColumns can't change on a mounted list.
          key={`${view}-${cols}`}
          data={entries}
          numColumns={cols}
          keyExtractor={(e) => e.path}
          renderItem={renderItem}
          contentContainerStyle={view === 'list' ? undefined : styles.grid}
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
          ListEmptyComponent={
            error ? (
              <EmptyState
                icon={CloudOff}
                title="Could not open"
                subtitle={error}
                actionLabel="Try again"
                onAction={onRefresh}
              />
            ) : (
              <EmptyState icon={Folder} title="This folder is empty" />
            )
          }
          ListFooterComponent={
            entries.length < total ? (
              <ActivityIndicator color={t.accent} style={styles.more} />
            ) : null
          }
        />
      )}

      <ActionSheet
        visible={viewSheet}
        onClose={() => setViewSheet(false)}
        title="View"
        actions={VIEWS.map((v) => ({
          label: v.label,
          icon: v.icon,
          selected: view === v.view,
          onPress: () => updateSettings({ diskView: v.view }),
        }))}
      />

      <ActionSheet
        visible={!!sheet}
        onClose={() => setSheet(null)}
        title={sheet?.name}
        subtitle={
          sheet
            ? `${formatBytes(sheet.size || 0)}${
                inCloud[sheet.path] ? ' · already in the cloud' : ''
              }`
            : undefined
        }
        actions={
          sheet
            ? [
                { label: 'Download to phone', icon: Download, onPress: () => download(sheet) },
                {
                  label: inCloud[sheet.path] ? 'Already in cloud' : 'Import to My Stash',
                  icon: FolderInput,
                  disabled: !!inCloud[sheet.path],
                  onPress: () => doImport([sheet.path]),
                },
              ]
            : []
        }
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  pad: { paddingHorizontal: spacing.lg },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  viewButton: { padding: spacing.xs },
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
  playSmall: {
    position: 'absolute',
    bottom: 2,
    left: 2,
    padding: 2,
    borderRadius: 6,
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  body: { flex: 1, gap: 2 },
  more: { padding: spacing.lg },
  grid: { padding: GAP / 2 },
  tile: { overflow: 'hidden', borderRadius: borderRadius.sm },
  tileSelected: { borderWidth: 3 },
  tileIcon: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xs },
  tileName: { marginTop: spacing.xs },
  caption: { marginTop: spacing.xs, marginBottom: spacing.sm, paddingHorizontal: 2 },
  play: {
    position: 'absolute',
    bottom: 6,
    left: 6,
    padding: 4,
    borderRadius: 10,
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  playTiny: { bottom: 3, left: 3, padding: 2 },
  cloud: { position: 'absolute', top: 4, right: 4, borderRadius: 10, padding: 2 },
  tileCheck: { position: 'absolute', top: 4, left: 4 },
});
