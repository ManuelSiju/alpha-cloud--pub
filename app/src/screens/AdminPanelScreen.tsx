import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import {
  Activity,
  Crown,
  KeyRound,
  Link2,
  LogOut,
  Magnet,
  Pause,
  Play,
  ScanFace,
  ShieldAlert,
  TriangleAlert,
  Trash2,
  UserMinus,
  UserRound,
} from 'lucide-react-native';
import Text from '../ui/Text';
import Card from '../ui/Card';
import Badge from '../ui/Badge';
import Button from '../ui/Button';
import EmptyState from '../ui/EmptyState';
import StorageDonut from '../ui/StorageDonut';
import ActionSheet from '../ui/ActionSheet';
import { Input } from '../ui/Input';
import { ProgressBar } from '../ui/Progress';
import { SkeletonRow } from '../ui/Skeleton';
import { Avatar, Collapsible, ListRow, RowGroup, Screen, SubHeader } from '../ui/Layout';
import { toast } from '../ui/Toast';
import ServerHealthCard from '../components/ServerHealthCard';
import QbittorrentCard from '../components/QbittorrentCard';
import { useAdminStore } from '../store/adminStore';
import { useAuthStore } from '../store/authStore';
import { apiClient } from '../api/client';
import { getUsers, resetUserPin, signOutAllDevices, updateUser } from '../api/users';
import { rescanFaces } from '../api/photos';
import { borderRadius, spacing, useTokens } from '../theme';
import { formatBytes, formatRelative, storageLabel } from '../utils/helpers';
import { useCapabilitiesStore, useCapability } from '../store/capabilitiesStore';
import type { AdminUser } from '../types/models';
import type { MainStackParamList } from '../types/navigation';

type Props = NativeStackScreenProps<MainStackParamList, 'AdminPanel'>;

export default function AdminPanelScreen({ navigation }: Props) {
  const t = useTokens();
  const me = useAuthStore((s) => s.user);
  // qBittorrent needs the server's host helper; hidden on servers without it.
  const canQb = useCapability('qbittorrentSwitch');
  const loadCaps = useCapabilitiesStore((s) => s.load);
  const [qbOn, setQbOn] = useState(false);
  const {
    dashboard,
    activeUsers,
    torrents,
    storageStats,
    fetchDashboard,
    fetchTorrents,
    addTorrent,
    pauseTorrent,
    resumeTorrent,
    deleteTorrent,
  } = useAdminStore();
  const [users, setUsers] = useState<AdminUser[] | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [magnet, setMagnet] = useState('');
  const [adding, setAdding] = useState(false);
  const [selected, setSelected] = useState<AdminUser | null>(null);

  // The qBittorrent card reports on/off; torrents only load while it is on.
  const onQbState = useCallback(
    (on: boolean) => {
      setQbOn(on);
      if (on) {
        fetchTorrents();
      }
    },
    [fetchTorrents],
  );

  const loadUsers = useCallback(async () => {
    try {
      setUsers((await getUsers()).users);
    } catch {
      setUsers((u) => u ?? []);
    }
  }, []);

  const loadAll = useCallback(
    () => Promise.all([fetchDashboard(), qbOn ? fetchTorrents() : null, loadUsers()]),
    [fetchDashboard, fetchTorrents, loadUsers, qbOn],
  );

  useEffect(() => {
    loadAll();
    loadCaps();
  }, [loadAll, loadCaps]);

  if (me?.role !== 'admin') {
    return (
      <Screen>
        <SubHeader title="Admin Panel" onBack={() => navigation.goBack()} />
        <EmptyState
          icon={ShieldAlert}
          title="Admins only"
          subtitle="Ask the family admin for access."
        />
      </Screen>
    );
  }

  const server = me.serverStorage;
  const used = server ? server.totalBytes - server.freeBytes : 0;
  const activeIds = new Set(activeUsers.map((s: any) => s.user_id));

  const addMagnet = async () => {
    if (!magnet.trim().startsWith('magnet:')) {
      toast.error('Paste a magnet link', 'It starts with magnet:?xt=');
      return;
    }
    setAdding(true);
    try {
      await addTorrent(magnet.trim());
      setMagnet('');
      toast.success('Torrent added');
    } catch (err: any) {
      toast.error('Could not add torrent', err.message);
    } finally {
      setAdding(false);
    }
  };

  const startRescan = async () => {
    try {
      const { queued } = await rescanFaces();
      toast.success(
        queued ? `Scanning ${queued} photos for faces` : 'All photos are already scanned',
        queued ? 'Runs in the background; new uploads go first.' : undefined,
      );
    } catch (err: any) {
      toast.error('Could not start the scan', err.message);
    }
  };

  const changeRole = async (u: AdminUser) => {
    const role = u.role === 'admin' ? 'user' : 'admin';
    try {
      await updateUser(u.id, { role });
      toast.success(role === 'admin' ? `${u.name} is now an admin` : `${u.name} is now a member`);
      loadUsers();
    } catch (err: any) {
      toast.error('Could not change role', err.message);
    }
  };

  const resetPin = (u: AdminUser) =>
    Alert.alert(
      `Reset ${u.name}'s PIN?`,
      'They will create a new PIN the next time they open the app.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Reset PIN',
          style: 'destructive',
          onPress: async () => {
            try {
              await resetUserPin(u.id);
              toast.success('PIN reset', `${u.name} sets a new one on next open.`);
            } catch (err: any) {
              toast.error('Could not reset PIN', err.message);
            }
          },
        },
      ],
    );

  const signOutEverywhere = (u: AdminUser) =>
    Alert.alert(
      `Sign out ${u.name} on all devices?`,
      u.id === me?.id
        ? 'This phone included: you enter your PIN again right away.'
        : 'Their phones ask for the PIN the next time they do anything.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Sign out all',
          style: 'destructive',
          onPress: async () => {
            try {
              await signOutAllDevices(u.id);
              toast.success('Signed out on all devices', `${u.name} needs the PIN again.`);
            } catch (err: any) {
              toast.error('Could not sign out', err.message);
            }
          },
        },
      ],
    );

  const removeUser = (u: AdminUser) =>
    Alert.alert(
      `Remove ${u.name}?`,
      'Their account is deleted from Alpha Cloud. Their files stay in the Family Stash. To block access completely, also remove them from Tailscale.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: async () => {
            try {
              await apiClient.delete(`/users/${u.id}`);
              toast.success(`${u.name} removed`);
              loadUsers();
            } catch (err: any) {
              toast.error('Could not remove', err.message);
            }
          },
        },
      ],
    );

  return (
    <Screen>
      <SubHeader
        title="Admin Panel"
        onBack={() => navigation.goBack()}
        right={
          <Pressable
            onPress={() => navigation.navigate('Activity')}
            hitSlop={10}
            accessibilityLabel="Activity log"
          >
            <Activity size={22} color={t.textPrimary} />
          </Pressable>
        }
      />
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={async () => {
              setRefreshing(true);
              await loadAll();
              setRefreshing(false);
            }}
            tintColor={t.accent}
            colors={[t.accent]}
            progressBackgroundColor={t.surface}
          />
        }
      >
        <View style={styles.stats}>
          {[
            { label: 'Members', value: dashboard?.users?.total ?? users?.length ?? '—' },
            { label: 'Active now', value: activeUsers.length },
            { label: 'Files', value: storageStats?.totalFiles ?? '—' },
          ].map((s) => (
            <Card key={s.label} style={styles.stat}>
              <Text variant="h2">{String(s.value)}</Text>
              <Text variant="tiny" color={t.textMuted}>
                {s.label}
              </Text>
            </Card>
          ))}
        </View>

        <Card style={styles.storage}>
          <StorageDonut usedBytes={used} totalBytes={server?.totalBytes || 0} size={112} />
          <View style={styles.flex}>
            <Text variant="small" weight="600">
              Server storage
            </Text>
            {server?.drives.map((d) => (
              <Text key={d.name} variant="tiny" color={t.textSecondary}>
                {storageLabel(d.name)}: {formatBytes(d.freeBytes)} free of{' '}
                {formatBytes(d.totalBytes)}
              </Text>
            ))}
            {storageStats ? (
              <Text variant="tiny" color={t.textMuted}>
                Family files: {formatBytes(storageStats.totalSizeBytes)}
                {server?.tiering
                  ? ` (main ${formatBytes(storageStats.hotUsedBytes)} · archive ${formatBytes(
                      storageStats.coldUsedBytes,
                    )})`
                  : ''}
              </Text>
            ) : null}
          </View>
        </Card>

        <ServerHealthCard />

        {server && !server.singlePath && server.coldSeparate === false ? (
          <Card style={[styles.warn, { borderColor: t.warning }]}>
            <TriangleAlert size={20} color={t.warning} />
            <View style={styles.flex}>
              <Text variant="small" weight="600">
                Archive disk not detected
              </Text>
              <Text variant="tiny" color={t.textSecondary}>
                Main and archive storage are on the same disk, so nothing is archived and only one
                drive's space is available. On the server run make doctor; it shows how to mount the
                second disk.
              </Text>
            </View>
          </Card>
        ) : null}

        <Collapsible title={`Users${users ? ` · ${users.length}` : ''}`} initiallyOpen>
          {users === null ? (
            <View style={styles.pad}>
              <SkeletonRow />
              <SkeletonRow />
            </View>
          ) : (
            <RowGroup>
              {users.map((u) => (
                <Pressable
                  key={u.id}
                  onPress={() => setSelected(u)}
                  style={({ pressed }) => [
                    styles.user,
                    pressed && { backgroundColor: t.surfaceAlt },
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel={`Manage ${u.name}`}
                >
                  <Avatar name={u.name} size={40} admin={u.role === 'admin'} />
                  <View style={styles.flex}>
                    <View style={styles.userTop}>
                      <Text
                        variant="small"
                        weight="600"
                        numberOfLines={1}
                        style={styles.flexShrink}
                      >
                        {u.name}
                        {u.id === me.id ? ' (you)' : ''}
                      </Text>
                      {u.role === 'admin' ? (
                        <Badge label="Admin" tone="warning" icon={Crown} />
                      ) : null}
                      {activeIds.has(u.id) ? <Badge label="Online" tone="success" /> : null}
                    </View>
                    <Text variant="tiny" color={t.textMuted} numberOfLines={1}>
                      {u.email} ·{' '}
                      {u.lastSeen ? `seen ${formatRelative(u.lastSeen)}` : 'never opened'}
                    </Text>
                  </View>
                </Pressable>
              ))}
            </RowGroup>
          )}
        </Collapsible>

        {canQb ? (
          <Collapsible title={`qBittorrent${qbOn ? ` · ${torrents.length} torrents` : ''}`}>
            <QbittorrentCard onState={onQbState} />
            {qbOn ? (
              <>
                <View style={styles.magnet}>
                  <View style={styles.flex}>
                    <Input
                      value={magnet}
                      onChangeText={setMagnet}
                      placeholder="magnet:?xt=urn:btih:..."
                      autoCapitalize="none"
                      autoCorrect={false}
                    />
                  </View>
                  <Button
                    icon={Magnet}
                    title="Add"
                    onPress={addMagnet}
                    loading={adding}
                    disabled={!magnet.trim()}
                  />
                </View>
                {torrents.map((tor) => (
                  <Card key={tor.id} style={styles.torrent}>
                    <Text variant="small" weight="600" numberOfLines={1}>
                      {tor.name}
                    </Text>
                    <ProgressBar progress={tor.progress || 0} wave={tor.status === 'downloading'} />
                    <View style={styles.torrentRow}>
                      <Text variant="tiny" color={t.textMuted} style={styles.flex}>
                        {Math.round((tor.progress || 0) * 100)}% · {tor.status}
                        {tor.sizeBytes ? ` · ${formatBytes(tor.sizeBytes)}` : ''}
                      </Text>
                      {tor.status === 'downloading' ? (
                        <Pressable
                          onPress={() => pauseTorrent(tor.id)}
                          hitSlop={10}
                          accessibilityLabel="Pause"
                        >
                          <Pause size={18} color={t.accent} />
                        </Pressable>
                      ) : null}
                      {tor.status === 'paused' ? (
                        <Pressable
                          onPress={() => resumeTorrent(tor.id)}
                          hitSlop={10}
                          accessibilityLabel="Resume"
                        >
                          <Play size={18} color={t.accent} />
                        </Pressable>
                      ) : null}
                      <Pressable
                        hitSlop={10}
                        accessibilityLabel="Delete torrent"
                        onPress={() =>
                          Alert.alert('Delete torrent?', tor.name, [
                            { text: 'Cancel', style: 'cancel' },
                            {
                              text: 'Delete',
                              style: 'destructive',
                              onPress: () => deleteTorrent(tor.id),
                            },
                          ])
                        }
                      >
                        <Trash2 size={18} color={t.error} />
                      </Pressable>
                    </View>
                  </Card>
                ))}
              </>
            ) : null}
          </Collapsible>
        ) : null}

        <Collapsible title="Server">
          <RowGroup>
            <ListRow
              icon={Activity}
              label="Activity Log"
              detail="Uploads, downloads and deletions"
              onPress={() => navigation.navigate('Activity')}
            />
            <ListRow
              icon={Link2}
              label="Shared links"
              detail="Everyone's public links; withdraw any of them"
              onPress={() => navigation.navigate('SharedLinks')}
            />
            <ListRow
              icon={ScanFace}
              label="Scan photos for faces"
              detail="Finds people in photos uploaded before face recognition was set up"
              onPress={startRescan}
            />
            <ListRow
              icon={UserRound}
              label="Add a family member"
              detail="Invite them in Tailscale; they appear here after opening the app"
            />
          </RowGroup>
        </Collapsible>
      </ScrollView>

      <ActionSheet
        visible={!!selected}
        onClose={() => setSelected(null)}
        title={selected?.name}
        subtitle={
          selected
            ? `${selected.email} · member since ${new Date(selected.createdAt).toLocaleDateString(
                'en-IN',
              )}`
            : undefined
        }
        actions={
          selected
            ? [
                ...(selected.id !== me.id
                  ? [
                      {
                        label: selected.role === 'admin' ? 'Remove admin rights' : 'Make admin',
                        icon: Crown,
                        onPress: () => changeRole(selected),
                      },
                    ]
                  : []),
                { label: 'Reset PIN', icon: KeyRound, onPress: () => resetPin(selected) },
                {
                  label: 'Sign out all devices',
                  icon: LogOut,
                  onPress: () => signOutEverywhere(selected),
                },
                ...(selected.id !== me.id
                  ? [
                      {
                        label: 'Remove from Alpha Cloud',
                        icon: UserMinus,
                        destructive: true,
                        onPress: () => removeUser(selected),
                      },
                    ]
                  : []),
              ]
            : []
        }
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { paddingTop: spacing.lg, paddingBottom: spacing.xxxl },
  flex: { flex: 1, gap: 2 },
  flexShrink: { flexShrink: 1 },
  pad: { paddingHorizontal: spacing.lg },
  stats: { flexDirection: 'row', gap: spacing.md, paddingHorizontal: spacing.lg },
  stat: { flex: 1, alignItems: 'center', gap: 2, paddingVertical: spacing.md },
  storage: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
    margin: spacing.lg,
    marginBottom: 0,
  },
  user: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.md },
  userTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  magnet: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    marginBottom: spacing.md,
  },
  torrent: {
    marginHorizontal: spacing.lg,
    marginBottom: spacing.sm,
    gap: spacing.sm,
    borderRadius: borderRadius.md,
  },
  torrentRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg },
  warn: { flexDirection: 'row', gap: spacing.md, margin: spacing.lg, marginBottom: 0 },
});
