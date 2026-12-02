import { apiClient } from './client';

/** A button on a server notification: call an API route, or open a screen. */
export interface NotificationAction {
  label: string;
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  path?: string;
  body?: Record<string, unknown>;
  navigate?: string;
  params?: Record<string, unknown>;
  style?: 'default' | 'destructive';
  /** Asks "Are you sure?" first. */
  confirm?: string;
}

export interface ServerNotification {
  id: number;
  kind: string;
  title: string;
  body: string | null;
  /** 0..1 for ongoing work (backup), else null. */
  progress: number | null;
  createdAt: string;
  actions: NotificationAction[];
}

export async function getServerNotifications(): Promise<ServerNotification[]> {
  const res = await apiClient.get('/notifications');
  return res.data.notifications;
}

/** Ignore: hides it for this person only. */
export async function dismissServerNotification(id: number): Promise<void> {
  await apiClient.post(`/notifications/${id}/dismiss`);
}

export async function runNotificationAction(a: NotificationAction): Promise<void> {
  if (!a.path) {
    return;
  }
  await apiClient.request({
    method: a.method || 'POST',
    url: a.path,
    data: a.body,
    timeout: 120_000,
  });
}
