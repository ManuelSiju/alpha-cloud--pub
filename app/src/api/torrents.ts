import { apiClient } from './client';
import type { Torrent } from '../types/models';

export async function getTorrents(): Promise<{ torrents: Torrent[] }> {
  const res = await apiClient.get('/torrents');
  return res.data;
}

export async function addTorrent(magnet: string): Promise<void> {
  await apiClient.post('/torrents/add', { magnet });
}

export async function pauseTorrent(torrentId: number): Promise<void> {
  await apiClient.post(`/torrents/${torrentId}/pause`);
}

export async function resumeTorrent(torrentId: number): Promise<void> {
  await apiClient.post(`/torrents/${torrentId}/resume`);
}

export async function deleteTorrent(torrentId: number, deleteFiles = false): Promise<void> {
  await apiClient.delete(`/torrents/${torrentId}`, { data: { deleteFiles } });
}
