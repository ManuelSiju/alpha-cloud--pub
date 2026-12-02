import React, { forwardRef } from 'react';
import {
  Pressable,
  StyleSheet,
  TextInput,
  View,
  useWindowDimensions,
  type TextInputProps,
} from 'react-native';
import { Search, X } from 'lucide-react-native';
import Text from './Text';
import { useSettingsStore } from '../store/settingsStore';
import { borderRadius, spacing, textStyle, useTokens } from '../theme';

interface InputProps extends TextInputProps {
  label?: string;
  error?: string;
}

export const Input = forwardRef<TextInput, InputProps>(function Input(
  { label, error, style, ...rest },
  ref,
) {
  const t = useTokens();
  const { width } = useWindowDimensions();
  const pref = useSettingsStore((s) => s.fontSize);
  return (
    <View style={styles.field}>
      {label ? (
        <Text variant="small" color={t.textSecondary}>
          {label}
        </Text>
      ) : null}
      <TextInput
        ref={ref}
        allowFontScaling={false}
        placeholderTextColor={t.textMuted}
        {...rest}
        style={[
          textStyle('body', width, pref),
          styles.input,
          {
            color: t.textPrimary,
            backgroundColor: t.surface,
            borderColor: error ? t.error : t.border,
          },
          style,
        ]}
      />
      {error ? (
        <Text variant="small" color={t.error}>
          {error}
        </Text>
      ) : null}
    </View>
  );
});

interface SearchInputProps {
  value: string;
  onChangeText: (v: string) => void;
  placeholder?: string;
  autoFocus?: boolean;
  onSubmitEditing?: () => void;
}

export function SearchInput({
  value,
  onChangeText,
  placeholder = 'Search photos, files, people...',
  autoFocus,
  onSubmitEditing,
}: SearchInputProps) {
  const t = useTokens();
  const { width } = useWindowDimensions();
  const pref = useSettingsStore((s) => s.fontSize);
  return (
    <View style={[styles.search, { backgroundColor: t.surface, borderColor: t.border }]}>
      <Search size={18} color={t.textMuted} />
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={t.textMuted}
        allowFontScaling={false}
        autoFocus={autoFocus}
        returnKeyType="search"
        onSubmitEditing={onSubmitEditing}
        autoCapitalize="none"
        autoCorrect={false}
        style={[textStyle('body', width, pref), styles.searchText, { color: t.textPrimary }]}
      />
      {value ? (
        <Pressable onPress={() => onChangeText('')} hitSlop={10} accessibilityLabel="Clear search">
          <X size={18} color={t.textMuted} />
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  field: { gap: spacing.xs },
  input: {
    borderWidth: 1,
    borderRadius: borderRadius.lg,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderWidth: 1,
    borderRadius: borderRadius.lg,
    paddingHorizontal: spacing.md,
    height: 44,
  },
  searchText: { flex: 1, paddingVertical: 0 },
});
