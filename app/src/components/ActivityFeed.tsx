import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  SectionList,
  StyleSheet,
  View,
} from 'react-native';
import {
  CloudDownload,
  CloudOff,
  CloudUpload,
  Clock,
  Link2,
  Link2Off,
  Trash2,
} from 'lucide-react-native';
import ActionSheet from '../ui/ActionSheet';
import Button from '../ui/Button';
import { toast } from '../ui/Toast';
import { backupToDisk } from '../api/disks';
import { ApiError } from '../api/client';
import Text from '../ui/Text';
import Badge, { type BadgeTone } from '../ui/Badge';
import Chip, { ChipRow } from '../ui/Chip';
import EmptyState from '../ui/EmptyState';
import { SkeletonRow } from '../ui/Skeleton';
import { SearchInput } from '../ui/Input';
import { Avatar } from '../ui/Layout';
import { getActivity, getFamily, type ActivityQuery } from '../api/users';
import { usePaged } from '../hooks/usePaged';
import { fileIconFor } from '../utils/fileIcons';
import { describeActivity } from '../utils/activityText';
import { confirmWithdraw, linkStatusText } from '../utils/shareActions';
import { useAuthStore } from '../store/authStore';
import { formatBytes, formatRelative, groupByPeriod } from '../utils/helpers';
import { spacing, useTokens } from '../theme';
import type { ActivityItem, FamilyMember } from '../types/models';

type Action = NonNullable<ActivityQuery['action']>;
const ACTIONS: Record<Action, { label: string; tone: BadgeTone; icon: typeof CloudUpload }> = {
  upload: { label: 'Upload', tone: 'success', icon: CloudUpload },
  delete: { label: 'Delete', tone: 'error', icon: Trash2 },
  download: { label: 'Download', tone: 'info', icon: CloudDownload },
  share_create: { label: 'Link', tone: 'accent', icon: Link2 },
};
// Labels for entries the filter chips don't offer (admin and torrent actions).
const OTHER_LABELS: Record<string, { label: string; tone: BadgeTone }> = {
  role_change: { label: 'Admin', tone: 'warning' },
  reset_pin: { label: 'Admin', tone: 'warning' },
  remove_user: { label: 'Admin', tone: 'warning' },
  name_person: { label: 'People', tone: 'accent' },
  hide_person: { label: 'People', tone: 'accent' },
  unhide_person: { label: 'People', tone: 'accent' },
  merge_people: { label: 'People', tone: 'accent' },
  remove_face: { label: 'People', tone: 'accent' },
  rescan_faces: { label: 'Admin', tone: 'warning' },
  share_revoke: { label: 'Link withdrawn', tone: 'error' },
  disk_plugged: { label: 'Disk', tone: 'info' },
  disk_removed: { label: 'Disk', tone: 'neutral' },
  disk_browse: { label: 'Disk', tone: 'neutral' },
  disk_import: { label: 'Import', tone: 'success' },
  disk_ejected: { label: 'Disk', tone: 'neutral' },
  disk_auto_unmount: { label: 'Disk', tone: 'neutral' },
  disk_format: { label: 'Disk', tone: 'error' },
  backup_started: { label: 'Backup', tone: 'info' },
  backup_finished: { label: 'Backup', tone: 'success' },
  backup_failed: { label: 'Backup', tone: 'error' },
  restore: { label: 'Restored', tone: 'success' },
  purge: { label: 'Deleted forever', tone: 'error' },
  empty_trash: { label: 'Bin emptied', tone: 'error' },
  folder_create: { label: 'Folder', tone: 'accent' },
  folder_rename: { label: 'Folder', tone: 'accent' },
  folder_delete: { label: 'Folder', tone: 'error' },
  move: { label: 'Folder', tone: 'accent' },
  add_torrent: { label: 'Torrent', tone: 'neutral' },
  delete_torrent: { label: 'Torrent', tone: 'neutral' },
};
const RANGES = [7, 30, 90];

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}

/** A link entry its viewer may still withdraw: the link's owner, or any admin. */
function withdrawable(item: ActivityItem): boolean {
  const user = useAuthStore.getState().user;
  return (
    item.action === 'share_create' &&
    item.share?.status === 'active' &&
    Date.parse(item.share.expiresAt) > Date.now() &&
    !!user &&
    (user.role === 'admin' || item.share.createdBy === user.id)
  );
}

function Row({
  item,
  onLongPress,
}: {
  item: ActivityItem;
  onLongPress: (i: ActivityItem) => void;
}) {
  const t = useTokens();
  const meta = ACTIONS[item.action as Action] ?? OTHER_LABELS[item.action];
  const Icon = fileIconFor(item.file?.fileType);
  const sentence = item.file ? null : describeActivity(item);
  const link = item.action === 'share_create' && item.share ? item.share : null;
  const isAdmin = useAuthStore((s) => s.user?.role === 'admin');
  const live = link ? link.status === 'active' && Date.parse(link.expiresAt) > Date.now() : false;
  return (
    <Pressable
      onLongPress={() => onLongPress(item)}
      delayLongPress={350}
      disabled={!link}
      accessibilityHint={withdrawable(item) ? 'Long-press to withdraw this link' : undefined}
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: t.surfaceAlt }]}
    >
      <Avatar name={item.actor?.name || '?'} size={36} />
      <View style={styles.body}>
        <View style={styles.line}>
          <Text variant="small" weight="600" numberOfLines={1} style={styles.flex}>
            {item.actor?.name || 'Removed user'}
          </Text>
          <Badge label={meta?.label ?? item.action} tone={meta?.tone ?? 'neutral'} />
        </View>
        {item.file ? (
          <View style={styles.line}>
            <Icon size={14} color={t.textSecondary} />
            <Text variant="small" color={t.textSecondary} numberOfLines={1} style={styles.flex}>
              {item.file.name}
            </Text>
          </View>
        ) : null}
        {sentence ? (
          <Text variant="small" color={t.textSecondary} numberOfLines={2}>
            {sentence}
          </Text>
        ) : null}
        {link ? (
          <View style={styles.line}>
            {live ? (
              <Link2 size={14} color={t.success} />
            ) : (
              <Link2Off size={14} color={t.textMuted} />
            )}
            <Text variant="tiny" color={live ? t.success : t.textMuted} numberOfLines={1}>
              {linkStatusText({
                status: link.status,
                expiresAt: link.expiresAt,
                withdrawnAt: null,
                withdrawnByName: null,
              })}
              {withdrawable(item) ? ' · long-press to withdraw' : ''}
            </Text>
          </View>
        ) : null}
        <Text variant="tiny" color={t.textMuted}>
          {formatRelative(item.timestamp)}
          {item.file?.sizeBytes ? ` • ${formatBytes(item.file.sizeBytes)}` : ''}
        </Text>
        {item.action === 'disk_plugged' && item.disk && isAdmin ? (
          <View style={styles.diskAction}>
            <Button
              title={item.disk.connected ? 'Back up' : 'Disk not connected'}
              size="sm"
              variant={item.disk.connected ? 'primary' : 'secondary'}
              disabled={!item.disk.connected}
              onPress={async () => {
                try {
                  await backupToDisk(item.disk!.id);
                  toast.success('Backup started', 'Progress shows in Notifications.');
                } catch (err) {
                  toast.error(
                    'Could not start the backup',
                    err instanceof ApiError ? err.message : undefined,
                  );
                }
              }}
            />
          </View>
        ) : null}
      </View>
    </Pressable>
  );
}

/** Admin activity log with search and filters (spec 4.4.5). */
export default function ActivityFeed({ admin }: { admin: boolean }) {
  const t = useTokens();
  const [q, setQ] = useState('');
  const query = useDebounced(q.trim(), 350);
  const [action, setAction] = useState<Action | undefined>();
  const [days, setDays] = useState(30);
  const [member, setMember] = useState<number | undefined>();
  const [members, setMembers] = useState<FamilyMember[]>([]);
  const [linkItem, setLinkItem] = useState<ActivityItem | null>(null);

  useEffect(() => {
    if (admin) {
      getFamily()
        .then((r) => setMembers(r.members))
        .catch(() => {});
    }
  }, [admin]);

  const fetchPage = useCallback(
    async (page: number) => {
      const res = await getActivity({
        q: query || undefined,
        action,
        days,
        member,
        page,
        limit: 40,
      });
      return { items: res.items, total: res.total };
    },
    [query, action, days, member],
  );
  const { items, loading, refreshing, loadingMore, error, refresh, loadMore } = usePaged(
    fetchPage,
    `${query}|${action}|${days}|${member}`,
  );
  const sections = useMemo(() => groupByPeriod(items, (i) => i.timestamp), [items]);
  const filtered = !!(query || action || member);

  return (
    <View style={styles.flex}>
      <View style={styles.search}>
        <SearchInput value={q} onChangeText={setQ} placeholder="Search by file name" />
      </View>
      <ChipRow>
        <Chip label="All actions" selected={!action} onPress={() => setAction(undefined)} />
        {(Object.keys(ACTIONS) as Action[]).map((a) => (
          <Chip
            key={a}
            label={ACTIONS[a].label}
            selected={action === a}
            onPress={() => setAction(a)}
          />
        ))}
        {RANGES.map((d) => (
          <Chip key={d} label={`Last ${d} days`} selected={days === d} onPress={() => setDays(d)} />
        ))}
      </ChipRow>
      {admin && members.length > 1 ? (
        <ChipRow>
          <Chip label="Everyone" selected={!member} onPress={() => setMember(undefined)} />
          {members.map((m) => (
            <Chip
              key={m.id}
              label={m.name.split(' ')[0]}
              initials={m.initials}
              selected={member === m.id}
              onPress={() => setMember(m.id)}
            />
          ))}
        </ChipRow>
      ) : null}

      {loading && !items.length ? (
        <View style={styles.pad}>
          {Array.from({ length: 6 }).map((_, i) => (
            <SkeletonRow key={i} />
          ))}
        </View>
      ) : (
        <SectionList
          sections={sections}
          keyExtractor={(i) => String(i.id)}
          renderItem={({ item }) => <Row item={item} onLongPress={setLinkItem} />}
          stickySectionHeadersEnabled={false}
          renderSectionHeader={({ section }) => (
            <Text variant="tiny" weight="600" color={t.textSecondary} style={styles.header}>
              {section.title.toUpperCase()} · {section.data.length}
            </Text>
          )}
          onEndReached={loadMore}
          onEndReachedThreshold={0.5}
          contentContainerStyle={styles.list}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={refresh}
              tintColor={t.accent}
              colors={[t.accent]}
              progressBackgroundColor={t.surface}
            />
          }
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
                icon={Clock}
                title={filtered ? 'Nothing matches' : 'No activity yet'}
                subtitle={filtered ? 'Try other filters' : 'Family uploads will appear here'}
              />
            )
          }
          ListFooterComponent={
            loadingMore ? <ActivityIndicator color={t.accent} style={styles.more} /> : null
          }
        />
      )}

      <ActionSheet
        visible={!!linkItem}
        onClose={() => setLinkItem(null)}
        title={String(linkItem?.metadata.title ?? 'Shared link')}
        subtitle={
          linkItem?.share
            ? `By ${linkItem.actor?.name ?? 'a removed user'} · ${linkStatusText({
                status: linkItem.share.status,
                expiresAt: linkItem.share.expiresAt,
                withdrawnAt: null,
                withdrawnByName: null,
              })}`
            : undefined
        }
        actions={
          linkItem && withdrawable(linkItem) && linkItem.share
            ? [
                {
                  label: 'Withdraw link',
                  icon: Link2Off,
                  destructive: true,
                  onPress: () =>
                    confirmWithdraw(
                      { id: linkItem.share!.id, title: String(linkItem.metadata.title ?? '') },
                      refresh,
                    ),
                },
              ]
            : [{ label: 'This link has ended', icon: Link2Off, disabled: true, onPress: () => {} }]
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  search: { paddingHorizontal: spacing.lg, paddingTop: spacing.md },
  pad: { paddingHorizontal: spacing.lg },
  list: { paddingBottom: spacing.xxxl },
  header: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    paddingBottom: spacing.xs,
    letterSpacing: 0.8,
  },
  row: {
    flexDirection: 'row',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  body: { flex: 1, gap: 3 },
  line: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  more: { padding: spacing.lg },
  diskAction: { flexDirection: 'row', paddingTop: spacing.xs },
});
