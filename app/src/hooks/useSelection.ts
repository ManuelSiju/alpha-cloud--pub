import { useCallback, useEffect, useState } from 'react';
import { BackHandler } from 'react-native';
import { haptic } from '../utils/haptics';

/** Long-press multi-select (spec 4.2). Android back leaves select mode. */
export function useSelection<T extends { id: number }>() {
  const [selected, setSelected] = useState<Map<number, T>>(new Map());
  const active = selected.size > 0;

  const toggle = useCallback((item: T) => {
    haptic.medium();
    setSelected((prev) => {
      const next = new Map(prev);
      if (next.has(item.id)) {
        next.delete(item.id);
      } else {
        next.set(item.id, item);
      }
      return next;
    });
  }, []);

  const selectAll = useCallback((items: T[]) => {
    haptic.selection();
    setSelected(new Map(items.map((i) => [i.id, i])));
  }, []);

  const clear = useCallback(() => setSelected(new Map()), []);

  useEffect(() => {
    if (!active) {
      return;
    }
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      clear();
      return true;
    });
    return () => sub.remove();
  }, [active, clear]);

  return {
    active,
    count: selected.size,
    items: [...selected.values()],
    isSelected: (id: number) => selected.has(id),
    toggle,
    selectAll,
    clear,
  };
}
