import React, { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { Cpu, DatabaseBackup, HardDrive, MemoryStick, ShieldAlert } from 'lucide-react-native';
import Card from '../ui/Card';
import Text from '../ui/Text';
import { ProgressBar } from '../ui/Progress';
import Skeleton from '../ui/Skeleton';
import { getSystemInfo } from '../api/admin';
import { formatBytes, formatRelative, storageLabel } from '../utils/helpers';
import { useCapability } from '../store/capabilitiesStore';
import { spacing, useTokens } from '../theme';
import type { SystemInfo } from '../types/models';

const REFRESH_MS = 10_000;

function uptime(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  return d ? `${d} d ${h} h` : `${h} h ${Math.floor((seconds % 3600) / 60)} min`;
}

function Meter({
  icon: Icon,
  label,
  value,
  detail,
  fraction,
}: {
  icon: typeof Cpu;
  label: string;
  value: string;
  detail?: string;
  fraction: number;
}) {
  const t = useTokens();
  const color = fraction >= 0.9 ? t.error : fraction >= 0.75 ? t.warning : t.accent;
  return (
    <View style={styles.meter}>
      <View style={styles.line}>
        <Icon size={16} color={t.textSecondary} />
        <Text variant="small" weight="600" style={styles.flex}>
          {label}
        </Text>
        <Text variant="small" color={t.textSecondary}>
          {value}
        </Text>
      </View>
      <ProgressBar progress={Math.min(Math.max(fraction, 0), 1)} color={color} />
      {detail ? (
        <Text variant="tiny" color={t.textMuted} numberOfLines={1}>
          {detail}
        </Text>
      ) : null}
    </View>
  );
}

/** Live storage, RAM and CPU of the server (admin), refreshed every 10 s on screen. */
export default function ServerHealthCard() {
  const t = useTokens();
  // Backups go to plug-in disks: no reminder on servers without them.
  const hasDisks = useCapability('plugInDisks');
  const [info, setInfo] = useState<SystemInfo | null>(null);
  const [failed, setFailed] = useState(false);

  useFocusEffect(
    useCallback(() => {
      let alive = true;
      const load = () =>
        getSystemInfo()
          .then((s) => {
            if (alive) {
              setInfo(s);
              setFailed(false);
            }
          })
          .catch(() => alive && setFailed(true));
      load();
      const id = setInterval(load, REFRESH_MS);
      return () => {
        alive = false;
        clearInterval(id);
      };
    }, []),
  );

  return (
    <Card style={styles.card}>
      <View style={styles.line}>
        <Text variant="small" weight="600" style={styles.flex}>
          Server health
        </Text>
        {info ? (
          <Text variant="tiny" color={t.textMuted}>
            up {uptime(info.uptimeSeconds)}
          </Text>
        ) : null}
      </View>
      {!info ? (
        failed ? (
          <Text variant="tiny" color={t.textMuted}>
            Live figures need the updated server (make update).
          </Text>
        ) : (
          <>
            <Skeleton width="100%" height={10} />
            <Skeleton width="100%" height={10} />
          </>
        )
      ) : (
        <>
          <Meter
            icon={Cpu}
            label="CPU"
            value={`${info.cpu.usagePercent}%`}
            detail={`${info.cpu.cores} cores · load ${info.cpu.loadAverage
              .map((n) => n.toFixed(2))
              .join(' ')} · ${info.cpu.model}`}
            fraction={info.cpu.usagePercent / 100}
          />
          <Meter
            icon={MemoryStick}
            label="RAM"
            value={`${formatBytes(info.memory.usedBytes)} of ${formatBytes(
              info.memory.totalBytes,
            )}`}
            detail={`${formatBytes(info.memory.availableBytes)} available`}
            fraction={info.memory.totalBytes ? info.memory.usedBytes / info.memory.totalBytes : 0}
          />
          {info.smart?.failing.length ? (
            <View style={styles.line}>
              <ShieldAlert size={16} color={t.error} />
              <Text variant="tiny" weight="600" color={t.error} style={styles.flex}>
                {info.smart.failing.map(storageLabel).join(' and ')} reports a disk failure (SMART).
                Back up now and replace it. On the server: make disk-health
              </Text>
            </View>
          ) : null}
          {info.disks.drives.map((d) => (
            <Meter
              key={d.name}
              icon={HardDrive}
              label={storageLabel(d.name)}
              value={`${formatBytes(d.freeBytes)} free of ${formatBytes(d.totalBytes)}`}
              fraction={d.totalBytes ? (d.totalBytes - d.freeBytes) / d.totalBytes : 0}
            />
          ))}
          {info.backup && hasDisks ? (
            <View style={styles.meter}>
              <View style={styles.line}>
                <DatabaseBackup size={16} color={t.textSecondary} />
                <Text variant="small" weight="600" style={styles.flex}>
                  Last backup
                </Text>
                <Text variant="small" color={t.textSecondary}>
                  {info.backup.last
                    ? formatRelative(info.backup.last.finishedAt || info.backup.last.startedAt)
                    : 'Never'}
                </Text>
              </View>
              {info.backup.last ? (
                <Text variant="tiny" color={t.textMuted} numberOfLines={2}>
                  {info.backup.last.status === 'stopped'
                    ? `Stopped: ${info.backup.last.reason}`
                    : info.backup.last.status === 'nothing_new'
                    ? 'Complete: nothing new'
                    : `Complete: ${info.backup.last.filesCopied} new files`}
                  {info.backup.last.diskModel ? ` on ${info.backup.last.diskModel}` : ''}
                  {info.backup.last.diskFreeBytes !== null && info.backup.last.diskTotalBytes
                    ? ` · ${formatBytes(info.backup.last.diskFreeBytes)} free of ${formatBytes(
                        info.backup.last.diskTotalBytes,
                      )}`
                    : ''}
                </Text>
              ) : null}
              {info.backup.reminder ? (
                <Text variant="tiny" weight="600" color={t.warning}>
                  {info.backup.reminder}
                </Text>
              ) : null}
            </View>
          ) : null}
        </>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: spacing.md, marginHorizontal: spacing.lg, marginTop: spacing.lg },
  meter: { gap: 6 },
  line: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  flex: { flex: 1 },
});
