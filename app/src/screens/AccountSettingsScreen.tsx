import React, { useEffect, useState } from 'react';
import { Linking, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import DeviceInfo from 'react-native-device-info';
import {
  Calendar,
  Code,
  Crown,
  KeyRound,
  Mail,
  Server,
  ShieldCheck,
  Smartphone,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react-native';
import Text from '../ui/Text';
import Card from '../ui/Card';
import Button from '../ui/Button';
import Badge from '../ui/Badge';
import Chip, { ChipRow } from '../ui/Chip';
import StorageDonut from '../ui/StorageDonut';
import { Input } from '../ui/Input';
import { Avatar, ListRow, RowGroup, SectionTitle } from '../ui/Layout';
import { toast } from '../ui/Toast';
import ActivityFeed from '../components/ActivityFeed';
import {
  AppearanceRows,
  SecurityRows,
  SettingNote,
  SignOutRow,
} from '../components/SettingsControls';
import { getServerUrl, setServerUrl } from '../api/client';
import { checkAuth } from '../api/auth';
import { connectionErrorMessage, useAuthStore } from '../store/authStore';
import { borderRadius, layout, spacing, useTokens, withAlpha } from '../theme';
import { formatBytes, isHotStorage, storageLabel } from '../utils/helpers';
import { SUPPORT_EMAIL } from '../config';
import type { MainStackParamList, SettingsTab } from '../types/navigation';

type Props = NativeStackScreenProps<MainStackParamList, 'AccountSettings'>;

function displayAddress(apiUrl: string): string {
  return apiUrl.replace(/^https:\/\//, '').replace(/\/api\/v1$/, '');
}

function AccountTab() {
  const t = useTokens();
  const { user, updateName, refreshUser, error: connectionError } = useAuthStore();
  const [name, setName] = useState(user?.name || '');
  const [savingName, setSavingName] = useState(false);
  const [address, setAddress] = useState(displayAddress(getServerUrl()));
  const [savingAddress, setSavingAddress] = useState(false);
  const [device, setDevice] = useState('');
  const server = user?.serverStorage;
  const used = server ? server.totalBytes - server.freeBytes : 0;

  useEffect(() => {
    DeviceInfo.getDeviceName()
      .then(setDevice)
      .catch(() => {});
  }, []);

  const saveName = async () => {
    setSavingName(true);
    const result = await updateName(name.trim());
    setSavingName(false);
    result.ok ? toast.success('Name updated') : toast.error('Could not save name', result.error);
  };

  const saveAddress = async () => {
    // Test the new address directly; going through initAuth would sign the
    // user out of the app while it is unreachable.
    const previous = getServerUrl();
    setSavingAddress(true);
    setServerUrl(address);
    try {
      await checkAuth();
      await refreshUser();
      setAddress(displayAddress(getServerUrl()));
      toast.success('Server address updated');
    } catch (err) {
      setServerUrl(previous);
      setAddress(displayAddress(previous));
      toast.error('Could not connect. Kept the previous address.', connectionErrorMessage(err));
    } finally {
      setSavingAddress(false);
    }
  };

  return (
    <>
      <View style={styles.profile}>
        <Avatar name={user?.name} size={72} admin={user?.role === 'admin'} />
        <Text variant="h2">{user?.name}</Text>
        <Text variant="small" color={t.textSecondary}>
          {user?.email}
        </Text>
        {user?.role === 'admin' ? (
          <Badge label="Admin" tone="warning" icon={Crown} />
        ) : (
          <Badge label="Member" tone="accent" />
        )}
      </View>

      <SectionTitle title="Name" />
      <View style={styles.inline}>
        <View style={styles.flex}>
          <Input value={name} onChangeText={setName} maxLength={50} placeholder="Your name" />
        </View>
        <Button
          title="Save"
          onPress={saveName}
          loading={savingName}
          disabled={!name.trim() || name.trim() === user?.name}
        />
      </View>

      <SectionTitle title="Storage overview" />
      <Card style={styles.storage}>
        <StorageDonut usedBytes={used} totalBytes={server?.totalBytes || 0} size={112} />
        <View style={styles.flex}>
          {server?.drives.map((d) => (
            <View key={d.name} style={styles.driveLine}>
              <View
                style={[styles.dot, { backgroundColor: isHotStorage(d.name) ? t.accent : t.info }]}
              />
              <Text variant="small" style={styles.flex}>
                {storageLabel(d.name)}
              </Text>
              <Text variant="tiny" color={t.textSecondary}>
                {formatBytes(d.totalBytes - d.freeBytes)} / {formatBytes(d.totalBytes)}
              </Text>
            </View>
          ))}
          <Text variant="tiny" color={t.textMuted}>
            Your uploads: {formatBytes(user?.storageUsedBytes || 0)}
          </Text>
        </View>
      </Card>

      <SectionTitle title="Details" />
      <RowGroup>
        <ListRow
          icon={connectionError ? WifiOff : Wifi}
          iconColor={connectionError ? t.error : t.success}
          label="Tailscale"
          value={connectionError ? 'Offline' : 'Connected'}
        />
        <ListRow icon={Smartphone} label="This device" value={device || '—'} />
        <ListRow
          icon={Calendar}
          label="Member since"
          value={
            user?.createdAt
              ? new Date(user.createdAt).toLocaleDateString('en-IN', {
                  year: 'numeric',
                  month: 'long',
                  day: 'numeric',
                })
              : '—'
          }
        />
      </RowGroup>

      <SectionTitle title="Server address" />
      <View style={styles.inline}>
        <View style={styles.flex}>
          <Input
            value={address}
            onChangeText={setAddress}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            placeholder="alpha-server.your-tailnet.ts.net"
          />
        </View>
        <Button
          title="Save"
          variant="secondary"
          onPress={saveAddress}
          loading={savingAddress}
          disabled={!address.trim()}
        />
      </View>

      <SectionTitle title="Account" />
      <RowGroup>
        <SignOutRow />
      </RowGroup>
    </>
  );
}

function SecurityTab({ onChangePin }: { onChangePin: () => void }) {
  const t = useTokens();
  return (
    <>
      <SectionTitle title="PIN lock" />
      <RowGroup>
        <ListRow
          icon={KeyRound}
          label="PIN lock"
          detail="4-digit PIN required to unlock the app"
          right={<Badge label="Enabled" tone="success" />}
          chevron={false}
        />
        <ListRow
          icon={KeyRound}
          label="Change PIN"
          detail="You'll enter your current PIN first"
          onPress={onChangePin}
        />
      </RowGroup>
      <SectionTitle title="Unlock & session" />
      <RowGroup>
        <SecurityRows />
      </RowGroup>
      <SectionTitle title="Devices" />
      <RowGroup>
        <ListRow
          icon={Smartphone}
          label="Manage devices"
          detail="Remove a lost phone in the Tailscale admin console; it loses access at once."
          onPress={() => Linking.openURL('https://login.tailscale.com/admin/machines')}
        />
      </RowGroup>
      <Card style={styles.info}>
        <ShieldCheck size={20} color={t.success} />
        <Text variant="small" color={t.textSecondary} style={styles.flex}>
          Authenticated via Tailscale • No passwords needed. Your PIN or fingerprint only unlocks
          the app on this phone.
        </Text>
      </Card>
    </>
  );
}

function AppearanceTab() {
  const t = useTokens();
  return (
    <>
      <SectionTitle title="Appearance" />
      <RowGroup>
        <AppearanceRows />
      </RowGroup>
      <SectionTitle title="Preview" />
      <Card style={styles.preview}>
        <Text variant="h1">Heading</Text>
        <Text variant="h3">The quick brown fox</Text>
        <Text variant="body" color={t.textSecondary}>
          Body text: jumps over the lazy dog. This is how lists and descriptions look.
        </Text>
        <Text variant="tiny" color={t.textMuted}>
          2.4 MB • 3 days ago
        </Text>
        <View style={styles.previewRow}>
          <Button title="Primary" onPress={() => {}} size="sm" />
          <Button title="Secondary" variant="secondary" onPress={() => {}} size="sm" />
        </View>
      </Card>
    </>
  );
}

function AboutTab() {
  const t = useTokens();
  const reachable = !useAuthStore((s) => s.error);
  return (
    <>
      <View style={styles.profile}>
        <View style={[styles.appIcon, { backgroundColor: withAlpha(t.accent, 0.12) }]}>
          <Text variant="display" color={t.accent}>
            α
          </Text>
        </View>
        <Text variant="h2">Alpha Cloud</Text>
        <Text variant="small" color={t.textSecondary}>
          Version {DeviceInfo.getVersion()} · Build {DeviceInfo.getBuildNumber()}
        </Text>
      </View>
      <SectionTitle title="Made by" />
      <RowGroup>
        <ListRow icon={Code} label="Created & designed by Manuel Siju" detail="aka x3alpha" />
      </RowGroup>
      {SUPPORT_EMAIL ? <SectionTitle title="Support" /> : null}
      {SUPPORT_EMAIL ? (
        <RowGroup>
          <ListRow
            icon={Mail}
            label="Email"
            value={SUPPORT_EMAIL}
            onPress={() => Linking.openURL(`mailto:${SUPPORT_EMAIL}`)}
          />
          <ListRow
            icon={Mail}
            label="Report a bug"
            onPress={() =>
              Linking.openURL(
                `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(
                  'Alpha Cloud bug',
                )}&body=${encodeURIComponent(
                  `\n\n---\nApp ${DeviceInfo.getVersion()} (${DeviceInfo.getBuildNumber()}) · ${DeviceInfo.getModel()} · ${
                    Platform.OS
                  } ${DeviceInfo.getSystemVersion()}`,
                )}`,
              )
            }
          />
        </RowGroup>
      ) : null}
      <SectionTitle title="System" />
      <RowGroup>
        <ListRow icon={Smartphone} label="Device" value={DeviceInfo.getModel()} />
        <ListRow
          icon={Smartphone}
          label="OS"
          value={`${
            Platform.OS === 'android' ? 'Android' : 'iOS'
          } ${DeviceInfo.getSystemVersion()}`}
        />
        <ListRow
          icon={Server}
          iconColor={reachable ? t.success : t.error}
          label="Server"
          value={reachable ? 'Connected' : 'Unreachable'}
          detail={displayAddress(getServerUrl())}
        />
      </RowGroup>
      <SettingNote>
        Uses the Inter typeface (SIL Open Font License) and Lucide icons (ISC License).
      </SettingNote>
    </>
  );
}

export default function AccountSettingsScreen({ navigation, route }: Props) {
  const t = useTokens();
  const insets = useSafeAreaInsets();
  const isAdmin = useAuthStore((s) => s.user?.role === 'admin');
  const [tab, setTab] = useState<SettingsTab>(route.params?.tab ?? 'account');

  const tabs: { key: SettingsTab; label: string }[] = [
    { key: 'account', label: 'Account' },
    { key: 'security', label: 'Security' },
    ...(isAdmin ? [{ key: 'activity' as const, label: 'Activity' }] : []),
    { key: 'appearance', label: 'Appearance' },
    { key: 'about', label: 'About' },
  ];

  return (
    <View style={[styles.container, { backgroundColor: t.bg, paddingTop: insets.top }]}>
      <View style={[styles.header, { borderBottomColor: t.border }]}>
        <Text variant="h3" style={styles.flex}>
          Account & Settings
        </Text>
        <Pressable onPress={() => navigation.goBack()} hitSlop={12} accessibilityLabel="Close">
          <X size={24} color={t.textPrimary} />
        </Pressable>
      </View>
      <View style={[styles.tabs, { borderBottomColor: t.border }]}>
        <ChipRow>
          {tabs.map((x) => (
            <Chip
              key={x.key}
              label={x.label}
              selected={tab === x.key}
              onPress={() => setTab(x.key)}
            />
          ))}
        </ChipRow>
      </View>

      {tab === 'activity' && isAdmin ? (
        <ActivityFeed admin />
      ) : (
        <ScrollView
          contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xxxl }]}
          keyboardShouldPersistTaps="handled"
        >
          {tab === 'account' ? <AccountTab /> : null}
          {tab === 'security' ? (
            <SecurityTab onChangePin={() => navigation.navigate('ChangePin')} />
          ) : null}
          {tab === 'appearance' ? <AppearanceTab /> : null}
          {tab === 'about' ? <AboutTab /> : null}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  flex: { flex: 1 },
  header: {
    height: layout.headerHeight,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  tabs: { borderBottomWidth: StyleSheet.hairlineWidth },
  content: { paddingTop: spacing.sm },
  profile: { alignItems: 'center', gap: spacing.xs, paddingVertical: spacing.xl },
  inline: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
  },
  storage: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
    marginHorizontal: spacing.lg,
  },
  driveLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginBottom: spacing.sm,
  },
  dot: { width: 8, height: 8, borderRadius: 4 },
  info: { flexDirection: 'row', gap: spacing.md, margin: spacing.lg, alignItems: 'flex-start' },
  preview: { marginHorizontal: spacing.lg, gap: spacing.sm },
  previewRow: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm },
  appIcon: {
    width: 80,
    height: 80,
    borderRadius: borderRadius.xl,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
