import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useIsFocused } from '@react-navigation/native';
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  type LucideIcon,
} from 'lucide-react-native';
import Text from './Text';
import { borderRadius, layout, spacing, useTokens, withAlpha } from '../theme';
import { DURATION, useMotion } from '../utils/motion';
import { haptic } from '../utils/haptics';

/** Full-screen background with optional top safe-area padding. */
export function Screen({
  children,
  safeTop = true,
  style,
}: {
  children: React.ReactNode;
  safeTop?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const t = useTokens();
  const insets = useSafeAreaInsets();
  return (
    <View
      style={[styles.flex, { backgroundColor: t.bg }, safeTop && { paddingTop: insets.top }, style]}
    >
      {children}
    </View>
  );
}

/** Back button + title header for pushed screens. */
export function SubHeader({
  title,
  onBack,
  right,
}: {
  title: string;
  onBack: () => void;
  right?: React.ReactNode;
}) {
  const t = useTokens();
  return (
    <View style={[styles.subHeader, { borderBottomColor: t.border }]}>
      <Pressable onPress={onBack} hitSlop={12} style={styles.back} accessibilityLabel="Back">
        <ChevronLeft size={24} color={t.textPrimary} />
      </Pressable>
      <Text variant="h3" style={styles.flex} numberOfLines={1}>
        {title}
      </Text>
      <View style={styles.right}>{right}</View>
    </View>
  );
}

export function Avatar({
  name,
  size = 40,
  admin,
}: {
  name?: string;
  size?: number;
  admin?: boolean;
}) {
  const t = useTokens();
  return (
    <View
      style={[
        styles.avatar,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: withAlpha(t.accent, 0.15),
          borderColor: admin ? t.warning : withAlpha(t.accent, 0.4),
        },
      ]}
    >
      <Text variant={size >= 56 ? 'h2' : 'small'} weight="700" color={t.accent}>
        {initialsOf(name)}
      </Text>
    </View>
  );
}

export function initialsOf(name?: string): string {
  const parts = (name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) {
    return '?';
  }
  return ((parts[0][0] || '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

export function SectionTitle({ title, right }: { title: string; right?: React.ReactNode }) {
  const t = useTokens();
  return (
    <View style={styles.sectionTitle}>
      <Text variant="tiny" weight="600" color={t.textMuted} style={styles.upper}>
        {title}
      </Text>
      {right}
    </View>
  );
}

interface RowProps {
  icon?: LucideIcon;
  iconColor?: string;
  label: string;
  value?: string;
  detail?: string;
  onPress?: () => void;
  right?: React.ReactNode;
  destructive?: boolean;
  chevron?: boolean;
}

/** Settings-style row. */
export function ListRow({
  icon: Icon,
  iconColor,
  label,
  value,
  detail,
  onPress,
  right,
  destructive,
  chevron,
}: RowProps) {
  const t = useTokens();
  const color = destructive ? t.error : t.textPrimary;
  const body = (
    <>
      {Icon ? (
        <View
          style={[
            styles.rowIcon,
            { backgroundColor: withAlpha(iconColor ?? (destructive ? t.error : t.accent), 0.12) },
          ]}
        >
          <Icon size={18} color={iconColor ?? (destructive ? t.error : t.accent)} />
        </View>
      ) : null}
      <View style={styles.flex}>
        <Text variant="body" weight="500" color={color}>
          {label}
        </Text>
        {detail ? (
          <Text variant="tiny" color={t.textMuted}>
            {detail}
          </Text>
        ) : null}
      </View>
      {value ? (
        <Text variant="small" color={t.textSecondary} numberOfLines={1} style={styles.value}>
          {value}
        </Text>
      ) : null}
      {right}
      {chevron ?? !!onPress ? <ChevronRight size={18} color={t.textMuted} /> : null}
    </>
  );
  if (!onPress) {
    return <View style={styles.row}>{body}</View>;
  }
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: t.surfaceAlt }]}
    >
      {body}
    </Pressable>
  );
}

/** Rounded group of rows with hairline separators. */
export function RowGroup({ children }: { children: React.ReactNode }) {
  const t = useTokens();
  const items = React.Children.toArray(children).filter(Boolean);
  return (
    <View style={[styles.group, { backgroundColor: t.surface, borderColor: t.border }]}>
      {items.map((child, i) => (
        <View key={i}>
          {i > 0 ? <View style={[styles.sep, { backgroundColor: t.border }]} /> : null}
          {child}
        </View>
      ))}
    </View>
  );
}

/** Collapsible section (spec 4.6: Menu sections). */
export function Collapsible({
  title,
  initiallyOpen = false,
  children,
}: {
  title: string;
  initiallyOpen?: boolean;
  children: React.ReactNode;
}) {
  const t = useTokens();
  const [open, setOpen] = useState(initiallyOpen);
  const { timing } = useMotion();
  const rotate = useSharedValue(initiallyOpen ? 180 : 0);
  const arrow = useAnimatedStyle(() => ({ transform: [{ rotate: `${rotate.value}deg` }] }));
  return (
    <View style={styles.collapsible}>
      <Pressable
        onPress={() => {
          rotate.value = timing(open ? 0 : 180, DURATION.base);
          setOpen((o) => !o);
        }}
        style={styles.collapseHeader}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
      >
        <Text variant="tiny" weight="600" color={t.textMuted} style={[styles.upper, styles.flex]}>
          {title}
        </Text>
        <Animated.View style={arrow}>
          <ChevronDown size={18} color={t.textMuted} />
        </Animated.View>
      </Pressable>
      {open ? children : null}
    </View>
  );
}

/** Tabs with a sliding indicator (Photos filter, settings tabs). */
export function SegmentedTabs<K extends string>({
  tabs,
  value,
  onChange,
}: {
  tabs: { key: K; label: string; icon?: LucideIcon }[];
  value: K;
  onChange: (k: K) => void;
}) {
  const t = useTokens();
  const { spring } = useMotion();
  const [width, setWidth] = useState(0);
  const index = Math.max(
    0,
    tabs.findIndex((x) => x.key === value),
  );
  const x = useSharedValue(0);
  const tabWidth = width / tabs.length;

  useEffect(() => {
    x.value = spring(index * tabWidth);
  }, [index, tabWidth, x, spring]);

  const indicator = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));

  return (
    <View
      style={[styles.segment, { backgroundColor: t.surface, borderColor: t.border }]}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width - 8)}
    >
      {width > 0 ? (
        <Animated.View
          style={[
            styles.segmentIndicator,
            { width: tabWidth, backgroundColor: withAlpha(t.accent, 0.16) },
            indicator,
          ]}
        />
      ) : null}
      {tabs.map((tab) => {
        const active = tab.key === value;
        const Icon = tab.icon;
        return (
          <Pressable
            key={tab.key}
            onPress={() => {
              haptic.selection();
              onChange(tab.key);
            }}
            style={styles.segmentItem}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
          >
            {Icon ? <Icon size={16} color={active ? t.accent : t.textSecondary} /> : null}
            <Text
              variant="small"
              weight="600"
              color={active ? t.accent : t.textSecondary}
              numberOfLines={1}
            >
              {tab.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** Fades content in when its tab gains focus (spec 5.1.4, 150ms). */
export function FocusFade({ children }: { children: React.ReactNode }) {
  const focused = useIsFocused();
  const { timing } = useMotion();
  const opacity = useSharedValue(0);
  useEffect(() => {
    opacity.value = focused ? timing(1, DURATION.fast) : 0;
  }, [focused, opacity, timing]);
  const style = useAnimatedStyle(() => ({ opacity: opacity.value }));
  return <Animated.View style={[styles.flex, style]}>{children}</Animated.View>;
}

/** Hero entrance: fade + 12px slide up, 250ms, once (spec 5.1.1). */
export function HeroEntrance({
  children,
  style,
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const { timing } = useMotion();
  const opacity = useSharedValue(0);
  const y = useSharedValue(12);
  useEffect(() => {
    opacity.value = timing(1, DURATION.base);
    y.value = timing(0, DURATION.base);
  }, [opacity, y, timing]);
  const animated = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ translateY: y.value }],
  }));
  return <Animated.View style={[style, animated]}>{children}</Animated.View>;
}

/** Selection checkbox with scale-in (spec 5.1.6). */
export function SelectCheck({ selected }: { selected: boolean }) {
  const t = useTokens();
  const { spring } = useMotion();
  const scale = useSharedValue(selected ? 1 : 0);
  useEffect(() => {
    scale.value = spring(selected ? 1 : 0);
  }, [selected, scale, spring]);
  const fill = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  return (
    <View style={[styles.check, selected ? { borderColor: t.accent } : styles.checkIdle]}>
      <Animated.View
        style={[StyleSheet.absoluteFill, styles.checkFill, { backgroundColor: t.accent }, fill]}
      >
        <Check size={14} color={t.onAccent} strokeWidth={3} />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  subHeader: {
    height: layout.headerHeight,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  back: { padding: spacing.xs },
  right: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  avatar: { alignItems: 'center', justifyContent: 'center', borderWidth: 2 },
  sectionTitle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.xl,
    paddingBottom: spacing.sm,
  },
  upper: { textTransform: 'uppercase', letterSpacing: 0.8 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    minHeight: 52,
  },
  rowIcon: {
    width: 34,
    height: 34,
    borderRadius: borderRadius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  value: { maxWidth: '45%' },
  group: {
    marginHorizontal: spacing.lg,
    borderRadius: borderRadius.lg,
    borderWidth: 1,
    overflow: 'hidden',
  },
  sep: { height: StyleSheet.hairlineWidth, marginLeft: spacing.lg },
  collapsible: { marginBottom: spacing.sm },
  collapseHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.xl,
    paddingBottom: spacing.sm,
  },
  segment: {
    flexDirection: 'row',
    borderWidth: 1,
    borderRadius: borderRadius.md,
    padding: 4,
    marginHorizontal: spacing.lg,
  },
  segmentIndicator: {
    position: 'absolute',
    top: 4,
    bottom: 4,
    left: 4,
    borderRadius: borderRadius.sm,
  },
  segmentItem: {
    flex: 1,
    height: 36,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  check: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 2,
    overflow: 'hidden',
    backgroundColor: 'rgba(0,0,0,0.25)',
  },
  checkIdle: { borderColor: '#FFFFFF' },
  checkFill: { alignItems: 'center', justifyContent: 'center', borderRadius: 12 },
});
