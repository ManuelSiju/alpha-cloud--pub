import React, { useCallback, useState } from 'react';
import { ActivityIndicator, StyleSheet, Switch, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { Clock, Magnet, TriangleAlert } from 'lucide-react-native';
import Card from '../ui/Card';
import Text from '../ui/Text';
import Badge from '../ui/Badge';
import ActionSheet from '../ui/ActionSheet';
import { ListRow } from '../ui/Layout';
import { toast } from '../ui/Toast';
import PinPromptSheet from './PinPromptSheet';
import { getQbStatus, setQb, setQbAutoOffHours, type QbStatus } from '../api/admin';
import { ApiError } from '../api/client';
import { haptic } from '../utils/haptics';
import { spacing, useTokens } from '../theme';

const HOURS = [1, 2, 4, 6, 12, 24];

const clock = (iso: string) =>
  new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** Admin Panel → qBittorrent: on/off switch with status (admins only). */
export default function QbittorrentCard({ onState }: { onState?: (on: boolean) => void }) {
  const t = useTokens();
  const [status, setStatus] = useState<QbStatus | null>(null);
  const [failed, setFailed] = useState('');
  const [busy, setBusy] = useState(false);
  const [askPin, setAskPin] = useState(false);
  const [pickHours, setPickHours] = useState(false);

  const apply = useCallback(
    (s: QbStatus) => {
      setStatus(s);
      setFailed('');
      onState?.(s.on);
    },
    [onState],
  );

  const load = useCallback(async () => {
    try {
      apply(await getQbStatus());
    } catch (err) {
      setFailed(err instanceof ApiError ? err.message : 'Could not load');
    }
  }, [apply]);

  useFocusEffect(
    useCallback(() => {
      load();
      const id = setInterval(load, 30_000);
      return () => clearInterval(id);
    }, [load]),
  );

  const turnOff = async () => {
    setBusy(true);
    try {
      apply(await setQb('off'));
      haptic.success();
      toast.success('qBittorrent off', 'Port 6881 closed. Downloads continue next time.');
    } catch (err) {
      toast.error('Could not turn it off', err instanceof ApiError ? err.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  const on = !!status?.on;
  return (
    <Card style={styles.card}>
      <View style={styles.row}>
        <Magnet size={20} color={on ? t.accent : t.textMuted} />
        <View style={styles.flex}>
          <Text variant="body" weight="600">
            qBittorrent
          </Text>
          <Text variant="tiny" color={t.textMuted}>
            {status === null
              ? failed || 'Checking…'
              : on
              ? `On since ${status.onSince ? clock(status.onSince) : '—'} · turns off at ${
                  status.autoOffAt ? clock(status.autoOffAt) : '—'
                }`
              : 'Off'}
          </Text>
        </View>
        {busy ? <ActivityIndicator color={t.accent} /> : null}
        <Badge label={on ? 'On' : 'Off'} tone={on ? 'success' : 'neutral'} />
        <Switch
          value={on}
          disabled={busy || status === null}
          onValueChange={(v) => (v ? setAskPin(true) : turnOff())}
          trackColor={{ false: t.border, true: t.accent }}
          thumbColor="#FFFFFF"
          accessibilityLabel="qBittorrent on or off"
        />
      </View>

      {on && status ? (
        <Text variant="tiny" color={t.textSecondary}>
          {status.activeDownloads} active download{status.activeDownloads === 1 ? '' : 's'} · port
          6881 {status.portOpen === false ? 'closed' : 'open'}
        </Text>
      ) : null}
      {status?.helperError ? (
        <View style={styles.row}>
          <TriangleAlert size={16} color={t.warning} />
          <Text variant="tiny" color={t.warning} style={styles.flex}>
            {status.helperError}
          </Text>
        </View>
      ) : null}

      <ListRow
        icon={Clock}
        label="Turn off automatically after"
        value={status ? `${status.autoOffHours} h` : '—'}
        onPress={() => setPickHours(true)}
      />
      <Text variant="tiny" color={t.textMuted}>
        Only download content you have the right to. Peers can see your home IP while this is on.
      </Text>

      <PinPromptSheet
        visible={askPin}
        onClose={() => setAskPin(false)}
        title="Turn qBittorrent on?"
        subtitle={`Enter your PIN. It opens port 6881 and turns off by itself after ${
          status?.autoOffHours ?? 6
        } h.`}
        confirmLabel="Turn on"
        onSubmit={async (pin) => {
          setBusy(true);
          try {
            apply(await setQb('on', pin));
            haptic.success();
            toast.success('qBittorrent on');
          } finally {
            setBusy(false);
          }
        }}
      />
      <ActionSheet
        visible={pickHours}
        onClose={() => setPickHours(false)}
        title="Turn off automatically after"
        subtitle="You get a warning 10 minutes before, with Keep on 2 more hours."
        actions={HOURS.map((h) => ({
          label: `${h} hour${h === 1 ? '' : 's'}`,
          selected: status?.autoOffHours === h,
          onPress: async () => {
            try {
              apply(await setQbAutoOffHours(h));
            } catch (err) {
              toast.error('Could not save', err instanceof ApiError ? err.message : undefined);
            }
          },
        }))}
      />
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: spacing.sm, marginHorizontal: spacing.lg, marginBottom: spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  flex: { flex: 1 },
});
