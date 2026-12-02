import { useCallback, useEffect, useRef, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { useFilesStore } from '../store/filesStore';
import type { Folder } from '../types/models';

const STALE_MS = 30_000;

/**
 * A list of folders that reloads when `key` changes, after any upload, move
 * or delete (filesStore.version), and quietly when the screen comes back
 * into view after a while (other family members add folders too).
 */
export function useFolders(load: () => Promise<Folder[]>, key: string, enabled = true) {
  const version = useFilesStore((s) => s.version);
  const [folders, setFolders] = useState<Folder[]>([]);
  const loadRef = useRef(load);
  loadRef.current = load;
  const generation = useRef(0);
  const loadedAt = useRef(0);

  const reload = useCallback(async () => {
    const gen = ++generation.current;
    try {
      const list = await loadRef.current();
      if (gen === generation.current) {
        setFolders(list);
        loadedAt.current = Date.now();
      }
    } catch {
      // Keep what's shown; the grid below reports connection problems.
    }
  }, []);

  useEffect(() => {
    if (enabled) {
      reload();
    } else {
      generation.current++;
      setFolders([]);
    }
  }, [key, version, enabled, reload]);

  useFocusEffect(
    useCallback(() => {
      if (enabled && loadedAt.current && Date.now() - loadedAt.current > STALE_MS) {
        reload();
      }
    }, [enabled, reload]),
  );

  return { folders, reload };
}
