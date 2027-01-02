import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import type { SaveResult, SavedList } from './savedList';

interface Options<T> {
  /** Completes what was loaded, e.g. with the empty chat a new visitor starts in. Runs once. */
  init?: (saved: T[]) => T[];
  /** Milliseconds to wait for further changes before saving. */
  wait?: number;
  /** Save later: the list is changing many times a second. */
  hold?: boolean;
  onSave?: (result: SaveResult) => void;
}

/** State that is saved when it changes and when the page closes, and that follows changes made in other tabs. */
export function useSavedList<T>(store: SavedList<T>, { init, wait = 0, hold = false, onSave }: Options<T> = {}): [T[], Dispatch<SetStateAction<T[]>>] {
  const [items, setItems] = useState<T[]>(() => (init ? init(store.load()) : store.load()));
  const latest = useRef(items);
  latest.current = items;
  const report = useRef(onSave);
  report.current = onSave;

  // `latest` follows at once: when the page is closing it is saved again before React has drawn the merged list, and
  // what the other tab added would then look removed here.
  const takeIn = useCallback(() => {
    const merge = store.pull();
    if (!merge) return;
    latest.current = merge(latest.current);
    setItems(merge);
  }, [store]);

  const flush = useCallback(() => {
    takeIn();
    report.current?.(store.save(latest.current));
  }, [store, takeIn]);

  useEffect(() => {
    if (hold) return;
    if (!wait) return flush();
    const timer = window.setTimeout(flush, wait);
    return () => window.clearTimeout(timer);
  }, [items, hold, wait, flush]);

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === null || e.key === store.key) takeIn();
    };
    const onHide = () => document.visibilityState === 'hidden' && flush();
    window.addEventListener('storage', onStorage);
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onHide);
    };
  }, [store, flush, takeIn]);

  return [items, setItems];
}
