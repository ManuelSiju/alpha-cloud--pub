import React, { useState, useEffect, useCallback, useRef } from 'react';
import { View, Pressable, StyleSheet, useWindowDimensions } from 'react-native';
import Animated from 'react-native-reanimated';
import { Check, Delete, Fingerprint } from 'lucide-react-native';
import Logo from '../components/Logo';
import Text from '../ui/Text';
import { haptic } from '../utils/haptics';
import { useSettingsStore } from '../store/settingsStore';
import { useLogoPulse } from '../animations/logoAnimations';
import { useErrorShake } from '../animations/interactions';
import { loadSession } from '../api/session';
import { useAuthStore, getPinLockedUntil, setPinLockedUntil } from '../store/authStore';
import {
  authenticateWithBiometrics,
  isBiometricsAvailable,
  getBiometricType,
} from '../utils/biometrics';
import { spacing, borderRadius, useTokens, withAlpha } from '../theme';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RouteProp } from '@react-navigation/native';
import type { AuthStackParamList } from '../types/navigation';

type Props = {
  navigation: NativeStackNavigationProp<AuthStackParamList, 'PINLock'>;
  route: RouteProp<AuthStackParamList, 'PINLock'>;
};

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '⌫', '0', '✓'];
const PIN_LENGTH = 4;
const KEY_SIZE = 72;
const KEY_GAP = spacing.sm;

export default function PINLockScreen({ route }: Props) {
  const mode = route.params?.mode || 'verify';
  const t = useTokens();
  const biometricsOn = useSettingsStore((s) => s.biometrics);
  const verifyPIN = useAuthStore((state) => state.verifyPIN);
  const setupPIN = useAuthStore((state) => state.setupPIN);
  const unlockWithBiometrics = useAuthStore((state) => state.unlockWithBiometrics);
  const { animatedStyle: logoStyle, start: startPulse } = useLogoPulse();
  const { animatedStyle: shakeStyle, trigger: shake } = useErrorShake();

  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [step, setStep] = useState<'enter' | 'confirm'>('enter');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [biometricType, setBiometricType] = useState<string | null>(null);
  // Lockout comes from the server and is persisted so an app restart keeps it.
  const [lockedUntil, setLockedUntil] = useState(getPinLockedUntil);
  const [now, setNow] = useState(Date.now);
  const submitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const locked = lockedUntil > now;
  const lockSecondsLeft = Math.ceil((lockedUntil - now) / 1000);

  useEffect(() => {
    if (!locked) {
      return;
    }
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [locked]);

  useEffect(() => {
    if (!locked && lockedUntil) {
      setLockedUntil(0);
      setPinLockedUntil(0);
    }
  }, [locked, lockedUntil]);

  useEffect(() => {
    return () => {
      if (submitTimer.current) {
        clearTimeout(submitTimer.current);
      }
    };
  }, []);

  const tryBiometrics = useCallback(async () => {
    if (!(await isBiometricsAvailable())) {
      return;
    }
    // A fingerprint can only reuse a session that is still valid (2 hours
    // from the last use, 12 at most); after that, don't offer it, just ask for the PIN.
    if (!(await loadSession())) {
      setError('Enter your PIN to start a new session.');
      return;
    }
    if ((await authenticateWithBiometrics()) && !(await unlockWithBiometrics())) {
      setError('Enter your PIN to start a new session.');
    }
  }, [unlockWithBiometrics]);

  useEffect(() => {
    startPulse();
    if (mode === 'verify' && biometricsOn) {
      getBiometricType().then(setBiometricType);
      tryBiometrics();
    }
  }, [mode, biometricsOn, startPulse, tryBiometrics]);

  const resetSetup = useCallback((message: string) => {
    setError(message);
    setPin('');
    setStep('enter');
    setConfirmPin('');
  }, []);

  const submitPin = useCallback(
    async (value: string) => {
      if (mode === 'setup') {
        if (step === 'enter') {
          setConfirmPin(value);
          setPin('');
          setStep('confirm');
          return;
        }
        if (value !== confirmPin) {
          resetSetup('PINs do not match. Try again.');
          shake();
          return;
        }
        setBusy(true);
        const result = await setupPIN(value);
        setBusy(false);
        if (!result.ok) {
          resetSetup(result.error || 'Failed to set PIN. Try again.');
          shake();
        }
        return;
      }

      setBusy(true);
      const result = await verifyPIN(value);
      setBusy(false);
      if (result.ok) {
        return;
      }

      setPin('');
      shake();
      haptic.error();

      if (result.retryAfterSeconds) {
        const until = Date.now() + result.retryAfterSeconds * 1000;
        setPinLockedUntil(until);
        setLockedUntil(until);
        setNow(Date.now());
        setError('');
        return;
      }
      if (result.attemptsRemaining !== undefined) {
        const n = result.attemptsRemaining;
        setError(`Incorrect PIN. ${n} attempt${n === 1 ? '' : 's'} remaining.`);
        return;
      }
      setError(result.error);
    },
    [mode, step, confirmPin, setupPIN, verifyPIN, shake, resetSetup],
  );

  const handleKey = useCallback(
    (key: string) => {
      if (locked || busy) {
        return;
      }
      haptic.light();

      if (key === '⌫') {
        setPin((p) => p.slice(0, -1));
        setError('');
        return;
      }

      if (key === '✓') {
        if (pin.length === PIN_LENGTH) {
          submitPin(pin);
        }
        return;
      }

      if (pin.length >= PIN_LENGTH) {
        return;
      }
      const nextPin = pin + key;
      setPin(nextPin);
      if (nextPin.length === PIN_LENGTH) {
        // Short delay so the last dot renders before the PIN clears.
        submitTimer.current = setTimeout(() => submitPin(nextPin), 100);
      }
    },
    [locked, busy, pin, submitPin],
  );

  const { width, height } = useWindowDimensions();
  // Side-by-side layout when the screen is wider than tall and too short for a column.
  const landscape = width > height && height < 600;

  const shownError = locked ? `Too many attempts. Try again in ${lockSecondsLeft}s.` : error;

  const title =
    mode === 'setup'
      ? step === 'enter'
        ? 'Secure your account'
        : 'Confirm your PIN'
      : 'Welcome back';
  const subtitle =
    mode === 'setup'
      ? step === 'enter'
        ? "Create a 4-digit PIN. You'll use it each time you open the app."
        : 'Enter the same 4 digits again.'
      : 'Enter your PIN to unlock Alpha Cloud';

  return (
    <View
      style={[styles.container, landscape && styles.containerLandscape, { backgroundColor: t.bg }]}
    >
      <View style={[styles.infoPane, landscape && styles.infoPaneLandscape]}>
        <Animated.View style={logoStyle}>
          <Logo size={landscape ? 56 : 72} color={t.accent} />
        </Animated.View>

        <View style={styles.content}>
          <Text variant="h1" center>
            {title}
          </Text>
          <Text variant="small" color={t.textSecondary} center>
            {subtitle}
          </Text>

          <Animated.View style={[styles.dotsRow, shakeStyle]}>
            {Array.from({ length: PIN_LENGTH }).map((_, i) => (
              <View
                key={i}
                style={[
                  styles.pinDot,
                  i < pin.length
                    ? { backgroundColor: t.accent, borderColor: t.accent }
                    : { borderColor: t.border },
                ]}
              />
            ))}
          </Animated.View>

          {shownError ? (
            <Text variant="small" color={t.error} center accessibilityLiveRegion="polite">
              {shownError}
            </Text>
          ) : null}
        </View>
        {mode === 'verify' && biometricsOn && biometricType ? (
          <Pressable
            style={styles.biometricButton}
            onPress={tryBiometrics}
            accessibilityRole="button"
          >
            <Fingerprint size={20} color={t.accent} />
            <Text variant="body" weight="600" color={t.accent}>
              Use {biometricType}
            </Text>
          </Pressable>
        ) : null}
      </View>

      <View style={styles.keypad}>
        {KEYS.map((key) => {
          const special = key === '⌫' || key === '✓';
          return (
            <Pressable
              key={key}
              disabled={locked || busy}
              accessibilityLabel={key === '⌫' ? 'Delete' : key === '✓' ? 'Submit' : key}
              style={({ pressed }) => [
                styles.key,
                {
                  backgroundColor: pressed
                    ? withAlpha(t.accent, 0.15)
                    : special
                    ? 'transparent'
                    : t.surface,
                  borderColor: special ? 'transparent' : t.border,
                  opacity: locked || busy ? 0.3 : 1,
                },
              ]}
              onPress={() => handleKey(key)}
            >
              {key === '⌫' ? (
                <Delete size={26} color={t.textPrimary} />
              ) : key === '✓' ? (
                <Check size={28} color={pin.length === PIN_LENGTH ? t.accent : t.textMuted} />
              ) : (
                <Text variant="h1" weight="500">
                  {key}
                </Text>
              )}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingVertical: spacing.xl,
    paddingHorizontal: spacing.lg,
  },
  containerLandscape: { flexDirection: 'row', paddingVertical: spacing.md },
  infoPane: { alignItems: 'center', gap: spacing.xl },
  infoPaneLandscape: { flex: 1, justifyContent: 'center', gap: spacing.md },
  content: { alignItems: 'center', gap: spacing.md, maxWidth: 320 },
  dotsRow: { flexDirection: 'row', gap: spacing.lg, marginTop: spacing.md },
  pinDot: { width: 16, height: 16, borderRadius: 8, borderWidth: 2 },
  keypad: {
    // Exactly three keys wide, so it is always a 3x4 grid on phones and tablets.
    width: KEY_SIZE * 3 + KEY_GAP * 2,
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: KEY_GAP,
  },
  key: {
    width: KEY_SIZE,
    height: KEY_SIZE,
    borderRadius: borderRadius.full,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
  biometricButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    padding: spacing.md,
  },
});
