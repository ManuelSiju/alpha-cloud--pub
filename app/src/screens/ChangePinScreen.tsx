import React, { useState } from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import Text from '../ui/Text';
import Button from '../ui/Button';
import { Input } from '../ui/Input';
import { Screen, SubHeader } from '../ui/Layout';
import { toast } from '../ui/Toast';
import { useAuthStore } from '../store/authStore';
import { spacing, useTokens } from '../theme';
import type { MainStackParamList } from '../types/navigation';

type Props = NativeStackScreenProps<MainStackParamList, 'ChangePin'>;

const PIN = /^\d{4}$/;

export default function ChangePinScreen({ navigation }: Props) {
  const t = useTokens();
  const setupPIN = useAuthStore((state) => state.setupPIN);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const save = async () => {
    if (!PIN.test(current) || !PIN.test(next)) {
      setError('PINs must be exactly 4 digits.');
      return;
    }
    if (next !== confirm) {
      setError('The new PINs do not match.');
      return;
    }
    setBusy(true);
    setError('');
    const result = await setupPIN(next, current);
    setBusy(false);
    if (result.ok) {
      toast.success('PIN changed', 'Use your new PIN next time you unlock the app.');
      navigation.goBack();
      return;
    }
    setError(
      result.retryAfterSeconds
        ? `Too many attempts. Try again in ${result.retryAfterSeconds}s.`
        : result.error,
    );
  };

  const field = (label: string, value: string, onChange: (v: string) => void) => (
    <Input
      label={label}
      value={value}
      onChangeText={(v) => onChange(v.replace(/\D/g, '').slice(0, 4))}
      keyboardType="number-pad"
      secureTextEntry
      maxLength={4}
      placeholder="••••"
      style={styles.pin}
    />
  );

  return (
    <Screen>
      <SubHeader title="Change PIN" onBack={() => navigation.goBack()} />
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <Text variant="small" color={t.textSecondary}>
          Enter your current PIN first, then choose a new 4-digit PIN.
        </Text>
        {field('Current PIN', current, setCurrent)}
        {field('New PIN', next, setNext)}
        {field('Confirm new PIN', confirm, setConfirm)}
        {error ? (
          <Text variant="small" color={t.error}>
            {error}
          </Text>
        ) : null}
        <Button title="Save new PIN" onPress={save} loading={busy} fullWidth size="lg" />
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { padding: spacing.lg, gap: spacing.lg },
  pin: { letterSpacing: 8 },
});
