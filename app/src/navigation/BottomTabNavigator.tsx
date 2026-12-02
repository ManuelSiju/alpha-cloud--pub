import React, { useEffect } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { createBottomTabNavigator, type BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, { useAnimatedStyle, useSharedValue, withSequence } from 'react-native-reanimated';
import { FolderOpen, Home, Menu, Plus, Users, type LucideIcon } from 'lucide-react-native';
import HomeScreen from '../screens/HomeScreen';
import PhotosScreen from '../screens/PhotosScreen';
import FamilyStashScreen from '../screens/FamilyStashScreen';
import MenuScreen from '../screens/MenuScreen';
import UploadSheet, { openUploadSheet } from '../components/UploadSheet';
import Text from '../ui/Text';
import { layout, shadows, spacing, useTokens } from '../theme';
import { useMotion } from '../utils/motion';
import { haptic } from '../utils/haptics';
import type { MainTabParamList } from '../types/navigation';

const Tab = createBottomTabNavigator<MainTabParamList>();

const TABS: Record<
  Exclude<keyof MainTabParamList, 'UploadTab'>,
  { label: string; icon: LucideIcon }
> = {
  Home: { label: 'Home', icon: Home },
  Stash: { label: 'My Stash', icon: FolderOpen },
  Family: { label: 'Family', icon: Users },
  Menu: { label: 'Menu', icon: Menu },
};

function NoScreen() {
  return null;
}

/** Home · Photos · (+) · Family · Menu, with a raised upload button. */
function TabBar({ state, navigation }: BottomTabBarProps) {
  const t = useTokens();
  const insets = useSafeAreaInsets();
  const { timing } = useMotion();
  const rotation = useSharedValue(0);
  const scale = useSharedValue(1);

  // Spec 5.1.3: the FAB gives a short rotate + pulse when the tab changes.
  useEffect(() => {
    rotation.value = timing(rotation.value + 90, 200);
    scale.value = withSequence(timing(1.12, 100), timing(1, 100));
  }, [state.index, rotation, scale, timing]);

  const fabStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${rotation.value}deg` }, { scale: scale.value }],
  }));

  return (
    <View
      style={[
        styles.bar,
        {
          backgroundColor: t.surface,
          borderTopColor: t.border,
          paddingBottom: insets.bottom,
          height: layout.tabBarHeight + insets.bottom,
        },
      ]}
    >
      {state.routes.map((route, index) => {
        if (route.name === 'UploadTab') {
          return (
            <View key={route.key} style={styles.item}>
              <Pressable
                onPress={() => {
                  haptic.medium();
                  openUploadSheet();
                }}
                accessibilityRole="button"
                accessibilityLabel="Upload"
                style={[styles.fab, shadows.lg, { backgroundColor: t.accent, borderColor: t.bg }]}
              >
                <Animated.View style={fabStyle}>
                  <Plus size={28} color={t.onAccent} strokeWidth={2.6} />
                </Animated.View>
              </Pressable>
            </View>
          );
        }
        const tab = TABS[route.name as keyof typeof TABS];
        const focused = state.index === index;
        const color = focused ? t.accent : t.textMuted;
        const Icon = tab.icon;
        return (
          <Pressable
            key={route.key}
            style={styles.item}
            accessibilityRole="tab"
            accessibilityState={{ selected: focused }}
            accessibilityLabel={tab.label}
            onPress={() => {
              const event = navigation.emit({
                type: 'tabPress',
                target: route.key,
                canPreventDefault: true,
              });
              if (!focused && !event.defaultPrevented) {
                haptic.selection();
                navigation.navigate(route.name);
              }
            }}
          >
            <Icon size={22} color={color} strokeWidth={focused ? 2.4 : 2} />
            <Text variant="tiny" weight={focused ? '600' : '500'} color={color}>
              {tab.label}
            </Text>
          </Pressable>
        );
      })}
      <UploadSheet />
    </View>
  );
}

const renderTabBar = (props: BottomTabBarProps) => <TabBar {...props} />;

export default function BottomTabNavigator() {
  return (
    <Tab.Navigator tabBar={renderTabBar} screenOptions={{ headerShown: false, lazy: true }}>
      <Tab.Screen name="Home" component={HomeScreen} />
      <Tab.Screen name="Stash" component={PhotosScreen} />
      <Tab.Screen name="UploadTab" component={NoScreen} />
      <Tab.Screen name="Family" component={FamilyStashScreen} />
      <Tab.Screen name="Menu" component={MenuScreen} />
    </Tab.Navigator>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', borderTopWidth: StyleSheet.hairlineWidth },
  item: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 2, paddingTop: spacing.xs },
  fab: {
    width: layout.fabSize,
    height: layout.fabSize,
    borderRadius: layout.fabSize / 2,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: -layout.fabSize / 2,
    borderWidth: 4,
  },
});
