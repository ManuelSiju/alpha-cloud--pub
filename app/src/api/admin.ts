import { apiClient } from './client';
import type { StorageStats, SystemInfo } from '../types/models';

export async function getAdminDashboard(): Promise<any> {
  const res = await apiClient.get('/admin/dashboard');
  return res.data;
}

export async function getStorageStats(): Promise<{ stats: StorageStats }> {
  const res = await apiClient.get('/storage/stats');
  return res.data;
}

/** Admin only: real drive, memory and CPU figures from the server. */
export async function getSystemInfo(): Promise<SystemInfo> {
  const res = await apiClient.get('/admin/system');
  return res.data.system;
}

export interface QbStatus {
  on: boolean;
  /** null when the host helper didn't answer. */
  running: boolean | null;
  onSince: string | null;
  autoOffAt: string | null;
  autoOffHours: number;
  portOpen: boolean | null;
  webUi: boolean | null;
  activeDownloads: number;
  helperError: string | null;
}

export async function getQbStatus(): Promise<QbStatus> {
  const res = await apiClient.get('/admin/qbittorrent');
  return res.data.qbittorrent;
}

/** Turning on needs the admin's PIN again. Starting can take a minute. */
export async function setQb(state: 'on' | 'off', pin?: string): Promise<QbStatus> {
  const res = await apiClient.post('/admin/qbittorrent', { state, pin }, { timeout: 240_000 });
  return res.data.qbittorrent;
}

export async function setQbAutoOffHours(autoOffHours: number): Promise<QbStatus> {
  const res = await apiClient.put('/admin/qbittorrent/settings', { autoOffHours });
  return res.data.qbittorrent;
}
