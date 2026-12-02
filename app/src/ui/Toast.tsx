import React, { useEffect } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CircleAlert, CircleCheck, Info, TriangleAlert } from 'lucide-react-native';
import { create } from 'zustand';
import Text from './Text';
import { borderRadius, layout, shadows, spacing, useTokens } from '../theme';
import { DURATION, useMotion } from '../utils/motion';

export type ToastType = 'info' | 'success' | 'warning' | 'error';

interface ToastData {
  id: number;
  type: ToastType;
  title: string;
  message?: string;
  /** ms; 0 keeps it until tapped or swiped away. */
  duration: number;
  action?: { label: string; onPress: () => void };
  onPress?: () => void;
}

interface ToastState {
  current: ToastData | null;
  show: (t: Omit<ToastData, 'id' | 'duration'> & { duration?: number }) => void;
  hide: () => void;
}

let nextId = 1;

// Short, like Android's own snackbars; longer only when there's a button to
// reach or an error to read. Any toast can be swiped away sooner.
export const TOAST_MS = { short: 2000, normal: 2500, action: 4000, error: 4000 };

export const useToastStore = create<ToastState>((set) => ({
  current: null,
  show: (t) =>
    set({
      current: { duration: t.action ? TOAST_MS.action : TOAST_MS.normal, ...t, id: nextId++ },
    }),
  hide: () => set({ current: null }),
}));

/** Show a toast from anywhere (stores, handlers). */
export const toast = {
  show: (t: Parameters<ToastState['show']>[0]) => useToastStore.getState().show(t),
  success: (title: string, message?: string) =>
    useToastStore.getState().show({ type: 'success', title, message, duration: TOAST_MS.short }),
  error: (title: string, message?: string) =>
    useToastStore.getState().show({ type: 'error', title, message, duration: TOAST_MS.error }),
  info: (title: string, message?: string) =>
    useToastStore.getState().show({ type: 'info', title, message, duration: TOAST_MS.normal }),
};

/** Rendered once at the app root, above the tab bar. */
export function ToastHost() {
  const t = useTokens();
  const insets = useSafeAreaInsets();
  const { current, hide } = useToastStore();
  const { timing } = useMotion();
  const opacity = useSharedValue(0);
  const translateY = useSharedValue(12);
  const translateX = useSharedValue(0);

  useEffect(() => {
    if (!current) {
      return;
    }
    translateX.value = 0;
    opacity.value = timing(1, DURATION.slow);
    translateY.value = timing(0, DURATION.slow);
    if (current.duration > 0) {
      const id = setTimeout(hide, current.duration);
      return () => clearTimeout(id);
    }
  }, [current, hide, opacity, translateY, translateX, timing]);

  // Swipe sideways to dismiss; a short drag springs back.
  const swipe = Gesture.Pan()
    .activeOffsetX([-12, 12])
    .onUpdate((e) => {
      translateX.value = e.translationX;
    })
    .onEnd((e) => {
      if (Math.abs(e.translationX) > 80 || Math.abs(e.velocityX) > 800) {
        const dir = e.translationX < 0 ? -1 : 1;
        translateX.value = withTiming(dir * 500, { duration: 150 });
        opacity.value = withTiming(0, { duration: 150 }, () => runOnJS(hide)());
      } else {
        translateX.value = withTiming(0, { duration: 150 });
      }
    });

  const style = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ translateY: translateY.value }, { translateX: translateX.value }],
  }));

  if (!current) {
    return null;
  }

  const color = { info: t.info, success: t.success, warning: t.warning, error: t.error }[
    current.type
  ];
  const Icon = { info: Info, success: CircleCheck, warning: TriangleAlert, error: CircleAlert }[
    current.type
  ];

  const dismiss = () => {
    opacity.value = 0;
    translateY.value = 12;
    hide();
  };

  return (
    <Animated.View
      pointerEvents="box-none"
      style={[styles.wrap, { bottom: insets.bottom + layout.tabBarHeight + spacing.md }, style]}
    >
      <GestureDetector gesture={swipe}>
        <Pressable
          accessibilityRole="alert"
          onPress={() => {
            current.onPress?.();
            dismiss();
          }}
          style={[styles.toast, shadows.lg, { backgroundColor: t.surface, borderColor: t.border }]}
        >
          <View style={[styles.stripe, { backgroundColor: color }]} />
          <Icon size={20} color={color} />
          <View style={styles.body}>
            <Text variant="small" weight="600" numberOfLines={2}>
              {current.title}
            </Text>
            {current.message ? (
              <Text variant="tiny" color={t.textSecondary} numberOfLines={2}>
                {current.message}
              </Text>
            ) : null}
          </View>
          {current.action ? (
            <Pressable
              hitSlop={8}
              onPress={() => {
                current.action!.onPress();
                dismiss();
              }}
            >
              <Text variant="small" weight="700" color={t.accent}>
                {current.action.label}
              </Text>
            </Pressable>
          ) : null}
        </Pressable>
      </GestureDetector>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: spacing.lg, right: spacing.lg },
  toast: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.md,
    paddingRight: spacing.lg,
    paddingLeft: spacing.lg + 4,
    borderRadius: borderRadius.md,
    borderWidth: 1,
    overflow: 'hidden',
  },
  stripe: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 4 },
  body: { flex: 1, gap: 2 },
});
