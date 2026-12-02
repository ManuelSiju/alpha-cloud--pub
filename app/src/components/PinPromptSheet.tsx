import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import ActionSheet from '../ui/ActionSheet';
import Button from '../ui/Button';
import { Input } from '../ui/Input';
import { ApiError } from '../api/client';
import { spacing } from '../theme';
import { DURATION } from '../utils/motion';

interface PinPromptSheetProps {
  visible: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  confirmLabel?: string;
  /** Gets the PIN; a thrown error is shown under the field and the sheet stays open. */
  onSubmit: (pin: string) => Promise<void>;
}

/** Asks for the app PIN again before a sensitive action. */
export default function PinPromptSheet({
  visible,
  onClose,
  title,
  subtitle,
  confirmLabel = 'Confirm',
  onSubmit,
}: PinPromptSheetProps) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef<TextInput>(null);

  useEffect(() => {
    if (visible) {
      setPin('');
      setError('');
      const id = setTimeout(() => input.current?.focus(), DURATION.slow + 30);
      return () => clearTimeout(id);
    }
  }, [visible]);

  const submit = async () => {
    if (pin.length !== 4 || busy) {
      return;
    }
    setBusy(true);
    try {
      await onSubmit(pin);
      onClose();
    } catch (err) {
      setPin('');
      const retry = err instanceof ApiError ? Number(err.details?.retryAfterSeconds) : 0;
      setError(
        retry
          ? `Too many attempts. Try again in ${retry}s.`
          : err instanceof ApiError
          ? err.message
          : 'Something went wrong',
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <ActionSheet visible={visible} onClose={onClose} title={title} subtitle={subtitle}>
      <View style={styles.body}>
        <Input
          ref={input}
          value={pin}
          onChangeText={(v) => setPin(v.replace(/\D/g, '').slice(0, 4))}
          keyboardType="number-pad"
          secureTextEntry
          maxLength={4}
          placeholder="••••"
          error={error || undefined}
          onSubmitEditing={submit}
        />
        <Button
          title={confirmLabel}
          onPress={submit}
          disabled={pin.length !== 4}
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
