import React, { useCallback, useState } from 'react';
import { Alert, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import {
  CloudOff,
  DatabaseBackup,
  Eraser,
  FolderOpen,
  HardDrive,
  Info,
  Plug,
  Unplug,
} from 'lucide-react-native';
import Text from '../ui/Text';
import Card from '../ui/Card';
import Badge from '../ui/Badge';
import Button from '../ui/Button';
import EmptyState from '../ui/EmptyState';
import ActionSheet from '../ui/ActionSheet';
import { Input } from '../ui/Input';
import { ProgressBar } from '../ui/Progress';
import { SkeletonRow } from '../ui/Skeleton';
import { Screen, SubHeader } from '../ui/Layout';
import { toast } from '../ui/Toast';
import {
  backupToDisk,
  ejectDisk,
  formatDisk,
  listDisks,
  type BackupSummary,
  type Disk,
} from '../api/disks';
import { ApiError } from '../api/client';
import { formatBytes, formatRelative } from '../utils/helpers';
import { useCapability } from '../store/capabilitiesStore';
import { progressText } from '../utils/diskProgress';
import { haptic } from '../utils/haptics';
import { borderRadius, spacing, useTokens, withAlpha } from '../theme';
import type { MainStackParamList } from '../types/navigation';

type Props = NativeStackScreenProps<MainStackParamList, 'Disks'>;

const errText = (err: unknown) => (err instanceof ApiError ? err.message : 'Try again.');

function lastBackupText(d: Disk): string {
  const b = d.lastBackup;
  if (!b) {
    return 'Never backed up to this disk';
  }
  const when = formatRelative(b.finishedAt || b.startedAt);
  if (b.status === 'stopped') {
    return `Last backup stopped ${when}: ${b.reason}`;
  }
  if (b.status === 'running') {
    return 'Backup running';
  }
  return `Last backup ${when}: ${b.filesCopied} new file${b.filesCopied === 1 ? '' : 's'}`;
}

/** Disks plugged into the server: space, who is using them, last backup, actions. */
export default function DisksScreen({ navigation }: Props) {
  const t = useTokens();
  // Formatting needs mkfs on the server; the button is hidden without it.
  const canFormat = useCapability('diskFormat');
  const [disks, setDisks] = useState<Disk[] | null>(null);
  const [summary, setSummary] = useState<BackupSummary | null>(null);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [formatting, setFormatting] = useState<Disk | null>(null);
  const [typed, setTyped] = useState('');
  const [fstype, setFstype] = useState<'ext4' | 'exfat'>('ext4');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await listDisks();
      setDisks(res.disks);
      setSummary(res.backup);
      setError('');
    } catch (err) {
      setError(errText(err));
      setDisks((d) => d ?? []);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
      const id = setInterval(load, 5000);
      return () => clearInterval(id);
    }, [load]),
  );

  const backup = (d: Disk) =>
    Alert.alert(
      `Back up to ${d.model}?`,
      'Copies family files that are not on this disk yet. Nothing on the disk is deleted or replaced. Progress shows here; the disk stays connected until you tap Safely unplug.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Back up',
          onPress: async () => {
            try {
              await backupToDisk(d.id);
              haptic.success();
              toast.success('Backup started');
              load();
            } catch (err) {
              toast.error('Could not start the backup', errText(err));
            }
          },
        },
      ],
    );

  const eject = async (d: Disk) => {
    try {
      const res = await ejectDisk(d.id);
      haptic.success();
      if (res.waiting) {
        toast.info('Not yet', res.message);
      } else {
        toast.success(`Safe to unplug ${d.model}`);
      }
      load();
    } catch (err) {
      toast.error('Could not unplug safely', errText(err));
    }
  };

  const doFormat = async () => {
    if (!formatting) {
      return;
    }
    setBusy(true);
    try {
      await formatDisk(formatting.id, fstype, typed.trim());
      haptic.success();
      toast.success('Disk formatted', 'It appears again in a few seconds.');
      setFormatting(null);
      load();
    } catch (err) {
      toast.error('Not formatted', errText(err));
    } finally {
      setBusy(false);
    }
  };

  const onRefresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  return (
    <Screen>
      <SubHeader title="Disks" onBack={() => navigation.goBack()} />
      <ScrollView
        contentContainerStyle={styles.content}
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
        {summary?.reminder ? (
          <Card style={[styles.note, { borderColor: withAlpha(t.warning, 0.5) }]}>
            <DatabaseBackup size={18} color={t.warning} />
            <Text variant="small" color={t.textSecondary} style={styles.flex}>
              {summary.reminder}
            </Text>
          </Card>
        ) : null}

        {disks === null ? (
          <View style={styles.pad}>
            <SkeletonRow />
            <SkeletonRow />
          </View>
        ) : error && !disks.length ? (
          <EmptyState
            icon={CloudOff}
            title="Could not load disks"
            subtitle={error}
            actionLabel="Try again"
            onAction={onRefresh}
          />
        ) : !disks.length ? (
          <EmptyState
            icon={Plug}
            title="No disk plugged in"
            subtitle="Plug a USB disk into the server. It shows up here and in Notifications, read-only, and nothing happens until you choose."
          />
        ) : (
          disks.map((d) => {
            const used =
              d.totalBytes && d.freeBytes !== null
                ? (d.totalBytes - d.freeBytes) / d.totalBytes
                : 0;
            return (
              <Card key={d.id} style={styles.disk}>
                <View style={styles.row}>
                  <View style={[styles.icon, { backgroundColor: withAlpha(t.accent, 0.1) }]}>
                    <HardDrive size={22} color={t.accent} />
                  </View>
                  <View style={styles.flex}>
                    <Text variant="small" weight="600" numberOfLines={1}>
                      {d.model}
                    </Text>
                    <Text variant="tiny" color={t.textMuted} numberOfLines={1}>
                      {[formatBytes(d.sizeBytes), d.fstype.toUpperCase(), d.label]
                        .filter(Boolean)
                        .join(' • ')}
                    </Text>
                  </View>
                  <Badge
                    label={d.readOnly ? 'Read-only' : 'Writing'}
                    tone={d.readOnly ? 'neutral' : 'warning'}
                  />
                </View>
                {d.totalBytes ? (
                  <>
                    <ProgressBar
                      progress={used}
                      color={used >= 0.95 ? t.error : used >= 0.9 ? t.warning : t.accent}
                    />
                    <Text variant="tiny" color={t.textSecondary}>
                      {formatBytes(d.freeBytes || 0)} free of {formatBytes(d.totalBytes)}
                    </Text>
                  </>
                ) : null}
                {d.progress ? (
                  <View style={styles.progress}>
                    <ProgressBar
                      progress={d.progress.total ? d.progress.done / d.progress.total : 0}
                      color={t.accent}
                    />
                    <Text variant="tiny" color={t.textSecondary}>
                      {progressText(d.progress)}
                    </Text>
                  </View>
                ) : d.busy || d.usedBy.length ? (
                  <Text variant="tiny" color={t.textSecondary}>
                    {d.busy ?? `In use by ${d.usedBy.join(', ')}`}
                  </Text>
                ) : null}
                <Text variant="tiny" color={t.textMuted}>
                  {lastBackupText(d)}
                </Text>
                {d.lockNote ? (
                  <View style={styles.row}>
                    <Info size={14} color={t.textMuted} />
                    <Text variant="tiny" color={t.textMuted} style={styles.flex}>
                      {d.lockNote}
                    </Text>
                  </View>
                ) : null}
                <View style={styles.actions}>
                  <Button
                    title="Browse"
                    icon={FolderOpen}
                    size="sm"
                    variant="secondary"
                    onPress={() =>
                      navigation.navigate('DiskBrowse', { diskId: d.id, name: d.model })
                    }
                  />
                  {d.actions.backup ? (
                    <Button
                      title="Back up"
                      icon={DatabaseBackup}
                      size="sm"
                      onPress={() => backup(d)}
                    />
                  ) : null}
                  <Button
                    title="Safely unplug"
                    icon={Unplug}
                    size="sm"
                    variant="secondary"
                    onPress={() => eject(d)}
                  />
                  {d.actions.format && canFormat ? (
                    <Button
                      title="Format…"
                      icon={Eraser}
                      size="sm"
                      variant="destructive"
                      onPress={() => {
                        setTyped('');
                        setFormatting(d);
                      }}
                    />
                  ) : null}
                </View>
              </Card>
            );
          })
        )}
      </ScrollView>

      <ActionSheet
        visible={!!formatting}
        onClose={() => setFormatting(null)}
        title={`Erase ${formatting?.model ?? 'disk'}?`}
        subtitle="Everything on this disk is deleted for good. Alpha Cloud never formats a disk unless you do this."
      >
        <View style={styles.sheet}>
          <View style={styles.actions}>
            {(['ext4', 'exfat'] as const).map((f) => (
              <Button
                key={f}
                title={f === 'ext4' ? 'ext4 (can lock backups)' : 'exFAT (also Windows/Mac)'}
                size="sm"
                variant={fstype === f ? 'primary' : 'secondary'}
                onPress={() => setFstype(f)}
              />
            ))}
          </View>
          <Input
            label={`Type the disk name to confirm: ${formatting?.model ?? ''}`}
            value={typed}
            onChangeText={setTyped}
            autoCapitalize="none"
            autoCorrect={false}
          />
          <Button
            title="Erase and format"
            variant="destructive"
            disabled={typed.trim() !== formatting?.model}
            loading={busy}
            onPress={doFormat}
            fullWidth
          />
        </View>
      </ActionSheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: spacing.lg, gap: spacing.md, paddingBottom: spacing.xxxl },
  pad: { paddingHorizontal: spacing.lg },
  note: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderWidth: 1 },
  disk: { gap: spacing.sm },
  progress: { gap: spacing.xs },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  icon: {
    width: 44,
    height: 44,
    borderRadius: borderRadius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  sheet: { paddingHorizontal: spacing.xl, paddingVertical: spacing.md, gap: spacing.md },
});
