import * as Keychain from 'react-native-keychain';
import {
  applyRenewal,
  authedSource,
  authHeaders,
  clearSession,
  hasValidSession,
  isSessionError,
  loadSession,
  onSessionLost,
  saveSession,
  sessionLost,
} from '../src/api/session';

const inHours = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();

beforeEach(async () => {
  await clearSession();
});

describe('app session', () => {
  it('is kept in the Keystore and attached to requests and media', async () => {
    await saveSession('abc.def', inHours(12));
    expect(hasValidSession()).toBe(true);
    expect(authHeaders()).toEqual({ Authorization: 'Bearer abc.def' });
    expect(authedSource('https://srv/x.jpg', { priority: 'normal' })).toEqual({
      uri: 'https://srv/x.jpg',
      headers: { Authorization: 'Bearer abc.def' },
      priority: 'normal',
    });
    expect(Keychain.setGenericPassword).toHaveBeenCalledWith(
      'session',
      expect.any(String),
      expect.objectContaining({ service: 'alpha-cloud-session' }),
    );
  });

  it('a session about to end counts as ended (nothing is sent)', async () => {
    await saveSession('abc.def', new Date(Date.now() + 30_000).toISOString());
    expect(hasValidSession()).toBe(false);
    expect(authHeaders()).toEqual({});
  });

  it('fingerprint unlock can load a stored session only while it is valid', async () => {
    await saveSession('abc.def', inHours(1));
    (Keychain as any).__store.set('alpha-cloud-session', {
      username: 'session',
      password: JSON.stringify({ t: 'abc.def', x: Date.now() + 3600_000 }),
    });
    expect(await loadSession()).toBe(true);
    (Keychain as any).__store.set('alpha-cloud-session', {
      username: 'session',
      password: JSON.stringify({ t: 'old', x: Date.now() - 1 }),
    });
    await clearSession();
    (Keychain as any).__store.set('alpha-cloud-session', {
      username: 'session',
      password: JSON.stringify({ t: 'old', x: Date.now() - 1 }),
    });
    expect(await loadSession()).toBe(false);
  });

  it('a session error from the server locks the app and forgets the token', async () => {
    const lock = jest.fn();
    onSessionLost(lock);
    await saveSession('abc.def', inHours(12));
    expect(isSessionError(401, 'SESSION_REVOKED')).toBe(true);
    expect(isSessionError(401, 'UNAUTHORIZED')).toBe(false);
    expect(isSessionError(403, 'SESSION_EXPIRED')).toBe(false);
    sessionLost();
    expect(lock).toHaveBeenCalled();
    expect(hasValidSession()).toBe(false);
  });

  it('stores a renewed token the server sends with a response', async () => {
    await saveSession('old.tok', inHours(1));
    applyRenewal({ 'x-session-token': 'new.tok', 'x-session-expires': inHours(2) });
    expect(authHeaders()).toEqual({ Authorization: 'Bearer new.tok' });
    // No headers, or an older expiry: nothing changes.
    applyRenewal({});
    applyRenewal({ 'x-session-token': 'stale.tok', 'x-session-expires': inHours(0.5) });
    expect(authHeaders()).toEqual({ Authorization: 'Bearer new.tok' });
  });
});
