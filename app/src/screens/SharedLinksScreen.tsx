import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, RefreshControl, SectionList, StyleSheet, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { CloudOff, Folder, Link2, Link2Off } from 'lucide-react-native';
import Text from '../ui/Text';
import Badge, { type BadgeTone } from '../ui/Badge';
import EmptyState from '../ui/EmptyState';
import ActionSheet from '../ui/ActionSheet';
import { SkeletonRow } from '../ui/Skeleton';
import { Screen, SegmentedTabs, SubHeader } from '../ui/Layout';
import { listShares } from '../api/shares';
import { useAuthStore } from '../store/authStore';
import { useFilesStore } from '../store/filesStore';
import { confirmWithdraw, linkStatusText } from '../utils/shareActions';
import { formatBytes } from '../utils/helpers';
import { borderRadius, spacing, useTokens, withAlpha } from '../theme';
import type { ShareLink, ShareStatus } from '../types/models';
import type { MainStackParamList } from '../types/navigation';

type Props = NativeStackScreenProps<MainStackParamList, 'SharedLinks'>;

const TONE: Record<ShareStatus, { label: string; tone: BadgeTone }> = {
  active: { label: 'Active', tone: 'success' },
  expired: { label: 'Expired', tone: 'neutral' },
  withdrawn: { label: 'Withdrawn', tone: 'error' },
};

/** Public share links: yours, or (admins) everyone's. Long-press or tap to withdraw. */
export default function SharedLinksScreen({ navigation }: Props) {
  const t = useTokens();
  const isAdmin = useAuthStore((s) => s.user?.role === 'admin');
  const version = useFilesStore((s) => s.version);
  const [scope, setScope] = useState<'mine' | 'all'>('mine');
  const [links, setLinks] = useState<ShareLink[] | null>(null);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [selected, setSelected] = useState<ShareLink | null>(null);
  const [, setTick] = useState(0);

  const load = useCallback(async () => {
    try {
      setLinks(await listShares(scope === 'all'));
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load');
      setLinks((l) => l ?? []);
    }
  }, [scope]);

  useEffect(() => {
    load();
  }, [load, version]);
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );
  // "Ends in 12 min" counts down; an active link turns expired on its own.
  useEffect(() => {
    const id = setInterval(() => setTick((n) => n + 1), 30_000);
    return () => clearInterval(id);
  }, []);

  const sections = useMemo(() => {
    if (!links) {
      return [];
    }
    const now = Date.now();
    const live = (l: ShareLink) => l.status === 'active' && Date.parse(l.expiresAt) > now;
    return [
      { title: 'Active', data: links.filter(live) },
      { title: 'Ended', data: links.filter((l) => !live(l)) },
    ].filter((s) => s.data.length);
  }, [links]);

  const onRefresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  return (
    <Screen>
      <SubHeader title="Shared links" onBack={() => navigation.goBack()} />
      {isAdmin ? (
        <View style={styles.tabs}>
          <SegmentedTabs
            value={scope}
            onChange={setScope}
            tabs={[
              { key: 'mine', label: 'My links' },
              { key: 'all', label: 'Everyone' },
            ]}
          />
        </View>
      ) : null}
      {links === null ? (
        <View style={styles.pad}>
          <SkeletonRow />
          <SkeletonRow />
          <SkeletonRow />
        </View>
      ) : (
        <SectionList
          sections={sections}
          keyExtractor={(l) => String(l.id)}
          stickySectionHeadersEnabled={false}
          contentContainerStyle={styles.list}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={t.accent}
              colors={[t.accent]}
              progressBackgroundColor={t.surface}
            />
          }
          renderSectionHeader={({ section }) => (
            <Text variant="tiny" weight="600" color={t.textMuted} style={styles.section}>
              {section.title.toUpperCase()} · {section.data.length}
            </Text>
          )}
          renderItem={({ item }) => {
            const ended = !(item.status === 'active' && Date.parse(item.expiresAt) > Date.now());
            const status: ShareStatus = ended && item.status === 'active' ? 'expired' : item.status;
            const Icon = item.kind === 'folder' ? Folder : ended ? Link2Off : Link2;
            return (
              <Pressable
                onPress={() => setSelected(item)}
                onLongPress={() => setSelected(item)}
                delayLongPress={350}
                accessibilityRole="button"
                accessibilityLabel={`${item.title}, ${linkStatusText(item)}`}
                style={({ pressed }) => [
                  styles.row,
                  { backgroundColor: pressed ? t.surfaceAlt : t.surface, borderColor: t.border },
                ]}
              >
                <View
                  style={[
                    styles.icon,
                    { backgroundColor: withAlpha(ended ? t.textMuted : t.accent, 0.12) },
                  ]}
                >
                  <Icon size={20} color={ended ? t.textMuted : t.accent} />
                </View>
                <View style={styles.flex}>
                  <Text variant="small" weight="600" numberOfLines={1}>
                    {item.title}
                  </Text>
                  <Text variant="tiny" color={t.textMuted} numberOfLines={1}>
                    {[
                      scope === 'all' ? item.createdByName : null,
                      `${item.fileCount} file${item.fileCount === 1 ? '' : 's'}`,
                      formatBytes(item.totalBytes),
                      item.opens ? `opened ${item.opens}×` : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                  <Text variant="tiny" color={ended ? t.textMuted : t.textSecondary}>
                    {linkStatusText(item)}
                  </Text>
                </View>
                <Badge label={TONE[status].label} tone={TONE[status].tone} />
              </Pressable>
            );
          }}
          ListEmptyComponent={
            error ? (
              <EmptyState
                icon={CloudOff}
                title="Could not load"
                subtitle={error}
                actionLabel="Try again"
                onAction={onRefresh}
              />
            ) : (
              <EmptyState
                icon={Link2}
                title="No shared links"
                subtitle="Long-press a photo or open a folder, then choose Share link."
              />
            )
          }
        />
      )}

      <ActionSheet
        visible={!!selected}
        onClose={() => setSelected(null)}
        title={selected?.title}
        subtitle={selected ? linkStatusText(selected) : undefined}
        actions={
          selected && selected.status === 'active' && Date.parse(selected.expiresAt) > Date.now()
            ? [
                {
                  label: 'Withdraw link',
                  icon: Link2Off,
                  destructive: true,
                  onPress: () => confirmWithdraw(selected),
                },
              ]
            : [
                {
                  label: 'This link has ended',
                  icon: Link2Off,
                  disabled: true,
                  onPress: () => {},
                },
              ]
        }
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, gap: 2 },
  tabs: { paddingVertical: spacing.md },
  pad: { paddingHorizontal: spacing.lg },
  list: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xxxl, gap: spacing.sm },
  section: { paddingTop: spacing.lg, paddingBottom: spacing.sm, letterSpacing: 0.8 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: borderRadius.lg,
    borderWidth: 1,
  },
  icon: {
    width: 40,
    height: 40,
    borderRadius: borderRadius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
