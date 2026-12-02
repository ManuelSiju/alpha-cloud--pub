import * as Keychain from 'react-native-keychain';

// The app session (2 hours) the server issues when the PIN is entered. While
// the app is in use the server sends a renewed token in X-Session-Token
// (see applyRenewal), up to 12 hours after the PIN; then the PIN is needed.
// Kept in the Android Keystore (react-native-keychain), never in plain
// storage, and sent as "Authorization: Bearer ..." with every request and
// every image or video the app loads from the server.

const SERVICE = 'alpha-cloud-session';
// Treat a token this close to its end as ended, so it never runs out mid-request.
const MARGIN_MS = 60_000;

let token: string | null = null;
let expiresAt = 0;

export function sessionToken(): string | null {
  return token && expiresAt - MARGIN_MS > Date.now() ? token : null;
}

export function hasValidSession(): boolean {
  return sessionToken() !== null;
}

export async function saveSession(newToken: string, expiresAtIso: string): Promise<void> {
  token = newToken;
  expiresAt = Date.parse(expiresAtIso) || 0;
  try {
    await Keychain.setGenericPassword('session', JSON.stringify({ t: newToken, x: expiresAt }), {
      service: SERVICE,
      accessible: Keychain.ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    });
  } catch {
    // Still usable for this run of the app; the next start asks for the PIN.
  }
}

/** Stores a renewed session the server sent with a response, if any. */
export function applyRenewal(headers: Record<string, unknown> | undefined): void {
  const t = headers?.['x-session-token'];
  const x = headers?.['x-session-expires'];
  if (typeof t === 'string' && typeof x === 'string' && t !== token && Date.parse(x) > expiresAt) {
    saveSession(t, x);
  }
}

/** Loads a still-valid session from the Keystore (e.g. for fingerprint unlock). */
export async function loadSession(): Promise<boolean> {
  if (hasValidSession()) {
    return true;
  }
  try {
    const saved = await Keychain.getGenericPassword({ service: SERVICE });
    if (saved) {
      const { t, x } = JSON.parse(saved.password) as { t: string; x: number };
      token = t;
      expiresAt = x;
    }
  } catch {
    // Nothing usable stored.
  }
  return hasValidSession();
}

export async function clearSession(): Promise<void> {
  token = null;
  expiresAt = 0;
  try {
    await Keychain.resetGenericPassword({ service: SERVICE });
  } catch {
    // Already gone.
  }
}

export function authHeaders(): Record<string, string> {
  const t = sessionToken();
  return t ? { Authorization: `Bearer ${t}` } : {};
}

/** FastImage / Video source for a server URL, with the session attached. */
export function authedSource<T extends object>(uri: string, extra?: T) {
  return { uri, headers: authHeaders(), ...(extra ?? ({} as T)) };
}

const SESSION_CODES = new Set([
  'SESSION_REQUIRED',
  'SESSION_INVALID',
  'SESSION_EXPIRED',
  'SESSION_REVOKED',
]);

export function isSessionError(status?: number, code?: string): boolean {
  return status === 401 && !!code && SESSION_CODES.has(code);
}

// The auth store registers what to do when the server says the session ended
// (lock the app so the PIN screen appears).
let onLost: (() => void) | null = null;
export function onSessionLost(cb: () => void) {
  onLost = cb;
}
export function sessionLost() {
  token = null;
  expiresAt = 0;
  clearSession();
  onLost?.();
}
