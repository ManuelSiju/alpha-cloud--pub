import { useCallback, useEffect, useRef, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { useFilesStore } from '../store/filesStore';

// Other family members change things too: a list that's been out of sight
// longer than this refreshes quietly when you come back to it.
const STALE_MS = 30_000;

interface PageResult<T> {
  items: T[];
  total: number;
}

/**
 * Paged list with refresh and infinite scroll. Refetches when `key` changes
 * (filters) and after any upload/delete (filesStore.version).
 */
export function usePaged<T extends { id: number }>(
  fetchPage: (page: number) => Promise<PageResult<T>>,
  key: string,
) {
  const version = useFilesStore((s) => s.version);
  const [items, setItems] = useState<T[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fetchRef = useRef(fetchPage);
  fetchRef.current = fetchPage;
  // Ignore responses from an older filter after the user switched.
  const generation = useRef(0);
  const loadedAt = useRef(0);

  const loadFirst = useCallback(async (mode: 'initial' | 'refresh') => {
    const gen = ++generation.current;
    mode === 'refresh' ? setRefreshing(true) : setLoading(true);
    try {
      const res = await fetchRef.current(1);
      if (gen !== generation.current) {
        return false;
      }
      setItems(res.items);
      setTotal(res.total);
      setPage(1);
      setError(null);
      loadedAt.current = Date.now();
      return true;
    } catch (err) {
      if (gen === generation.current) {
        setError(err instanceof Error ? err.message : 'Could not load');
      }
      return false;
    } finally {
      if (gen === generation.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    loadFirst('initial');
  }, [key, version, loadFirst]);

  const refresh = useCallback(() => loadFirst('refresh'), [loadFirst]);

  // Silent background refresh (no spinner) when the screen regains focus.
  const silentRefresh = useCallback(async () => {
    const gen = ++generation.current;
    try {
      const res = await fetchRef.current(1);
      if (gen === generation.current) {
        setItems(res.items);
        setTotal(res.total);
        setPage(1);
        setError(null);
        loadedAt.current = Date.now();
      }
    } catch {
      // Keep what's on screen; pull-to-refresh shows errors.
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (loadedAt.current && Date.now() - loadedAt.current > STALE_MS) {
        silentRefresh();
      }
    }, [silentRefresh]),
  );

  const loadMore = useCallback(async () => {
    if (loading || loadingMore || items.length >= total) {
      return;
    }
    const gen = generation.current;
    setLoadingMore(true);
    try {
      const res = await fetchRef.current(page + 1);
      if (gen !== generation.current) {
        return;
      }
      setItems((prev) => {
        const seen = new Set(prev.map((i) => i.id));
        return [...prev, ...res.items.filter((i) => !seen.has(i.id))];
      });
      setTotal(res.total);
      setPage((p) => p + 1);
    } catch {
      // Scrolling again retries.
    } finally {
      setLoadingMore(false);
    }
  }, [loading, loadingMore, items.length, total, page]);

  return { items, total, loading, refreshing, loadingMore, error, refresh, loadMore };
}
