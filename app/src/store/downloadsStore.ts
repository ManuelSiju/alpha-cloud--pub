import { create } from 'zustand';
import { MMKV } from 'react-native-mmkv';
import type { FileItem } from '../types/models';

const storage = new MMKV({ id: 'downloads' });
const MAX = 30;

export interface DownloadEntry {
  fileId: number;
  name: string;
  fileType: FileItem['fileType'];
  at: number;
}

function load(): DownloadEntry[] {
  try {
    return JSON.parse(storage.getString('items') || '[]');
  } catch {
    return [];
  }
}

interface DownloadsState {
  items: DownloadEntry[];
  record: (file: FileItem) => void;
  clear: () => void;
}

/** Files this phone opened with Download (Menu → Recent Downloads). */
export const useDownloadsStore = create<DownloadsState>((set, get) => ({
  items: load(),
  record: (file) => {
    const items = [
      { fileId: file.id, name: file.originalName, fileType: file.fileType, at: Date.now() },
      ...get().items.filter((d) => d.fileId !== file.id),
    ].slice(0, MAX);
    storage.set('items', JSON.stringify(items));
    set({ items });
  },
  clear: () => {
    storage.set('items', '[]');
    set({ items: [] });
  },
}));
