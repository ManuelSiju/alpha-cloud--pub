jest.mock('react-native-mmkv', () => ({
  MMKV: class {
    getString() {
      return undefined;
    }
    set() {}
    clearAll() {}
  },
}));
jest.mock('react-native-device-info', () => ({ getDeviceName: async () => 'test' }));
jest.mock('react-native', () => ({
  Alert: { alert: jest.fn() },
  Linking: {},
  NativeModules: {},
  PermissionsAndroid: {},
  Platform: { OS: 'android', Version: 34 },
  Share: {},
}));
jest.mock('../src/ui/Toast', () => ({ toast: {} }));
jest.mock('../src/utils/haptics', () => ({ haptic: {} }));

import { canDelete, canShareLink } from '../src/utils/fileActions';
import { useAuthStore } from '../src/store/authStore';

const asUser = (id: number, role: 'user' | 'admin') =>
  useAuthStore.setState({ user: { id, role } as any, isPINVerified: true });
const mine = { uploadedBy: 1 };
const theirs = { uploadedBy: 2 };

describe('who can delete', () => {
  it('members delete their own uploads from their personal views only', () => {
    asUser(1, 'user');
    expect(canDelete(mine, 'personal')).toBe(true);
    expect(canDelete(mine)).toBe(true); // personal is the default
    expect(canDelete(theirs, 'personal')).toBe(false);
    expect(canDelete(mine, 'family')).toBe(false);
    expect(canDelete(theirs, 'family')).toBe(false);
  });

  it('admins delete anything, anywhere', () => {
    asUser(1, 'admin');
    expect(canDelete(theirs, 'family')).toBe(true);
    expect(canDelete(theirs, 'personal')).toBe(true);
    expect(canDelete(mine, 'family')).toBe(true);
  });

  it('nobody can delete when signed out', () => {
    useAuthStore.setState({ user: null });
    expect(canDelete(mine)).toBe(false);
  });
});

describe('activity log sentences', () => {
  const { describeActivity } = jest.requireActual('../src/utils/activityText');
  it('describes admin actions in plain words', () => {
    expect(
      describeActivity({ action: 'role_change', metadata: { targetName: 'Mom', to: 'admin' } }),
    ).toBe('Made Mom an admin');
    expect(
      describeActivity({ action: 'role_change', metadata: { targetName: 'Mom', to: 'user' } }),
    ).toBe('Removed admin rights from Mom');
    expect(describeActivity({ action: 'reset_pin', metadata: { targetName: 'Dad' } })).toBe(
      "Reset Dad's PIN",
    );
    expect(describeActivity({ action: 'name_person', metadata: { personName: 'Grandma' } })).toBe(
      'Named a person "Grandma"',
    );
    expect(describeActivity({ action: 'upload', metadata: {} })).toBeNull();
  });
});

describe('who can make a public share link', () => {
  it('members: their own files and folders, from their personal views only', () => {
    asUser(1, 'user');
    expect(canShareLink(mine)).toBe(true);
    expect(canShareLink({ ownerId: 1 })).toBe(true); // a folder
    expect(canShareLink(theirs)).toBe(false);
    expect(canShareLink({ ownerId: 2 })).toBe(false);
    // The Family Stash is admin-managed, even for your own items there.
    expect(canShareLink(mine, 'family')).toBe(false);
    expect(canShareLink({ ownerId: 1 }, 'family')).toBe(false);
  });

  it('admins: anything, including the Family Stash', () => {
    asUser(9, 'admin');
    expect(canShareLink(theirs, 'family')).toBe(true);
    expect(canShareLink({ ownerId: 2 }, 'family')).toBe(true);
  });

  it('nobody signed in: nothing', () => {
    useAuthStore.setState({ user: null } as any);
    expect(canShareLink(mine)).toBe(false);
  });
});
