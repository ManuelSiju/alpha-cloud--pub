import React, { useEffect, useState } from 'react';
import { Alert, StyleSheet, Switch, View } from 'react-native';
import FastImage from 'react-native-fast-image';
import {
  Accessibility,
  Fingerprint,
  LogOut,
  Moon,
  Palette,
  Timer,
  Type,
  Vibrate,
} from 'lucide-react-native';
import ActionSheet from '../ui/ActionSheet';
import Button from '../ui/Button';
import Text from '../ui/Text';
import { Input } from '../ui/Input';
import { ListRow } from '../ui/Layout';
import { toast } from '../ui/Toast';
import { useAuthStore } from '../store/authStore';
import { useDownloadsStore } from '../store/downloadsStore';
import { useNotificationsStore } from '../store/notificationsStore';
import { useUploadStore } from '../store/uploadStore';
import { LOCK_TIMEOUTS, useSettingsStore, type ThemePref } from '../store/settingsStore';
import { getBiometricType, isBiometricsAvailable } from '../utils/biometrics';
import { spacing, useTokens } from '../theme';
import type { FontSizePref } from '../theme';

const THEME_LABEL: Record<ThemePref, string> = {
  dark: 'Dark',
  light: 'Light',
  system: 'System auto',
};
const FONT_LABEL: Record<FontSizePref, string> = {
  small: 'Small (85%)',
  normal: 'Normal',
  large: 'Large (115%)',
};

function Toggle({
  value,
  onValueChange,
  disabled,
}: {
  value: boolean;
  onValueChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  const t = useTokens();
  return (
    <Switch
      value={value}
      onValueChange={onValueChange}
      disabled={disabled}
      trackColor={{ false: t.border, true: t.accent }}
      thumbColor="#FFFFFF"
    />
  );
}

type Picker = 'theme' | 'font' | 'timeout' | null;

/** Theme, font size, reduced motion, haptics rows (+ their pickers). */
export function AppearanceRows() {
  const s = useSettingsStore();
  const [picker, setPicker] = useState<Picker>(null);
  return (
    <>
      <ListRow
        icon={s.themePref === 'dark' ? Moon : Palette}
        label="Theme"
        value={THEME_LABEL[s.themePref]}
        onPress={() => setPicker('theme')}
      />
      <ListRow
        icon={Type}
        label="Font size"
        value={FONT_LABEL[s.fontSize]}
        onPress={() => setPicker('font')}
      />
      <ListRow
        icon={Accessibility}
        label="Reduced motion"
        detail="Turns off animations"
        right={
          <Toggle value={s.reduceMotion} onValueChange={(v) => s.update({ reduceMotion: v })} />
        }
      />
      <ListRow
        icon={Vibrate}
        label="Haptic feedback"
        detail="Light vibration on taps and selections"
        right={<Toggle value={s.haptics} onValueChange={(v) => s.update({ haptics: v })} />}
      />
      <ActionSheet
        visible={picker === 'theme'}
        onClose={() => setPicker(null)}
        title="Theme"
        actions={(Object.keys(THEME_LABEL) as ThemePref[]).map((k) => ({
          label: THEME_LABEL[k],
          selected: s.themePref === k,
          onPress: () => s.update({ themePref: k }),
        }))}
      />
      <ActionSheet
        visible={picker === 'font'}
        onClose={() => setPicker(null)}
        title="Font size"
        subtitle="Sizes are tuned for phones and tablets; this adjusts them by up to 15%."
        actions={(Object.keys(FONT_LABEL) as FontSizePref[]).map((k) => ({
          label: FONT_LABEL[k],
          selected: s.fontSize === k,
          onPress: () => s.update({ fontSize: k }),
        }))}
      />
    </>
  );
}

/** Asks for the PIN before a sensitive change (turning on biometrics). */
function PinConfirmSheet({
  visible,
  onClose,
  onConfirmed,
}: {
  visible: boolean;
  onClose: () => void;
  onConfirmed: () => void;
}) {
  const verifyPIN = useAuthStore((st) => st.verifyPIN);
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (visible) {
      setPin('');
      setError('');
    }
  }, [visible]);

  const submit = async () => {
    setBusy(true);
    const result = await verifyPIN(pin);
    setBusy(false);
    if (result.ok) {
      onClose();
      onConfirmed();
    } else {
      setPin('');
      setError(
        result.retryAfterSeconds
          ? `Too many attempts. Try again in ${result.retryAfterSeconds}s.`
          : result.error,
      );
    }
  };

  return (
    <ActionSheet
      visible={visible}
      onClose={onClose}
      title="Enter your PIN"
      subtitle="Confirm it's you to turn on biometric unlock."
    >
      <View style={styles.pinBody}>
        <Input
          value={pin}
          onChangeText={(v) => setPin(v.replace(/\D/g, '').slice(0, 4))}
          keyboardType="number-pad"
          secureTextEntry
          maxLength={4}
          autoFocus
          placeholder="••••"
          error={error || undefined}
          onSubmitEditing={() => pin.length === 4 && submit()}
        />
        <Button
          title="Confirm"
          onPress={submit}
          disabled={pin.length !== 4}
          loading={busy}
          fullWidth
        />
      </View>
    </ActionSheet>
  );
}

/** Biometric toggle + session timeout rows. */
export function SecurityRows() {
  const s = useSettingsStore();
  const [picker, setPicker] = useState<Picker>(null);
  const [available, setAvailable] = useState<boolean | null>(null);
  const [type, setType] = useState('Biometrics');
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    isBiometricsAvailable().then(setAvailable);
    getBiometricType().then((x) => x && setType(x));
  }, []);

  const timeoutLabel = LOCK_TIMEOUTS.find((x) => x.ms === s.lockTimeoutMs)?.label ?? '30 seconds';

  return (
    <>
      <ListRow
        icon={Fingerprint}
        label={`${type} unlock`}
        detail={
          available === false
            ? 'Add a fingerprint or face in the phone’s settings to use this'
            : 'Instead of typing your app PIN. Your phone’s own PIN is never asked'
        }
        right={
          <Toggle
            value={s.biometrics && available !== false}
            disabled={available === false}
            onValueChange={(v) => (v ? setConfirming(true) : s.update({ biometrics: false }))}
          />
        }
      />
      <ListRow
        icon={Timer}
        label="Lock after leaving the app"
        value={timeoutLabel}
        detail="Camera, gallery and file pickers never lock the app"
        onPress={() => setPicker('timeout')}
      />
      <ActionSheet
        visible={picker === 'timeout'}
        onClose={() => setPicker(null)}
        title="Session timeout"
        subtitle="How long Alpha Cloud can stay in the background before it asks for your PIN."
        actions={LOCK_TIMEOUTS.map((x) => ({
          label: x.label,
          selected: s.lockTimeoutMs === x.ms,
          onPress: () => s.update({ lockTimeoutMs: x.ms }),
        }))}
      />
      <PinConfirmSheet
        visible={confirming}
        onClose={() => setConfirming(false)}
        onConfirmed={() => {
          s.update({ biometrics: true });
          toast.success(`${type} unlock on`);
        }}
      />
    </>
  );
}

export function confirmSignOut() {
  Alert.alert(
    'Sign out?',
    "You'll need to connect and enter your PIN again. Your files stay on the server.",
    [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign out',
        style: 'destructive',
        onPress: () => {
          useUploadStore.getState().reset();
          useNotificationsStore.getState().clear();
          useDownloadsStore.getState().clear();
          FastImage.clearMemoryCache().catch(() => {});
          FastImage.clearDiskCache().catch(() => {});
          useAuthStore.getState().logout();
        },
      },
    ],
  );
}

export function SignOutRow() {
  return (
    <ListRow icon={LogOut} label="Sign out" destructive chevron={false} onPress={confirmSignOut} />
  );
}

export function SettingNote({ children }: { children: string }) {
  const t = useTokens();
  return (
    <Text variant="tiny" color={t.textMuted} style={styles.note}>
      {children}
    </Text>
  );
}

const styles = StyleSheet.create({
  pinBody: { paddingHorizontal: spacing.xl, paddingVertical: spacing.md, gap: spacing.md },
  note: { paddingHorizontal: spacing.xl, paddingTop: spacing.sm },
});
