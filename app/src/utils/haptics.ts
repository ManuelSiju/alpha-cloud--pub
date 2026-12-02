import { trigger, HapticFeedbackTypes } from 'react-native-haptic-feedback';
import { useSettingsStore } from '../store/settingsStore';

const OPTIONS = { enableVibrateFallback: false, ignoreAndroidSystemSettings: false };

function fire(type: HapticFeedbackTypes) {
  if (!useSettingsStore.getState().haptics) {
    return;
  }
  try {
    trigger(type, OPTIONS);
  } catch {
    // Haptics are a nicety; never let them break an action.
  }
}

export const haptic = {
  light: () => fire(HapticFeedbackTypes.impactLight),
  medium: () => fire(HapticFeedbackTypes.impactMedium),
  selection: () => fire(HapticFeedbackTypes.selection),
  success: () => fire(HapticFeedbackTypes.notificationSuccess),
  warning: () => fire(HapticFeedbackTypes.notificationWarning),
  error: () => fire(HapticFeedbackTypes.notificationError),
};
