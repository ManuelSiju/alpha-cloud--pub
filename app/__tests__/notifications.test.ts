jest.mock('react-native-mmkv', () => {
  class MMKV {
    private m = new Map<string, string>();
    getString(k: string) {
      return this.m.get(k);
    }
    set(k: string, v: string) {
      this.m.set(k, String(v));
    }
  }
  return { MMKV };
});

import {
  KEEP_MS,
  MAX_NOTIFICATIONS,
  checkStorageAlert,
  prune,
  useNotificationsStore,
  type AppNotification,
} from '../src/store/notificationsStore';

const make = (createdAt: number, id = String(createdAt)): AppNotification => ({
  id,
  type: 'upload',
  title: 't',
  createdAt,
  read: false,
});

describe('notifications', () => {
  beforeEach(() => useNotificationsStore.getState().clear());

  it('keeps the newest 20 within 7 days', () => {
    const now = 1_000_000_000;
    const items = [
      ...Array.from({ length: 25 }, (_, i) => make(now - i * 1000)),
      make(now - KEEP_MS - 1, 'old'),
    ];
    const kept = prune(items, now);
    expect(kept).toHaveLength(MAX_NOTIFICATIONS);
    expect(kept[0].createdAt).toBe(now);
    expect(kept.find((n) => n.id === 'old')).toBeUndefined();
  });

  it('tracks unread and mark-all-read', () => {
    const s = useNotificationsStore.getState();
    s.add({ type: 'upload', title: 'a' });
    s.add({ type: 'sync', title: 'b' });
    expect(useNotificationsStore.getState().items.filter((n) => !n.read)).toHaveLength(2);
    useNotificationsStore.getState().markAllRead();
    expect(useNotificationsStore.getState().items.every((n) => n.read)).toBe(true);
  });

  it('warns once per storage threshold', () => {
    checkStorageAlert(0.5);
    checkStorageAlert(0.8);
    checkStorageAlert(0.8);
    checkStorageAlert(0.92);
    checkStorageAlert(0.96);
    checkStorageAlert(0.97);
    const items = useNotificationsStore.getState().items;
    expect(items.map((n) => n.title)).toEqual([
      'Server storage 95% full',
      'Server storage 90% full',
      'Server storage 75% full',
    ]);
    expect(items[0].body).toBe('Server storage is full. Ask the admin to free space.');
  });
});
