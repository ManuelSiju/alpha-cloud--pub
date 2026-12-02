import { create } from 'zustand';
import { getAdminDashboard, getStorageStats } from '../api/admin';
import {
  getTorrents,
  pauseTorrent,
  resumeTorrent,
  deleteTorrent,
  addTorrent,
} from '../api/torrents';
import type { Torrent, StorageStats } from '../types/models';

interface AdminState {
  dashboard: any | null;
  activeUsers: any[];
  torrents: Torrent[];
  storageStats: StorageStats | null;

  fetchDashboard: () => Promise<void>;
  fetchTorrents: () => Promise<void>;
  addTorrent: (magnet: string) => Promise<void>;
  pauseTorrent: (id: number) => Promise<void>;
  resumeTorrent: (id: number) => Promise<void>;
  deleteTorrent: (id: number) => Promise<void>;
}

// Admin Panel data. Load failures keep the last values; the panel's
// pull-to-refresh tries again.
export const useAdminStore = create<AdminState>((set, get) => ({
  dashboard: null,
  activeUsers: [],
  torrents: [],
  storageStats: null,

  fetchDashboard: async () => {
    try {
      const [{ dashboard }, { stats }] = await Promise.all([
        getAdminDashboard(),
        getStorageStats(),
      ]);
      set({ dashboard, storageStats: stats, activeUsers: dashboard.activeSessions });
    } catch {
      // Keep what is on screen.
    }
  },

  fetchTorrents: async () => {
    try {
      const { torrents } = await getTorrents();
      set({ torrents });
    } catch {
      // qBittorrent may be down; the list just stays as it was.
    }
  },

  addTorrent: async (magnet: string) => {
    await addTorrent(magnet);
    await get().fetchTorrents();
  },

  pauseTorrent: async (id: number) => {
    await pauseTorrent(id);
    await get().fetchTorrents();
  },

  resumeTorrent: async (id: number) => {
    await resumeTorrent(id);
    await get().fetchTorrents();
  },

  deleteTorrent: async (id: number) => {
    await deleteTorrent(id);
    set((state) => ({ torrents: state.torrents.filter((t) => t.id !== id) }));
  },
}));
