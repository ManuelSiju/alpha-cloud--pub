import { PermissionsAndroid, Platform } from 'react-native';
import BackgroundService from 'react-native-background-actions';
import { withoutAutoLock } from '../store/authStore';
import { darkTokens } from '../theme/colors';

// Runs long work (the upload queue) inside an Android foreground service. The
// service shows an ongoing system notification ("Uploading 2 of 5 · 45%")
// with the Alpha Cloud icon, and Android keeps the app alive while it runs,
// even if the user switches apps or swipes Alpha Cloud away.

const OPTIONS = {
  taskName: 'AlphaCloudUploads',
  taskTitle: 'Alpha Cloud',
  taskDesc: 'Preparing upload…',
  taskIcon: { name: 'ic_stat_alpha', type: 'drawable' },
  color: darkTokens.accent,
  // Service type "dataSync" is declared in AndroidManifest.xml (required on Android 14).
  progressBar: { max: 100, value: 0, indeterminate: true },
};

const START_WATCHDOG_MS = 3000;

let askedForNotifications = false;

/** Android 13+ asks once; uploads still work if the user says no (no visible notification). */
async function ensureNotificationPermission() {
  if (askedForNotifications || Platform.OS !== 'android' || Number(Platform.Version) < 33) {
    return;
  }
  askedForNotifications = true;
  try {
    await withoutAutoLock(() =>
      PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS),
    );
  } catch {
    // Not fatal.
  }
}

/**
 * Runs `work` inside the foreground service and resolves when it finishes.
 * Must be called while the app is on screen (Android 12+ rule); if the
 * service can't start, the work simply runs without it.
 */
export async function runInForeground(work: () => Promise<void>): Promise<void> {
  if (Platform.OS !== 'android') {
    return work();
  }
  await ensureNotificationPermission();
  return new Promise<void>((resolve, reject) => {
    let started = false;
    // Runs the work exactly once, whether Android starts the service or not.
    // Never rejects itself, so the library always stops the service after.
    const task = async () => {
      if (started) {
        return;
      }
      started = true;
      try {
        await work();
        resolve();
      } catch (err) {
        reject(err);
      }
    };
    const runWithoutService = () => {
      if (!started) {
        task();
      }
    };
    BackgroundService.start(task, OPTIONS)
      // Android can refuse silently (service started from the background):
      // then the task never arrives, so run it here instead.
      .then(() => setTimeout(runWithoutService, START_WATCHDOG_MS))
      .catch(runWithoutService);
  });
}

let lastUpdate = 0;

/** Updates the notification text and bar, at most twice a second. */
export function updateForegroundProgress(text: string, fraction: number | null, force = false) {
  if (Platform.OS !== 'android' || !BackgroundService.isRunning()) {
    return;
  }
  const now = Date.now();
  if (!force && now - lastUpdate < 500) {
    return;
  }
  lastUpdate = now;
  BackgroundService.updateNotification({
    taskDesc: text,
    progressBar:
      fraction === null
        ? { max: 100, value: 0, indeterminate: true }
        : {
            max: 100,
            value: Math.round(Math.min(Math.max(fraction, 0), 1) * 100),
            indeterminate: false,
          },
  }).catch(() => {});
}
