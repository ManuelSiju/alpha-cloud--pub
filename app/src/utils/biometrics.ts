import ReactNativeBiometrics, { BiometryTypes } from 'react-native-biometrics';
import { withoutAutoLock } from '../store/authStore';

// Fingerprint / face only: a shortcut for the app PIN. The phone's own
// screen-lock PIN is never offered (allowDeviceCredentials: false); the
// prompt's button goes back to the app's PIN keypad instead, so there is only
// ever one PIN to remember.
const rnBiometrics = new ReactNativeBiometrics({ allowDeviceCredentials: false });

export async function isBiometricsAvailable(): Promise<boolean> {
  try {
    const { available } = await rnBiometrics.isSensorAvailable();
    return available;
  } catch {
    return false;
  }
}

export async function getBiometricType(): Promise<string | null> {
  try {
    const { biometryType } = await rnBiometrics.isSensorAvailable();
    if (!biometryType) {
      return null;
    }
    if (biometryType === BiometryTypes.FaceID) {
      return 'Face ID';
    }
    if (biometryType === BiometryTypes.TouchID) {
      return 'Touch ID';
    }
    return 'Biometrics';
  } catch {
    return null;
  }
}

export async function authenticateWithBiometrics(
  prompt = 'Authenticate to access Alpha Cloud',
): Promise<boolean> {
  try {
    // Some phones show the prompt as a separate screen; that must not count
    // as leaving the app.
    const { success } = await withoutAutoLock(() =>
      rnBiometrics.simplePrompt({ promptMessage: prompt, cancelButtonText: 'Use app PIN' }),
    );
    return success;
  } catch {
    return false;
  }
}
