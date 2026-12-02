import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import ActionSheet from '../ui/ActionSheet';
import Button from '../ui/Button';
import { Input } from '../ui/Input';
import { ApiError } from '../api/client';
import { spacing } from '../theme';
import { DURATION } from '../utils/motion';

export const FOLDER_NAME_MAX = 60;

interface FolderNameSheetProps {
  visible: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  initialName?: string;
  submitLabel: string;
  /** Saves the name; a thrown error is shown under the field and the sheet stays open. */
  onSubmit: (name: string) => Promise<void>;
}

/** Name a new folder, or rename one. */
export default function FolderNameSheet({
  visible,
  onClose,
  title,
  subtitle,
  initialName = '',
  submitLabel,
  onSubmit,
}: FolderNameSheetProps) {
  const [name, setName] = useState(initialName);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const input = useRef<TextInput>(null);

  useEffect(() => {
    if (visible) {
      setName(initialName);
      setError('');
      // Keyboard after the sheet has slid in: both moving at once stutters.
      const id = setTimeout(() => input.current?.focus(), DURATION.slow + 30);
      return () => clearTimeout(id);
    }
  }, [visible, initialName]);

  const clean = name.replace(/\s+/g, ' ').trim();
  const invalid = /[/\\]/.test(clean) ? 'Folder names cannot contain / or \\' : '';
  const unchanged = !!initialName && clean === initialName;

  const submit = async () => {
    if (!clean || invalid || busy) {
      return;
    }
    if (unchanged) {
      onClose();
      return;
    }
    setBusy(true);
    try {
      await onSubmit(clean);
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save the folder');
    } finally {
      setBusy(false);
    }
  };

  return (
    <ActionSheet visible={visible} onClose={onClose} title={title} subtitle={subtitle}>
      <View style={styles.body}>
        <Input
          ref={input}
          value={name}
          onChangeText={(v) => {
            setName(v);
            setError('');
          }}
          placeholder="e.g. Goa trip 2026"
          maxLength={FOLDER_NAME_MAX}
          autoCapitalize="sentences"
          returnKeyType="done"
          onSubmitEditing={submit}
          error={invalid || error || undefined}
        />
        <Button
          title={submitLabel}
          onPress={submit}
          disabled={!clean || !!invalid}
          loading={busy}
          fullWidth
        />
      </View>
    </ActionSheet>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: spacing.xl, paddingVertical: spacing.md, gap: spacing.md },
});
