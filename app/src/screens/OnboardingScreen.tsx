import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Fingerprint, Moon, Smartphone, Sun } from 'lucide-react-native';
import Text from '../ui/Text';
import Button from '../ui/Button';
import Card from '../ui/Card';
import { HeroEntrance } from '../ui/Layout';
import { SuccessCheck } from '../ui/Progress';
import Logo from '../components/Logo';
import { getStorageStats } from '../api/admin';
import { useAuthStore } from '../store/authStore';
import { useSettingsStore, type ThemePref } from '../store/settingsStore';
import {
  authenticateWithBiometrics,
  getBiometricType,
  isBiometricsAvailable,
} from '../utils/biometrics';
import { borderRadius, spacing, useTokens, withAlpha } from '../theme';
import type { MainStackParamList } from '../types/navigation';

type Props = NativeStackScreenProps<MainStackParamList, 'Onboarding'>;
type Step = 'welcome' | 'biometrics' | 'theme' | 'done';

/** One-time setup after the first unlock (spec 3.5). Never shown in the menu. */
export default function OnboardingScreen({ navigation }: Props) {
  const t = useTokens();
  const insets = useSafeAreaInsets();
  const user = useAuthStore((s) => s.user);
  const settings = useSettingsStore();
  const [step, setStep] = useState<Step>('welcome');
  const [bioType, setBioType] = useState<string | null>(null);
  const [bioAvailable, setBioAvailable] = useState(false);
  const [items, setItems] = useState<number | null>(null);

  useEffect(() => {
    isBiometricsAvailable().then(setBioAvailable);
    getBiometricType().then(setBioType);
    getStorageStats()
      .then((r) => setItems(r.stats.totalFiles))
      .catch(() => {});
  }, []);

  const finish = () => {
    settings.update({ onboardingDone: true });
    navigation.reset({ index: 0, routes: [{ name: 'MainTabs' }] });
  };

  const next = () => {
    if (step === 'welcome') {
      setStep(bioAvailable ? 'biometrics' : 'theme');
    } else if (step === 'biometrics') {
      setStep('theme');
    } else if (step === 'theme') {
      setStep('done');
    }
  };

  const enableBiometrics = async () => {
    // Proving it once here confirms the sensor works before relying on it.
    const ok = await authenticateWithBiometrics('Confirm to turn on biometric unlock');
    settings.update({ biometrics: ok });
    next();
  };

  const steps: Step[] = bioAvailable
    ? ['welcome', 'biometrics', 'theme', 'done']
    : ['welcome', 'theme', 'done'];

  return (
    <View
      style={[
        styles.container,
        {
          backgroundColor: t.bg,
          paddingTop: insets.top + spacing.xl,
          paddingBottom: insets.bottom + spacing.xl,
        },
      ]}
    >
      <View style={styles.dots}>
        {steps.map((s) => (
          <View
            key={s}
            style={[
              styles.dot,
              s === step ? styles.dotActive : null,
              { backgroundColor: s === step ? t.accent : t.border },
            ]}
          />
        ))}
      </View>

      <HeroEntrance key={step} style={styles.body}>
        {step === 'welcome' ? (
          <>
            <Logo size={88} color={t.accent} />
            <Text variant="display" center>
              Welcome{user?.name ? `, ${user.name.split(' ')[0]}` : ''}
            </Text>
            <Text variant="body" color={t.textSecondary} center>
              You're connected to the family server.{'\n'}Your Tailscale account is your login and
              your PIN unlocks the app on this phone.
            </Text>
          </>
        ) : null}

        {step === 'biometrics' ? (
          <>
            <View style={[styles.bigIcon, { backgroundColor: withAlpha(t.accent, 0.12) }]}>
              <Fingerprint size={48} color={t.accent} />
            </View>
            <Text variant="h1" center>
              Use {bioType || 'biometrics'} for faster unlock?
            </Text>
            <Text variant="body" color={t.textSecondary} center>
              Faster login while keeping your account secure. Your PIN always works too.
            </Text>
          </>
        ) : null}

        {step === 'theme' ? (
          <>
            <Text variant="h1" center>
              Choose your theme
            </Text>
            <View style={styles.themes}>
              {(
                [
                  { key: 'dark', label: 'Dark', hint: 'Recommended', icon: Moon },
                  { key: 'light', label: 'Light', hint: 'Bright rooms', icon: Sun },
                  { key: 'system', label: 'System', hint: 'Follow phone', icon: Smartphone },
                ] as { key: ThemePref; label: string; hint: string; icon: typeof Moon }[]
              ).map((o) => {
                const selected = settings.themePref === o.key;
                return (
                  <Pressable
                    key={o.key}
                    onPress={() => settings.update({ themePref: o.key })}
                    style={[
                      styles.theme,
                      {
                        borderColor: selected ? t.accent : t.border,
                        backgroundColor: selected ? withAlpha(t.accent, 0.1) : t.surface,
                      },
                    ]}
                    accessibilityRole="radio"
                    accessibilityState={{ selected }}
                  >
                    <o.icon size={26} color={selected ? t.accent : t.textSecondary} />
                    <Text variant="small" weight="600" color={selected ? t.accent : t.textPrimary}>
                      {o.label}
                    </Text>
                    <Text variant="tiny" color={t.textMuted}>
                      {o.hint}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            <Card style={styles.preview}>
              <Text variant="h3">Preview</Text>
              <Text variant="small" color={t.textSecondary}>
                This is how Alpha Cloud will look.
              </Text>
            </Card>
          </>
        ) : null}

        {step === 'done' ? (
          <>
            <SuccessCheck size={96} />
            <Text variant="display" center>
              All set!
            </Text>
            <Text variant="body" color={t.textSecondary} center>
              {items === null
                ? "You're ready to go."
                : `${items} item${items === 1 ? '' : 's'} on the family server ready to view.`}
            </Text>
          </>
        ) : null}
      </HeroEntrance>

      <View style={styles.footer}>
        {step === 'biometrics' ? (
          <>
            <Button
              title={`Enable ${bioType || 'biometrics'}`}
              icon={Fingerprint}
              onPress={enableBiometrics}
              fullWidth
              size="lg"
            />
            <Button
              title="Not now"
              variant="ghost"
              onPress={() => {
                settings.update({ biometrics: false });
                next();
              }}
              fullWidth
            />
          </>
        ) : step === 'done' ? (
          <Button title="Open App" onPress={finish} fullWidth size="lg" />
        ) : (
          <Button title="Next" onPress={next} fullWidth size="lg" />
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, paddingHorizontal: spacing.xl },
  dots: { flexDirection: 'row', justifyContent: 'center', gap: 6 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  dotActive: { width: 24 },
  body: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.lg },
  bigIcon: {
    width: 96,
    height: 96,
    borderRadius: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  themes: { flexDirection: 'row', gap: spacing.md, alignSelf: 'stretch' },
  theme: {
    flex: 1,
    alignItems: 'center',
    gap: 4,
    paddingVertical: spacing.lg,
    borderWidth: 1.5,
    borderRadius: borderRadius.lg,
  },
  preview: { alignSelf: 'stretch', gap: 4 },
  footer: { gap: spacing.sm },
});
