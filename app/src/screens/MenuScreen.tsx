import React, { useCallback, useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import { useFocusEffect, type CompositeScreenProps } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import {
  Activity,
  ChevronRight,
  CircleHelp,
  Crown,
  HardDrive,
  Info,
  Link2,
  MessageSquareWarning,
  Settings,
  Trash2,
} from 'lucide-react-native';
import Header from '../ui/Header';
import Text from '../ui/Text';
import Card from '../ui/Card';
import Badge from '../ui/Badge';
import { Avatar, FocusFade, ListRow, RowGroup, Screen, SectionTitle } from '../ui/Layout';
import { getFamily } from '../api/users';
import { getTrash } from '../api/files';
import { useAuthStore } from '../store/authStore';
import { useFilesStore } from '../store/filesStore';
import { spacing, useTokens } from '../theme';
import { SUPPORT_EMAIL } from '../config';
import { useCapabilitiesStore, useCapability } from '../store/capabilitiesStore';
import type { FamilyMember } from '../types/models';
import type { MainStackParamList, MainTabParamList } from '../types/navigation';

type Props = CompositeScreenProps<
  BottomTabScreenProps<MainTabParamList, 'Menu'>,
  NativeStackScreenProps<MainStackParamList>
>;

/**
 * Menu: only what lives nowhere else. Settings, security and sign out are in
 * Account & Settings (also the profile picture); storage is on Home.
 */
export default function MenuScreen({ navigation }: Props) {
  const t = useTokens();
  const user = useAuthStore((s) => s.user);
  const version = useFilesStore((s) => s.version);
  const [family, setFamily] = useState<FamilyMember[] | null>(null);
  const [binCount, setBinCount] = useState<number | null>(null);
  const refreshUser = useAuthStore((s) => s.refreshUser);
  const isAdmin = user?.role === 'admin';
  // Plug-in disks need the server's disk helper (a Linux host extra).
  const hasDisks = useCapability('plugInDisks');
  const hasQb = useCapability('qbittorrentSwitch');
  const loadCaps = useCapabilitiesStore((s) => s.load);

  useFocusEffect(
    useCallback(() => {
      refreshUser();
      loadCaps();
      getFamily()
        .then((r) => setFamily(r.members))
        .catch(() => setFamily((f) => f ?? []));
      getTrash(1, 1)
        .then((r) => setBinCount(r.total))
        .catch(() => setBinCount(null));
      // version: refresh the bin count after deletes/restores elsewhere.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [version]),
  );

  const openSettings = () => navigation.navigate('AccountSettings', { tab: 'account' });

  return (
    <Screen>
      <Header />
      <FocusFade>
        <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
          <Card
            style={styles.profile}
            onPress={openSettings}
            accessibilityLabel="Account and settings"
          >
            <Avatar name={user?.name} size={56} admin={isAdmin} />
            <View style={styles.flex}>
              <Text variant="h3" numberOfLines={1}>
                {user?.name}
              </Text>
              <Text variant="small" color={t.textSecondary} numberOfLines={1}>
                {user?.email}
              </Text>
              <View style={styles.badges}>
                {isAdmin ? (
                  <Badge label="Admin" tone="warning" icon={Crown} />
                ) : (
                  <Badge label="Member" tone="accent" />
                )}
              </View>
            </View>
            <ChevronRight size={20} color={t.textMuted} />
          </Card>

          <View style={styles.block}>
            <RowGroup>
              <ListRow
                icon={Settings}
                label="Settings"
                detail="Account, security, appearance, sign out"
                onPress={openSettings}
              />
              <ListRow
                icon={Trash2}
                label="Recycle Bin"
                detail={
                  isAdmin
                    ? 'Deleted files are kept for 30 days'
                    : 'Your deleted files are kept for 30 days'
                }
                value={binCount ? String(binCount) : undefined}
                onPress={() => navigation.navigate('RecycleBin')}
              />
              {hasDisks ? (
                <ListRow
                  icon={HardDrive}
                  label="Disks"
                  detail={
                    isAdmin
                      ? 'Plugged-in disks: browse, import, back up'
                      : 'Plugged-in disks: browse and import'
                  }
                  onPress={() => navigation.navigate('Disks')}
                />
              ) : null}
              <ListRow
                icon={Link2}
                label="Shared links"
                detail={
                  isAdmin
                    ? 'Public links made by the family; withdraw any'
                    : 'Your public links; withdraw them any time'
                }
                onPress={() => navigation.navigate('SharedLinks')}
              />
            </RowGroup>
          </View>

          <SectionTitle title={`Family${family ? ` · ${family.length}` : ''}`} />
          <RowGroup>
            {(family ?? []).map((m) => (
              <Pressable
                key={m.id}
                onPress={() => navigation.navigate('Family', { memberId: m.id })}
                accessibilityRole="button"
                accessibilityLabel={`See ${m.name}'s uploads`}
                style={({ pressed }) => [
                  styles.member,
                  pressed && { backgroundColor: t.surfaceAlt },
                ]}
              >
                <Avatar name={m.name} size={40} />
                <View style={styles.flex}>
                  <Text variant="body" weight="500" numberOfLines={1}>
                    {m.id === user?.id ? `${m.name} (you)` : m.name}
                  </Text>
                  <Text variant="tiny" color={t.textMuted}>
                    {m.fileCount} upload{m.fileCount === 1 ? '' : 's'}
                  </Text>
                </View>
                <ChevronRight size={18} color={t.textMuted} />
              </Pressable>
            ))}
          </RowGroup>
          {family && family.length <= 1 ? (
            <Text variant="tiny" color={t.textMuted} style={styles.note}>
              {isAdmin
                ? 'Invite family members in Tailscale; they appear here after opening the app.'
                : 'Family members appear here after they open the app.'}
            </Text>
          ) : null}

          {isAdmin ? (
            <>
              <SectionTitle title="Admin" />
              <RowGroup>
                <ListRow
                  icon={Crown}
                  iconColor={t.warning}
                  label="Admin Panel"
                  detail={`Users, PIN resets, ${hasQb ? 'torrents, ' : ''}storage`}
                  onPress={() => navigation.navigate('AdminPanel')}
                />
                <ListRow
                  icon={Activity}
                  iconColor={t.warning}
                  label="Activity Log"
                  detail="Uploads, downloads, deletions and admin changes"
                  onPress={() => navigation.navigate('Activity')}
                />
              </RowGroup>
            </>
          ) : null}

          <SectionTitle title="Help & support" />
          <RowGroup>
            <ListRow
              icon={CircleHelp}
              label="FAQ / Help Center"
              onPress={() => navigation.navigate('Help')}
            />
            {SUPPORT_EMAIL ? (
              <ListRow
                icon={MessageSquareWarning}
                label="Report a problem"
                onPress={() =>
                  Linking.openURL(
                    `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent('Alpha Cloud problem')}`,
                  )
                }
              />
            ) : null}
            <ListRow
              icon={Info}
              label="About Alpha Cloud"
              onPress={() => navigation.navigate('AccountSettings', { tab: 'about' })}
            />
          </RowGroup>
        </ScrollView>
      </FocusFade>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { paddingTop: spacing.lg, paddingBottom: spacing.xxxl },
  flex: { flex: 1, gap: 2 },
  profile: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
    marginHorizontal: spacing.lg,
  },
  badges: { flexDirection: 'row', marginTop: spacing.xs },
  block: { marginTop: spacing.md },
  member: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  note: { paddingHorizontal: spacing.xl, paddingTop: spacing.sm },
});
