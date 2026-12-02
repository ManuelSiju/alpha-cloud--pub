import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Bell, Search } from 'lucide-react-native';
import Logo from '../components/Logo';
import Text from './Text';
import { CountBubble } from './Badge';
import { Avatar } from './Layout';
import { useAuthStore } from '../store/authStore';
import { useUnreadCount } from '../store/notificationsStore';
import { useServerNotifications } from '../store/serverNotificationsStore';
import { borderRadius, layout, spacing, useTokens } from '../theme';
import type { MainStackParamList } from '../types/navigation';

/** Sticky 56px header on every tab (spec 2.2): Logo · Search · Bell · Profile. */
export default function Header() {
  const t = useTokens();
  const navigation = useNavigation<NativeStackNavigationProp<MainStackParamList>>();
  const user = useAuthStore((s) => s.user);
  // Local notifications not yet read, plus server ones still waiting for a decision.
  const unread = useUnreadCount() + useServerNotifications((s) => s.items.length);

  return (
    <View style={[styles.header, { backgroundColor: t.bg, borderBottomColor: t.border }]}>
      <Pressable
        onPress={() => navigation.navigate('AccountSettings', { tab: 'account' })}
        hitSlop={8}
        accessibilityLabel="Account and settings"
      >
        <Logo size={30} color={t.accent} />
      </Pressable>

      <Pressable
        onPress={() => navigation.navigate('Search')}
        style={[styles.search, { backgroundColor: t.surface, borderColor: t.border }]}
        accessibilityRole="search"
        accessibilityLabel="Search"
      >
        <Search size={16} color={t.textMuted} />
        <Text variant="small" color={t.textMuted} numberOfLines={1} style={styles.flex}>
          Search photos, files...
        </Text>
      </Pressable>

      <Pressable
        onPress={() => navigation.navigate('Notifications')}
        hitSlop={8}
        accessibilityLabel={unread ? `Notifications, ${unread} unread` : 'Notifications'}
      >
        <Bell size={22} color={t.textPrimary} />
        <CountBubble count={unread} />
      </Pressable>

      <Pressable
        onPress={() => navigation.navigate('AccountSettings', { tab: 'account' })}
        hitSlop={8}
        accessibilityLabel="Profile"
      >
        <Avatar name={user?.name} size={32} admin={user?.role === 'admin'} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    height: layout.headerHeight,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  search: {
    flex: 1,
    height: 36,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: borderRadius.full,
    borderWidth: 1,
  },
  flex: { flex: 1 },
});
