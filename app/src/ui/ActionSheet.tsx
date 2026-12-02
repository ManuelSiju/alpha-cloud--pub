import React, { useEffect, useState } from 'react';
import { BackHandler, Keyboard, Modal, Pressable, StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, runOnJS } from 'react-native-reanimated';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Check, type LucideIcon } from 'lucide-react-native';
import Text from './Text';
import { borderRadius, spacing, useTokens } from '../theme';
import { DURATION, useMotion } from '../utils/motion';

export interface SheetAction {
  label: string;
  icon?: LucideIcon;
  onPress: () => void;
  destructive?: boolean;
  disabled?: boolean;
  /** Marks the current choice in a picker sheet. */
  selected?: boolean;
  /**
   * Run only once this sheet has finished closing: for actions that open
   * another sheet, so two sheets never slide over each other.
   */
  afterClose?: boolean;
}

interface ActionSheetProps {
  visible: boolean;
  onClose: () => void;
  title?: string;
  subtitle?: string;
  actions?: SheetAction[];
  /** Custom content instead of (or above) the action list. */
  children?: React.ReactNode;
}

/** Bottom sheet with drag-to-dismiss (spec 3.6). */
export default function ActionSheet({
  visible,
  onClose,
  title,
  subtitle,
  actions = [],
  children,
}: ActionSheetProps) {
  const t = useTokens();
  const insets = useSafeAreaInsets();
  const { timing } = useMotion();
  const [mounted, setMounted] = useState(visible);
  const translateY = useSharedValue(400);
  const backdrop = useSharedValue(0);
  // A Modal isn't resized for the keyboard on Android, so a sheet with a text
  // field (new folder, rename) would sit behind it. Slide it up above the
  // keyboard instead (a transform, so the layout doesn't jump).
  const lift = useSharedValue(0);

  useEffect(() => {
    if (!mounted) {
      return;
    }
    const show = Keyboard.addListener('keyboardDidShow', (e) => {
      lift.value = timing(e.endCoordinates.height, DURATION.fast);
    });
    const hide = Keyboard.addListener('keyboardDidHide', () => {
      lift.value = timing(0, DURATION.fast);
    });
    return () => {
      show.remove();
      hide.remove();
      lift.value = 0;
    };
  }, [mounted, lift, timing]);

  useEffect(() => {
    if (visible) {
      setMounted(true);
      translateY.value = 400;
      translateY.value = timing(0, DURATION.slow);
      backdrop.value = timing(1, DURATION.base);
    } else if (mounted) {
      Keyboard.dismiss();
      translateY.value = timing(400 + lift.value, DURATION.base);
      backdrop.value = timing(0, DURATION.base);
      const id = setTimeout(() => setMounted(false), DURATION.base);
      return () => clearTimeout(id);
    }
  }, [visible, mounted, translateY, backdrop, lift, timing]);

  useEffect(() => {
    if (!visible) {
      return;
    }
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => sub.remove();
  }, [visible, onClose]);

  const pan = Gesture.Pan()
    .onUpdate((e) => {
      translateY.value = Math.max(0, e.translationY);
    })
    .onEnd((e) => {
      if (e.translationY > 80 || e.velocityY > 800) {
        runOnJS(onClose)();
      } else {
        translateY.value = 0;
      }
    });

  const sheetStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.value - lift.value }],
  }));
  const backdropStyle = useAnimatedStyle(() => ({ opacity: backdrop.value }));

  if (!mounted) {
    return null;
  }

  return (
    <Modal transparent visible statusBarTranslucent animationType="none" onRequestClose={onClose}>
      <GestureHandlerRootView style={styles.flex}>
        <Animated.View
          style={[StyleSheet.absoluteFill, { backgroundColor: t.overlay }, backdropStyle]}
        >
          <Pressable style={styles.flex} onPress={onClose} accessibilityLabel="Close" />
        </Animated.View>
        <GestureDetector gesture={pan}>
          <Animated.View
            style={[
              styles.sheet,
              {
                backgroundColor: t.surface,
                borderColor: t.border,
                paddingBottom: insets.bottom + spacing.md,
              },
              sheetStyle,
            ]}
          >
            <View style={[styles.handle, { backgroundColor: t.border }]} />
            {title ? (
              <View style={styles.header}>
                <Text variant="h3" numberOfLines={1}>
                  {title}
                </Text>
                {subtitle ? (
                  <Text variant="small" color={t.textSecondary} numberOfLines={2}>
                    {subtitle}
                  </Text>
                ) : null}
              </View>
            ) : null}
            {children}
            {actions.map((a, i) => {
              const color = a.destructive ? t.error : t.textPrimary;
              const Icon = a.icon;
              return (
                <View key={a.label}>
                  {a.destructive && i > 0 ? (
                    <View style={[styles.divider, { backgroundColor: t.border }]} />
                  ) : null}
                  <Pressable
                    disabled={a.disabled}
                    onPress={() => {
                      onClose();
                      // Let the sheet start closing before alerts/navigation;
                      // another sheet waits until this one is gone.
                      setTimeout(a.onPress, a.afterClose ? DURATION.base + 50 : DURATION.fast);
                    }}
                    style={({ pressed }) => [
                      styles.item,
                      pressed && { backgroundColor: t.surfaceAlt },
                      a.disabled && styles.disabled,
                    ]}
                  >
                    {Icon ? <Icon size={20} color={color} /> : null}
                    <Text variant="body" weight="500" color={color}>
                      {a.label}
                    </Text>
                    {a.selected ? (
                      <Check size={20} color={t.accent} style={styles.selected} />
                    ) : null}
                  </Pressable>
                </View>
              );
            })}
          </Animated.View>
        </GestureDetector>
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    borderTopLeftRadius: borderRadius.xl,
    borderTopRightRadius: borderRadius.xl,
    borderWidth: 1,
    borderBottomWidth: 0,
    paddingTop: spacing.sm,
  },
  handle: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, marginBottom: spacing.sm },
  header: { paddingHorizontal: spacing.xl, paddingVertical: spacing.sm, gap: 2 },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.lg,
  },
  divider: { height: StyleSheet.hairlineWidth, marginHorizontal: spacing.xl },
  disabled: { opacity: 0.4 },
  selected: { marginLeft: 'auto' },
});
