import React, { useCallback, useEffect, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import type { CompositeScreenProps } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { CloudOff, CloudUpload, Download, FileText, Images, Users } from 'lucide-react-native';
import Header from '../ui/Header';
import Text from '../ui/Text';
import Card from '../ui/Card';
import StorageDonut from '../ui/StorageDonut';
import EmptyState from '../ui/EmptyState';
import Skeleton, { SkeletonRow } from '../ui/Skeleton';
import { FocusFade, HeroEntrance, Screen, SectionTitle } from '../ui/Layout';
import FileRow from '../components/FileRow';
import { openUploadSheet } from '../components/UploadSheet';
import { toast } from '../ui/Toast';
import { getStorageStats } from '../api/admin';
import { getRecentFiles } from '../api/files';
import { getActivity } from '../api/users';
import { useAuthStore } from '../store/authStore';
import { useFilesStore } from '../store/filesStore';
import { useDownloadsStore } from '../store/downloadsStore';
import {
  getLastSeenActivityId,
  setLastSeenActivityId,
  useNotificationsStore,
} from '../store/notificationsStore';
import { borderRadius, spacing, useTokens, withAlpha } from '../theme';
import { formatBytes, isHotStorage, storageLabel } from '../utils/helpers';
import { haptic } from '../utils/haptics';
import type { FileItem, StorageStats } from '../types/models';
import type { MainStackParamList, MainTabParamList } from '../types/navigation';

type Props = CompositeScreenProps<
  BottomTabScreenProps<MainTabParamList, 'Home'>,
  NativeStackScreenProps<MainStackParamList>
>;

function greeting(): string {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

// Admins get one notification summarising new uploads by others.
async function checkFamilyUploads(myId: number) {
  const { items } = await getActivity({ action: 'upload', limit: 50 });
  const lastSeen = getLastSeenActivityId();
  if (!items.length) {
    return;
  }
  setLastSeenActivityId(Math.max(lastSeen, items[0].id));
  if (!lastSeen) {
    return; // First run: start counting from now.
  }
  const fresh = items.filter((i) => i.id > lastSeen && i.actor && i.actor.id !== myId);
  if (!fresh.length) {
    return;
  }
  const byPerson = new Map<string, number>();
  fresh.forEach((i) => byPerson.set(i.actor!.name, (byPerson.get(i.actor!.name) || 0) + 1));
  const body = [...byPerson]
    .map(([name, n]) => `${name} uploaded ${n} file${n === 1 ? '' : 's'}`)
    .join(', ');
  useNotificationsStore.getState().add({ type: 'family', title: 'New family uploads', body });
}

export default function HomeScreen({ navigation }: Props) {
  const t = useTokens();
  const user = useAuthStore((s) => s.user);
  const refreshUser = useAuthStore((s) => s.refreshUser);
  const version = useFilesStore((s) => s.version);
  const downloads = useDownloadsStore((s) => s.items.length);
  const [stats, setStats] = useState<StorageStats | null>(null);
  const [recent, setRecent] = useState<FileItem[] | null>(null);
  const [offline, setOffline] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    const results = await Promise.allSettled([
      getStorageStats().then((r) => setStats(r.stats)),
      getRecentFiles(5)
        .then((r) => {
          setRecent(r.files);
          setOffline(false);
        })
        .catch((err) => {
          setRecent((r) => r ?? []);
          setOffline(true);
          throw err;
        }),
      refreshUser(),
    ]);
    return results.every((r) => r.status === 'fulfilled');
  }, [refreshUser]);

  useEffect(() => {
    load();
  }, [load, version]);

  useEffect(() => {
    if (user?.role === 'admin') {
      checkFamilyUploads(user.id).catch(() => {});
    }
  }, [user?.role, user?.id]);

  const onRefresh = async () => {
    setRefreshing(true);
    const ok = await load();
    setRefreshing(false);
    if (ok) {
      haptic.success();
      toast.success('All files synced');
    } else {
      toast.error('Could not reach the server', 'Check that Tailscale is connected.');
    }
  };

  const server = user?.serverStorage;
  const used = server ? server.totalBytes - server.freeBytes : 0;
  // The Photos and Files tabs list your own files, or everyone's for admins.
  const counts = stats ? (user?.role === 'admin' ? stats : stats.mine ?? stats) : null;
  const firstName = (user?.name || '').split(' ')[0];

  const cards = [
    {
      icon: Images,
      label: 'Photos',
      count: counts ? `${counts.photos} photos · ${counts.videos} videos` : null,
      onPress: () => navigation.navigate('Stash', { filter: 'all' }),
    },
    {
      icon: FileText,
      label: 'Files',
      count: counts ? `${counts.documents} files` : null,
      onPress: () => navigation.navigate('Stash', { filter: 'docs' }),
    },
    {
      icon: Users,
      label: 'Family Stash',
      count: stats ? `${stats.totalFiles} items` : null,
      onPress: () => navigation.navigate('Family'),
    },
    {
      icon: Download,
      label: 'Downloads',
      count: `${downloads} saved`,
      onPress: () => navigation.navigate('RecentDownloads'),
    },
  ];

  return (
    <Screen>
      <Header />
      <FocusFade>
        <ScrollView
          contentContainerStyle={styles.content}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={t.accent}
              colors={[t.accent]}
              progressBackgroundColor={t.surface}
            />
          }
        >
          <HeroEntrance style={styles.hero}>
            <Text variant="display">Hello{firstName ? `, ${firstName}` : ''}</Text>
            <Text variant="small" color={t.textSecondary}>
              {greeting()}. Here is your family cloud.
            </Text>

            <Card
              style={styles.storageCard}
              onPress={() => navigation.navigate('AccountSettings', { tab: 'account' })}
              accessibilityLabel="Storage details"
            >
              {server ? (
                <StorageDonut usedBytes={used} totalBytes={server.totalBytes} size={120} />
              ) : (
                <Skeleton width={120} height={120} radius={60} />
              )}
              <View style={styles.storageText}>
                <Text variant="tiny" weight="600" color={t.textMuted} style={styles.upper}>
                  Space left on server
                </Text>
                <Text variant="h2">{server ? `${formatBytes(server.freeBytes)} free` : '—'}</Text>
                {server ? (
                  <Text variant="tiny" color={t.textSecondary}>
                    of {formatBytes(server.totalBytes)} · {formatBytes(used)} used
                  </Text>
                ) : null}
                {server?.drives.map((d) => (
                  <View key={d.name} style={styles.driveLine}>
                    <View
                      style={[
                        styles.dot,
                        { backgroundColor: isHotStorage(d.name) ? t.accent : t.info },
                      ]}
                    />
                    <Text variant="tiny" color={t.textSecondary}>
                      {storageLabel(d.name)}: {formatBytes(d.freeBytes)} free of{' '}
                      {formatBytes(d.totalBytes)}
                    </Text>
                  </View>
                ))}
                {server?.drives
                  .filter((d) => d.level === 'warning' || d.level === 'full')
                  .map((d) => (
                    <Text
                      key={`warn-${d.name}`}
                      variant="tiny"
                      weight="600"
                      color={d.level === 'full' ? t.error : t.warning}
                    >
                      {d.level === 'full'
                        ? `${d.name} is full: uploads are paused`
                        : `${d.name} is over 90% full`}
                    </Text>
                  ))}
                <Text variant="tiny" color={t.textMuted}>
                  Your uploads: {formatBytes(user?.storageUsedBytes || 0)}
                </Text>
              </View>
            </Card>
          </HeroEntrance>

          <View style={styles.grid}>
            {cards.map((c) => (
              <Card
                key={c.label}
                onPress={c.onPress}
                style={styles.quick}
                accessibilityLabel={c.label}
              >
                <View style={[styles.quickIcon, { backgroundColor: withAlpha(t.accent, 0.12) }]}>
                  <c.icon size={22} color={t.accent} />
                </View>
                <Text variant="small" weight="600">
                  {c.label}
                </Text>
                {c.count === null ? (
                  <Skeleton width={60} height={10} />
                ) : (
                  <Text variant="tiny" color={t.textMuted}>
                    {c.count}
                  </Text>
                )}
              </Card>
            ))}
          </View>

          <SectionTitle title="Recent uploads" />
          <View style={[styles.recent, { backgroundColor: t.surface, borderColor: t.border }]}>
            {recent === null ? (
              <View style={styles.pad}>
                <SkeletonRow />
                <SkeletonRow />
                <SkeletonRow />
              </View>
            ) : offline && recent.length === 0 ? (
              <EmptyState
                icon={CloudOff}
                title="Can't reach the server"
                subtitle="Check that Tailscale is connected, then try again."
                actionLabel="Try again"
                onAction={onRefresh}
              />
            ) : recent.length === 0 ? (
              <EmptyState
                icon={CloudUpload}
                title="No items yet"
                subtitle="Tap + to upload your first photos"
                actionLabel="Upload"
                onAction={openUploadSheet}
              />
            ) : (
              recent.map((f) => (
                <FileRow
                  key={f.id}
                  file={f}
                  onPress={(file) =>
                    navigation.navigate(file.fileType === 'video' ? 'VideoPlayer' : 'FileViewer', {
                      fileId: file.id,
                    })
                  }
                />
              ))
            )}
          </View>
        </ScrollView>
      </FocusFade>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { paddingBottom: spacing.xxxl },
  hero: { paddingHorizontal: spacing.lg, paddingTop: spacing.xl, gap: spacing.xs },
  storageCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
    marginTop: spacing.lg,
  },
  storageText: { flex: 1, gap: 4 },
  upper: { textTransform: 'uppercase', letterSpacing: 0.8 },
  driveLine: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    marginTop: spacing.lg,
  },
  quick: { width: '47.5%', flexGrow: 1, gap: spacing.sm },
  quickIcon: {
    width: 40,
    height: 40,
    borderRadius: borderRadius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  recent: {
    marginHorizontal: spacing.lg,
    borderRadius: borderRadius.lg,
    borderWidth: 1,
    overflow: 'hidden',
  },
  pad: { paddingHorizontal: spacing.lg },
});
