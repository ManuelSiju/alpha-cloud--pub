import { create } from 'zustand';
import { MMKV } from 'react-native-mmkv';
import { checkAuth, setupPIN, verifyPIN } from '../api/auth';
import { apiStorage, ApiError } from '../api/client';
import { clearSession, loadSession, onSessionLost, saveSession } from '../api/session';
import { updateMyName } from '../api/users';
import type { User } from '../types/models';
import { checkStorageAlert } from './notificationsStore';

const storage = new MMKV({ id: 'auth-store' });

// Plain-language hints for the two usual setup mistakes.
export function connectionErrorMessage(err: unknown): string {
  if (err instanceof ApiError && err.status === 401) {
    return (
      'The server answered, but Tailscale did not say who you are. ' +
      'Use the https://…ts.net address (from tailscale serve), not the 100.x IP.'
    );
  }
  if (err instanceof ApiError && err.status) {
    return `Server error (${err.status}): ${err.message}`;
  }
  if (err instanceof ApiError && err.message === 'No server address set') {
    return 'Enter your server address first.';
  }
  return (
    'Cannot reach the server. Check that Tailscale is connected on this phone ' +
    'and that the address is correct.'
  );
}

export type PinResult =
  | { ok: true }
  | { ok: false; error: string; retryAfterSeconds?: number; attemptsRemaining?: number };

function toPinFailure(err: unknown): PinResult {
  if (err instanceof ApiError) {
    const retry = Number(err.details?.retryAfterSeconds) || undefined;
    const remaining = err.details?.attemptsRemaining;
    return {
      ok: false,
      error: err.message,
      retryAfterSeconds: retry,
      attemptsRemaining: typeof remaining === 'number' ? remaining : undefined,
    };
  }
  return { ok: false, error: err instanceof Error ? err.message : 'Something went wrong' };
}

interface AuthState {
  user: User | null;
  isPINVerified: boolean;
  isLoading: boolean;
  error: string | null;

  initAuth: () => Promise<{ ok: true } | { ok: false; error: string }>;
  /** Re-reads the user (storage, role) without touching the lock state. */
  refreshUser: () => Promise<void>;
  updateName: (name: string) => Promise<{ ok: boolean; error?: string }>;
  setupPIN: (pin: string, currentPin?: string) => Promise<PinResult>;
  verifyPIN: (pin: string) => Promise<PinResult>;
  /** True if a fingerprint unlock could use a still-valid session; false means "enter the PIN". */
  unlockWithBiometrics: () => Promise<boolean>;
  lockApp: () => void;
  logout: () => void;
  clearError: () => void;
}

export const useAuthStore = create<AuthState>((set) => ({
  user: null,
  isPINVerified: false,
  isLoading: false,
  error: null,

  initAuth: async () => {
    set({ isLoading: true, error: null });
    try {
      const { user } = await checkAuth();
      set({ user, isLoading: false });
      noteStorage(user);
      return { ok: true } as const;
    } catch (err) {
      const message = connectionErrorMessage(err);
      set({ user: null, isLoading: false, error: message });
      return { ok: false, error: message } as const;
    }
  },

  refreshUser: async () => {
    try {
      const { user } = await checkAuth();
      set({ user, error: null });
      noteStorage(user);
    } catch (err) {
      // Keep the last known user; only the connection status changes.
      set({ error: connectionErrorMessage(err) });
    }
  },

  updateName: async (name: string) => {
    try {
      const { user } = await updateMyName(name);
      set((state) => ({ user: state.user ? { ...state.user, name: user.name } : state.user }));
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Could not save' };
    }
  },

  setupPIN: async (pin: string, currentPin?: string): Promise<PinResult> => {
    try {
      const res = await setupPIN(pin, currentPin);
      if (res.token && res.expiresAt) {
        await saveSession(res.token, res.expiresAt);
      }
      storage.set('has_pin', 'true');
      set((state) => ({
        isPINVerified: true,
        user: state.user ? { ...state.user, hasPIN: true } : state.user,
      }));
      return { ok: true };
    } catch (err) {
      return toPinFailure(err);
    }
  },

  verifyPIN: async (pin: string): Promise<PinResult> => {
    try {
      const { verified, token, expiresAt } = await verifyPIN(pin);
      if (!verified) {
        return { ok: false, error: 'Incorrect PIN' };
      }
      if (token && expiresAt) {
        await saveSession(token, expiresAt);
      }
      set({ isPINVerified: true });
      return { ok: true };
    } catch (err) {
      return toPinFailure(err);
    }
  },

  // A fingerprint unlocks the app with the session stored in the Keystore.
  // Once that session has ended (2 hours unused, or 12 since the PIN), only the PIN can start a new one.
  unlockWithBiometrics: async () => {
    if (!hasStoredPIN() || !(await loadSession())) {
      return false;
    }
    set({ isPINVerified: true });
    return true;
  },

  lockApp: () => set({ isPINVerified: false }),

  logout: () => {
    // Keep the server address so signing back in only needs Connect + PIN.
    const serverUrl = apiStorage.getString('server_url');
    apiStorage.clearAll();
    if (serverUrl) {
      apiStorage.set('server_url', serverUrl);
    }
    storage.clearAll();
    clearSession();
    set({ user: null, isPINVerified: false, error: null });
  },

  clearError: () => set({ error: null }),
}));

function noteStorage(user: User) {
  const s = user.serverStorage;
  if (!s || !(s.totalBytes > 0)) {
    return;
  }
  // The fuller of the two drives decides: either one filling up stops uploads.
  const ratios = s.drives.length
    ? s.drives.map((d) => (d.totalBytes ? (d.totalBytes - d.freeBytes) / d.totalBytes : 0))
    : [(s.totalBytes - s.freeBytes) / s.totalBytes];
  checkStorageAlert(Math.max(...ratios));
}

export function hasStoredPIN(): boolean {
  return storage.getString('has_pin') === 'true';
}

// The server is the source of truth for whether a PIN exists, so a reinstall
// or cleared app data still asks for the existing PIN instead of a new one.
export function getPinMode(): 'setup' | 'verify' {
  const user = useAuthStore.getState().user;
  const hasPIN = user ? user.hasPIN : hasStoredPIN();
  if (user) {
    storage.set('has_pin', hasPIN ? 'true' : 'false');
  }
  return hasPIN ? 'verify' : 'setup';
}

// Opening the camera, gallery, file picker or a permission dialog sends the
// app to the background. Those are part of using the app, so they must not
// lock it. Wrap such calls in withoutAutoLock().
let autoLockPauses = 0;

export function isAutoLockPaused(): boolean {
  return autoLockPauses > 0;
}

export async function withoutAutoLock<T>(fn: () => Promise<T>): Promise<T> {
  autoLockPauses++;
  try {
    return await fn();
  } finally {
    autoLockPauses--;
  }
}

const LOCKED_UNTIL_KEY = 'pin_locked_until';

export function getPinLockedUntil(): number {
  return Number(storage.getString(LOCKED_UNTIL_KEY)) || 0;
}

export function setPinLockedUntil(timestamp: number): void {
  storage.set(LOCKED_UNTIL_KEY, String(timestamp));
}

// The server said the session ended (expired, or "Sign out all devices"):
// lock the app so the PIN screen gets a new one.
onSessionLost(() => useAuthStore.setState({ isPINVerified: false }));
