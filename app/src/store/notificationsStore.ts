import { create } from 'zustand';
import { MMKV } from 'react-native-mmkv';

const storage = new MMKV({ id: 'notifications' });

export type NotificationType = 'upload' | 'sync' | 'storage' | 'family' | 'error' | 'system';

export interface AppNotification {
  id: string;
  type: NotificationType;
  title: string;
  body?: string;
  createdAt: number;
  read: boolean;
}

// Spec 4.5.1: keep the last 20, for 7 days, read state on this phone only.
export const MAX_NOTIFICATIONS = 20;
export const KEEP_MS = 7 * 24 * 60 * 60 * 1000;

export function prune(items: AppNotification[], now = Date.now()): AppNotification[] {
  return items
    .filter((n) => now - n.createdAt < KEEP_MS)
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, MAX_NOTIFICATIONS);
}

function load(): AppNotification[] {
  try {
    return prune(JSON.parse(storage.getString('items') || '[]'));
  } catch {
    return [];
  }
}

function save(items: AppNotification[]) {
  storage.set('items', JSON.stringify(items));
}

interface NotificationsState {
  items: AppNotification[];
  add: (n: { type: NotificationType; title: string; body?: string }) => void;
  markRead: (id: string) => void;
  markAllRead: () => void;
  remove: (id: string) => void;
  clear: () => void;
}

let seq = 0;

export const useNotificationsStore = create<NotificationsState>((set, get) => ({
  items: load(),

  add: (n) => {
    const items = prune([
      { ...n, id: `${Date.now()}-${seq++}`, createdAt: Date.now(), read: false },
      ...get().items,
    ]);
    save(items);
    set({ items });
  },

  markRead: (id) => {
    const items = get().items.map((n) => (n.id === id ? { ...n, read: true } : n));
    save(items);
    set({ items });
  },

  markAllRead: () => {
    const items = get().items.map((n) => ({ ...n, read: true }));
    save(items);
    set({ items });
  },

  remove: (id) => {
    const items = get().items.filter((n) => n.id !== id);
    save(items);
    set({ items });
  },

  clear: () => {
    save([]);
    set({ items: [] });
  },
}));

export function useUnreadCount(): number {
  return useNotificationsStore((s) => s.items.filter((n) => !n.read).length);
}

// Storage warnings fire once per threshold until usage drops below it again.
const STORAGE_KEY = 'storage_alert_level';

export function checkStorageAlert(usedRatio: number) {
  const level = usedRatio >= 0.95 ? 95 : usedRatio >= 0.9 ? 90 : usedRatio >= 0.75 ? 75 : 0;
  const last = Number(storage.getString(STORAGE_KEY) || 0);
  if (level === last) {
    return;
  }
  storage.set(STORAGE_KEY, String(level));
  if (level > last) {
    useNotificationsStore.getState().add({
      type: 'storage',
      title: `Server storage ${level}% full`,
      body:
        level >= 95
          ? 'Server storage is full. Ask the admin to free space.'
          : level >= 90
          ? 'Almost out of space. Ask the admin to free some up.'
          : 'Space is getting low on the family server.',
    });
  }
}

// Admins get a summary of what others uploaded since they last looked.
const LAST_ACTIVITY_KEY = 'last_activity_id';

export function getLastSeenActivityId(): number {
  return Number(storage.getString(LAST_ACTIVITY_KEY) || 0);
}

export function setLastSeenActivityId(id: number) {
  storage.set(LAST_ACTIVITY_KEY, String(id));
}
