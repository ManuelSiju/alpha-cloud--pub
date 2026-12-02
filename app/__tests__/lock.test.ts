jest.mock('react-native-mmkv', () => {
  class MMKV {
    private m = new Map<string, string>();
    getString(k: string) {
      return this.m.get(k);
    }
    set(k: string, v: string) {
      this.m.set(k, String(v));
    }
    clearAll() {
      this.m.clear();
    }
  }
  return { MMKV };
});
jest.mock('react-native-device-info', () => ({ getDeviceName: async () => 'test' }));

import { shouldLock } from '../src/utils/lock';
import { isAutoLockPaused, withoutAutoLock } from '../src/store/authStore';

describe('auto-lock', () => {
  it('locks only after the timeout has passed', () => {
    expect(shouldLock(null, 100_000, 30_000)).toBe(false);
    expect(shouldLock(0, 29_999, 30_000)).toBe(false);
    expect(shouldLock(0, 30_000, 30_000)).toBe(true);
  });

  it('"Immediately" (0ms) locks on any return from the background', () => {
    expect(shouldLock(1000, 1000, 0)).toBe(true);
  });

  it('pauses while a picker is open and resumes after, even if it throws', async () => {
    expect(isAutoLockPaused()).toBe(false);
    let seen = false;
    await withoutAutoLock(async () => {
      seen = isAutoLockPaused();
    });
    expect(seen).toBe(true);
    expect(isAutoLockPaused()).toBe(false);

    await expect(
      withoutAutoLock(async () => {
        throw new Error('camera failed');
      }),
    ).rejects.toThrow('camera failed');
    expect(isAutoLockPaused()).toBe(false);
  });

  it('stays paused while any of several nested pickers is open', async () => {
    await withoutAutoLock(async () => {
      await withoutAutoLock(async () => undefined);
      expect(isAutoLockPaused()).toBe(true);
    });
    expect(isAutoLockPaused()).toBe(false);
  });
});
