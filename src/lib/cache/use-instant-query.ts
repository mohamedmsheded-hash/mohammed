"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  getInstantCache,
  setInstantCache,
  updateInstantCache,
} from "./instant-cache";
import { useRealtimeRefresh } from "@/lib/supabase/realtime";

interface UseInstantQueryOptions<T> {
  key: string;
  fetcher: () => Promise<T>;
  tables?: readonly string[];
  shouldRefresh?: () => boolean;
  initialData: T;
}

export function useInstantQuery<T>({
  key,
  fetcher,
  tables = [],
  shouldRefresh,
  initialData,
}: UseInstantQueryOptions<T>) {
  const [data, setData] = useState<T>(initialData);
  const [loading, setLoading] = useState<boolean>(true);
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;

  const refresh = useCallback(
    async (silent = true) => {
      if (!silent && getInstantCache<T>(key) === undefined) {
        setLoading(true);
      }
      try {
        const fresh = await fetcherRef.current();
        setInstantCache(key, fresh);
        setData(fresh);
      } finally {
        setLoading(false);
      }
    },
    [key]
  );

  useEffect(() => {
    const cached = getInstantCache<T>(key);
    const hasCached = cached !== undefined;
    if (hasCached) {
      setData(cached);
      setLoading(false);
    }
    void refresh(hasCached);
  }, [key, refresh]);

  useRealtimeRefresh(
    tables,
    () => refresh(true),
    shouldRefresh
  );

  const mutate = useCallback(
    (updater: (prev: T) => T) => {
      const next = updateInstantCache<T>(key, (prev) =>
        updater(prev ?? initialData)
      );
      setData(next);
      return next;
    },
    [key, initialData]
  );

  return { data, loading, refresh, mutate };
}
