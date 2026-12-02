import React, { useEffect } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import Animated, { runOnJS, useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import {
  BellOff,
  CircleAlert,
  CloudUpload,
  HardDrive,
  Info,
  RefreshCw,
  Users,
  X,
  type LucideIcon,
} from 'lucide-react-native';
import Text from '../ui/Text';
import Button from '../ui/Button';
import EmptyState from '../ui/EmptyState';
import { ProgressBar } from '../ui/Progress';
import { useServerNotifications } from '../store/serverNotificationsStore';
import type { NotificationAction, ServerNotification } from '../api/notifications';
import {
  useNotificationsStore,
  type AppNotification,
  type NotificationType,
} from '../store/notificationsStore';
import { layout, shadows, spacing, useTokens, withAlpha } from '../theme';
import { DURATION, useMotion } from '../utils/motion';
import { formatRelative } from '../utils/helpers';
import type { MainStackParamList } from '../types/navigation';

type Props = NativeStackScreenProps<MainStackParamList, 'Notifications'>;

const ICONS: Record<NotificationType, LucideIcon> = {
  upload: CloudUpload,
  sync: RefreshCw,
  storage: HardDrive,
  family: Users,
  error: CircleAlert,
  system: Info,
};

function Item({ n }: { n: AppNotification }) {
  const t = useTokens();
  const { markRead, remove } = useNotificationsStore();
  const x = useSharedValue(0);
  const color =
    n.type === 'error'
      ? t.error
      : n.type === 'storage'
      ? t.warning
      : n.type === 'family'
      ? t.info
      : t.accent;
  const Icon = ICONS[n.type];

  // Swipe right to dismiss (spec: swipe or tap to mark read).
  const pan = Gesture.Pan()
    .activeOffsetX(12)
    .onUpdate((e) => {
      x.value = Math.max(0, e.translationX);
    })
    .onEnd((e) => {
      if (e.translationX > 100) {
        runOnJS(remove)(n.id);
      } else {
        x.value = 0;
      }
    });
  const style = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));

  return (
    <GestureDetector gesture={pan}>
      <Animated.View style={style}>
        <Pressable
          onPress={() => markRead(n.id)}
          style={[
            styles.item,
            { borderBottomColor: t.border },
            !n.read && { backgroundColor: withAlpha(t.accent, 0.05) },
          ]}
        >
          <View style={[styles.icon, { backgroundColor: withAlpha(color, 0.14) }]}>
            <Icon size={18} color={color} />
          </View>
          <View style={styles.flex}>
            <Text variant="small" weight={n.read ? '500' : '700'}>
              {n.title}
            </Text>
            {n.body ? (
              <Text variant="tiny" color={t.textSecondary}>
                {n.body}
              </Text>
            ) : null}
            <Text variant="tiny" color={t.textMuted}>
              {formatRelative(n.createdAt)}
            </Text>
          </View>
          {!n.read ? <View style={[styles.unread, { backgroundColor: t.accent }]} /> : null}
        </Pressable>
      </Animated.View>
    </GestureDetector>
  );
}

/** A notification from the server that needs a decision, with its buttons and Ignore. */
function ServerItem({
  n,
  onNavigate,
}: {
  n: ServerNotification;
  onNavigate: (screen: string, params?: Record<string, unknown>) => void;
}) {
  const t = useTokens();
  const { run, dismiss } = useServerNotifications();
  const press = (a: NotificationAction) => {
    if (a.navigate) {
      onNavigate(a.navigate, a.params);
      return;
    }
    const go = () => run(n, a);
    if (a.confirm) {
      Alert.alert(a.label, a.confirm, [
        { text: 'Cancel', style: 'cancel' },
        {
          text: a.label,
          style: a.style === 'destructive' ? 'destructive' : 'default',
          onPress: go,
        },
      ]);
    } else {
      go();
    }
  };
  return (
    <View
      style={[
        styles.server,
        { borderColor: withAlpha(t.accent, 0.3), backgroundColor: withAlpha(t.accent, 0.06) },
      ]}
    >
      <Text variant="small" weight="700">
        {n.title}
      </Text>
      {n.body ? (
        <Text variant="tiny" color={t.textSecondary}>
          {n.body}
        </Text>
      ) : null}
      {n.progress !== null ? <ProgressBar progress={n.progress} wave /> : null}
      <View style={styles.actions}>
        {n.actions.map((a) => (
          <Button
            key={a.label}
            title={a.label}
            size="sm"
            variant={a.style === 'destructive' ? 'destructive' : 'secondary'}
            onPress={() => press(a)}
          />
        ))}
        <Button title="Ignore" size="sm" variant="ghost" onPress={() => dismiss(n.id)} />
      </View>
      <Text variant="tiny" color={t.textMuted}>
        {formatRelative(n.createdAt)}
      </Text>
    </View>
  );
}

/** Drawer sliding in from the right (spec 4.5.1). */
export default function NotificationsScreen({ navigation }: Props) {
  const t = useTokens();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const panelWidth = Math.min(width * 0.9, 420);
  const { timing } = useMotion();
  const { items, markAllRead, clear } = useNotificationsStore();
  const serverItems = useServerNotifications((s) => s.items);
  useEffect(() => {
    useServerNotifications.getState().refresh();
  }, []);
  const x = useSharedValue(panelWidth);
  const backdrop = useSharedValue(0);

  useEffect(() => {
    x.value = timing(0, DURATION.slow);
    backdrop.value = timing(1, DURATION.base);
  }, [x, backdrop, timing]);

  // However the panel closes (X, backdrop or Android back), what was shown is read.
  useEffect(() => () => useNotificationsStore.getState().markAllRead(), []);

  const close = () => {
    markAllRead();
    x.value = timing(panelWidth, DURATION.base);
    backdrop.value = timing(0, DURATION.base);
    setTimeout(() => navigation.goBack(), DURATION.base);
  };

  const panelStyle = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));
  const backdropStyle = useAnimatedStyle(() => ({ opacity: backdrop.value }));

  return (
    <View style={styles.flex}>
      <Animated.View
        style={[StyleSheet.absoluteFill, { backgroundColor: t.overlay }, backdropStyle]}
      >
        <Pressable style={styles.flex} onPress={close} accessibilityLabel="Close notifications" />
      </Animated.View>
      <Animated.View
        style={[
          styles.panel,
          shadows.lg,
          {
            width: panelWidth,
            backgroundColor: t.bg,
            borderLeftColor: t.border,
            paddingTop: insets.top,
            paddingBottom: insets.bottom,
          },
          panelStyle,
        ]}
      >
        <View style={[styles.header, { borderBottomColor: t.border }]}>
          <Text variant="h3" style={styles.flex}>
            Notifications
          </Text>
          {items.length ? (
            <Pressable onPress={clear} hitSlop={8}>
              <Text variant="small" weight="600" color={t.accent}>
                Clear all
              </Text>
            </Pressable>
          ) : null}
          <Pressable onPress={close} hitSlop={10} accessibilityLabel="Close">
            <X size={22} color={t.textPrimary} />
          </Pressable>
        </View>
        {items.length || serverItems.length ? (
          <ScrollView>
            {serverItems.length ? (
              <View style={styles.serverList}>
                <Text variant="tiny" weight="600" color={t.textMuted} style={styles.section}>
                  NEEDS ATTENTION
                </Text>
                {serverItems.map((n) => (
                  <ServerItem
                    key={n.id}
                    n={n}
                    onNavigate={(screen, params) => {
                      close();
                      setTimeout(
                        () => (navigation as any).navigate(screen, params),
                        DURATION.base + 20,
                      );
                    }}
                  />
                ))}
              </View>
            ) : null}
            {items.map((n) => (
              <Item key={n.id} n={n} />
            ))}
            <Text variant="tiny" color={t.textMuted} center style={styles.hint}>
              Swipe right to dismiss · kept for 7 days
            </Text>
          </ScrollView>
        ) : (
          <EmptyState
            icon={BellOff}
            title="You're all caught up"
            subtitle="Uploads, storage warnings and family activity show up here."
          />
        )}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  panel: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    right: 0,
    borderLeftWidth: StyleSheet.hairlineWidth,
  },
  header: {
    height: layout.headerHeight,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
    paddingHorizontal: spacing.lg,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  item: {
    flexDirection: 'row',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  icon: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  unread: { width: 8, height: 8, borderRadius: 4, marginTop: 6 },
  hint: { padding: spacing.lg },
  serverList: { padding: spacing.lg, gap: spacing.md },
  section: { letterSpacing: 0.8 },
  server: { borderWidth: 1, borderRadius: 14, padding: spacing.md, gap: spacing.sm },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
});
