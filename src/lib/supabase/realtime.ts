"use client";

import { useEffect, useRef } from "react";
import { ERP_BRANCH_CHANGE_EVENT, ERP_CACHE_INVALIDATE_EVENT } from "@/lib/cache/instant-cache";

export const ERP_REALTIME_EVENT = "erp:database-change";

interface DatabaseChange {
  table: string;
  eventType: string;
}

export function useRealtimeRefresh(
  tables: readonly string[],
  refresh: () => Promise<void>,
  shouldRefresh: () => boolean = () => true
) {
  const refreshRef = useRef(refresh);
  const shouldRefreshRef = useRef(shouldRefresh);
  const tableKey = tables.join(":");

  useEffect(() => {
    refreshRef.current = refresh;
    shouldRefreshRef.current = shouldRefresh;
  }, [refresh, shouldRefresh]);

  useEffect(() => {
    const watchedTables = new Set(tableKey.split(":").filter(Boolean));
    let timeoutId: number | undefined;

    const scheduleRefresh = (delayMs = 10) => {
      if (document.visibilityState !== "visible" || !shouldRefreshRef.current()) return;
      window.clearTimeout(timeoutId);
      timeoutId = window.setTimeout(() => {
        void refreshRef.current().catch((error) => console.error("Realtime refresh failed", error));
      }, delayMs);
    };

    const handleDatabaseChange = (event: Event) => {
      const change = (event as CustomEvent<DatabaseChange>).detail;
      if (change && watchedTables.has(change.table)) scheduleRefresh(10);
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") scheduleRefresh(0);
    };

    const handleImmediateRefresh = () => {
      scheduleRefresh(0);
    };

    window.addEventListener(ERP_REALTIME_EVENT, handleDatabaseChange);
    window.addEventListener(ERP_BRANCH_CHANGE_EVENT, handleImmediateRefresh);
    window.addEventListener(ERP_CACHE_INVALIDATE_EVENT, handleImmediateRefresh);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      window.clearTimeout(timeoutId);
      window.removeEventListener(ERP_REALTIME_EVENT, handleDatabaseChange);
      window.removeEventListener(ERP_BRANCH_CHANGE_EVENT, handleImmediateRefresh);
      window.removeEventListener(ERP_CACHE_INVALIDATE_EVENT, handleImmediateRefresh);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [tableKey]);
}