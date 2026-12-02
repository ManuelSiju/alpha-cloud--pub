jest.mock('react-native', () => ({ Alert: { alert: jest.fn() }, NativeModules: {} }));
jest.mock('react-native-mmkv', () => ({
  MMKV: class {
    getString() {
      return undefined;
    }
    set() {}
  },
}));
jest.mock('react-native-device-info', () => ({ getDeviceName: async () => 'test' }));
jest.mock('../src/ui/Toast', () => ({ toast: {} }));
jest.mock('../src/utils/haptics', () => ({ haptic: {} }));

import { linkStatusText } from '../src/utils/shareActions';
import { describeActivity } from '../src/utils/activityText';

const now = Date.parse('2026-10-22T10:00:00Z');
const at = (mins: number) => new Date(now + mins * 60_000).toISOString();
const base = { withdrawnAt: null, withdrawnByName: null };

describe('link status text', () => {
  it('counts down active links', () => {
    expect(linkStatusText({ ...base, status: 'active', expiresAt: at(42) }, now)).toMatch(
      /^Ends at .+ \(in 42 min\)$/,
    );
    expect(linkStatusText({ ...base, status: 'active', expiresAt: at(120) }, now)).toMatch(
      /\(in 2 h\)$/,
    );
    expect(linkStatusText({ ...base, status: 'active', expiresAt: at(75) }, now)).toMatch(
      /\(in 1 h 15 min\)$/,
    );
  });

  it('an active link past its end reads as expired', () => {
    expect(linkStatusText({ ...base, status: 'active', expiresAt: at(-1) }, now)).toMatch(
      /^Expired at /,
    );
  });

  it('says who withdrew it', () => {
    expect(
      linkStatusText(
        { status: 'withdrawn', expiresAt: at(5), withdrawnAt: at(0), withdrawnByName: 'Admin' },
        now,
      ),
    ).toBe('Withdrawn by Admin');
  });
});

describe('link activity', () => {
  it('reads as plain sentences', () => {
    expect(
      describeActivity({ action: 'share_create', metadata: { title: 'Goa', minutes: 120 } }),
    ).toBe('Made a public link to "Goa" for 2 hours');
    expect(
      describeActivity({ action: 'share_create', metadata: { title: 'a.jpg', minutes: 15 } }),
    ).toBe('Made a public link to "a.jpg" for 15 min');
    expect(
      describeActivity({ action: 'share_revoke', metadata: { title: 'Goa', ownerName: 'Mom' } }),
    ).toBe('Withdrew Mom\'s link to "Goa"');
    expect(describeActivity({ action: 'share_revoke', metadata: { title: 'Goa' } })).toBe(
      'Withdrew the link to "Goa"',
    );
  });
});
