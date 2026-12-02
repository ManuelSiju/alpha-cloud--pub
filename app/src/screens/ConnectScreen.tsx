import React, { useState } from 'react';
import { KeyboardAvoidingView, ScrollView, StyleSheet, View } from 'react-native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { CircleCheck, Server } from 'lucide-react-native';
import Logo from '../components/Logo';
import Text from '../ui/Text';
import Button from '../ui/Button';
import Card from '../ui/Card';
import { Input } from '../ui/Input';
import { useAuthStore, getPinMode } from '../store/authStore';
import { getServerUrl, setServerUrl } from '../api/client';
import { spacing, useTokens } from '../theme';
import type { AuthStackParamList } from '../types/navigation';

type Props = {
  navigation: NativeStackNavigationProp<AuthStackParamList, 'Connect'>;
};

function displayAddress(apiUrl: string): string {
  return apiUrl.replace(/^https:\/\//, '').replace(/\/api\/v1$/, '');
}

/** First-launch step 1: Tailscale connection check (spec 3.5). */
export default function ConnectScreen({ navigation }: Props) {
  const t = useTokens();
  const initAuth = useAuthStore((state) => state.initAuth);
  const lastError = useAuthStore((state) => state.error);

  const saved = getServerUrl();
  const [address, setAddress] = useState(saved ? displayAddress(saved) : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(saved ? lastError || '' : '');

  const connect = async () => {
    if (!address.trim()) {
      setError('Enter your server address first.');
      return;
    }
    setBusy(true);
    setError('');
    setServerUrl(address);
    const result = await initAuth();
    setBusy(false);
    if (result.ok) {
      navigation.replace('PINLock', { mode: getPinMode() });
    } else {
      setError(result.error);
    }
  };

  const steps = [
    'Open the Tailscale app on this phone and make sure it says Connected.',
    "Type your server's address. It looks like alpha-server.your-tailnet.ts.net",
  ];

  return (
    <KeyboardAvoidingView style={[styles.flex, { backgroundColor: t.bg }]} behavior="height">
      <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
        <Logo size={72} color={t.accent} />
        <Text variant="h1" center>
          Connect to your family server
        </Text>
        <Card style={styles.steps}>
          {steps.map((s, i) => (
            <View key={s} style={styles.step}>
              <CircleCheck size={18} color={t.accent} />
              <Text variant="small" color={t.textSecondary} style={styles.flex}>
                {i + 1}. {s}
              </Text>
            </View>
          ))}
        </Card>

        <View style={styles.field}>
          <Input
            label="Server address"
            value={address}
            onChangeText={setAddress}
            onSubmitEditing={connect}
            placeholder="alpha-server.your-tailnet.ts.net"
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            editable={!busy}
            error={error || undefined}
          />
        </View>

        <Button
          title={busy ? 'Connecting to family server…' : 'Connect'}
          icon={Server}
          onPress={connect}
          loading={busy}
          fullWidth
          size="lg"
        />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  container: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: spacing.xl,
    gap: spacing.lg,
  },
  steps: { alignSelf: 'stretch', gap: spacing.md },
  step: { flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start' },
  field: { alignSelf: 'stretch' },
});
