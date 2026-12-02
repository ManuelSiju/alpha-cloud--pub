import { create } from 'zustand';
import { MMKV } from 'react-native-mmkv';
import { AppState } from 'react-native';
import {
  dismissServerNotification,
  getServerNotifications,
  runNotificationAction,
  type NotificationAction,
  type ServerNotification,
} from '../api/notifications';
import { ApiError } from '../api/client';
import { TOAST_MS, toast } from '../ui/Toast';
import { haptic } from '../utils/haptics';

// Notifications from the server (disk plugged in, backups, qBittorrent).
// There is no push service: the app asks every 30 seconds while it is open
// and when it comes back to the front. New ones show as a toast once.

const storage = new MMKV({ id: 'server-notifications' });
const POLL_MS = 30_000;

interface State {
  items: ServerNotification[];
  refresh: () => Promise<void>;
  dismiss: (id: number) => Promise<void>;
  run: (n: ServerNotification, a: NotificationAction) => Promise<void>;
}

export const useServerNotifications = create<State>((set, get) => ({
  items: [],

  refresh: async () => {
    let items: ServerNotification[];
    try {
      items = await getServerNotifications();
    } catch {
      return; // offline or locked: keep what is shown
    }
    set({ items });
    const lastToasted = Number(storage.getString('last_toasted') || 0);
    const fresh = items.filter((n) => n.id > lastToasted);
    if (fresh.length) {
      storage.set('last_toasted', String(Math.max(...fresh.map((n) => n.id))));
      const n = fresh[0];
      const action = n.actions.find((a) => a.path && a.style !== 'destructive' && !a.confirm);
      toast.show({
        type: 'info',
        title: n.title,
        message: n.body ?? undefined,
        duration: action ? TOAST_MS.action : TOAST_MS.normal,
        action: action ? { label: action.label, onPress: () => get().run(n, action) } : undefined,
      });
    }
  },

  dismiss: async (id) => {
    set((s) => ({ items: s.items.filter((n) => n.id !== id) }));
    await dismissServerNotification(id).catch(() => {});
  },

  run: async (_n, a) => {
    try {
      await runNotificationAction(a);
      haptic.success();
      toast.success(`${a.label}: done`);
    } catch (err) {
      haptic.error();
      toast.error(
        `Could not ${a.label.toLowerCase()}`,
        err instanceof ApiError ? err.message : undefined,
      );
    }
    get().refresh();
  },
}));

/** Starts polling; returns a stop function (MainStack calls it while unlocked). */
export function startServerNotifications(): () => void {
  const { refresh } = useServerNotifications.getState();
  refresh();
  const id = setInterval(refresh, POLL_MS);
  const sub = AppState.addEventListener('change', (s) => s === 'active' && refresh());
  return () => {
    clearInterval(id);
    sub.remove();
  };
}
