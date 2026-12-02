import { create } from 'zustand';
import { deleteFile } from '../api/files';
import { ApiError } from '../api/client';

interface FilesState {
  /** Bumped after uploads/deletes so every list refetches. */
  version: number;
  bump: () => void;
  /** Deletes each file; returns how many succeeded and the first error. */
  deleteFiles: (ids: number[]) => Promise<{ deleted: number; error?: string }>;
}

export const useFilesStore = create<FilesState>((set) => ({
  version: 0,
  bump: () => set((s) => ({ version: s.version + 1 })),

  deleteFiles: async (ids) => {
    let deleted = 0;
    let error: string | undefined;
    for (const id of ids) {
      try {
        await deleteFile(id);
        deleted++;
      } catch (err) {
        error ??= err instanceof ApiError ? err.message : 'Delete failed';
      }
    }
    if (deleted) {
      set((s) => ({ version: s.version + 1 }));
    }
    return { deleted, error };
  },
}));
