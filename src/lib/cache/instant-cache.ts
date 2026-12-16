"use client";

interface CacheEntry<T = unknown> {
  data: T;
  updatedAt: number;
}

const memoryCache = new Map<string, CacheEntry>();
const inFlightRequests = new Map<string, Promise<unknown>>();

export const ERP_BRANCH_CHANGE_EVENT = "erp:branch-change";
export const ERP_CACHE_INVALIDATE_EVENT = "erp:cache-invalidate";

export function getInstantCache<T>(key: string): T | undefined {
  const entry = memoryCache.get(key);
  if (entry) return entry.data as T;

  if (typeof window !== "undefined") {
    try {
      const raw = window.sessionStorage.getItem(`erp-cache:${key}`);
      if (raw) {
        const parsed = JSON.parse(raw) as CacheEntry<T>;
        memoryCache.set(key, parsed);
        return parsed.data;
      }
    } catch {
      // Ignore storage quota / parse errors
    }
  }
  return undefined;
}

export function getInstantCacheEntry<T>(key: string): CacheEntry<T> | undefined {
  const entry = memoryCache.get(key) as CacheEntry<T> | undefined;
  if (entry) return entry;

  const data = getInstantCache<T>(key);
  if (data !== undefined) {
    return memoryCache.get(key) as CacheEntry<T> | undefined;
  }
  return undefined;
}

export function setInstantCache<T>(key: string, data: T): void {
  const entry: CacheEntry<T> = { data, updatedAt: Date.now() };
  memoryCache.set(key, entry);

  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(`erp-cache:${key}`, JSON.stringify(entry));
    } catch {
      // Ignore storage quota errors for large payloads
    }
  }
}

export function updateInstantCache<T>(
  key: string,
  updater: (prev: T | undefined) => T
): T {
  const prev = getInstantCache<T>(key);
  const next = updater(prev);
  setInstantCache(key, next);
  return next;
}

export function invalidateInstantCache(prefix?: string): void {
  if (!prefix) {
    memoryCache.clear();
    if (typeof window !== "undefined") {
      try {
        const keysToRemove: string[] = [];
        for (let i = 0; i < window.sessionStorage.length; i++) {
          const k = window.sessionStorage.key(i);
          if (k?.startsWith("erp-cache:")) keysToRemove.push(k);
        }
        keysToRemove.forEach((k) => window.sessionStorage.removeItem(k));
      } catch {
        // Ignore storage errors
      }
      window.dispatchEvent(new CustomEvent(ERP_CACHE_INVALIDATE_EVENT, { detail: { prefix: "" } }));
    }
    return;
  }

  for (const k of Array.from(memoryCache.keys())) {
    if (k.startsWith(prefix)) memoryCache.delete(k);
  }
  if (typeof window !== "undefined") {
    try {
      const keysToRemove: string[] = [];
      for (let i = 0; i < window.sessionStorage.length; i++) {
        const k = window.sessionStorage.key(i);
        if (k?.startsWith(`erp-cache:${prefix}`)) keysToRemove.push(k);
      }
      keysToRemove.forEach((k) => window.sessionStorage.removeItem(k));
    } catch {
      // Ignore storage errors
    }
    window.dispatchEvent(new CustomEvent(ERP_CACHE_INVALIDATE_EVENT, { detail: { prefix } }));
  }
}

export async function fetchWithInstantCache<T>(
  key: string,
  fetcher: () => Promise<T>,
  maxAgeMs = 15_000
): Promise<T> {
  const existing = getInstantCacheEntry<T>(key);
  if (existing && Date.now() - existing.updatedAt < maxAgeMs) {
    return existing.data;
  }

  const pending = inFlightRequests.get(key) as Promise<T> | undefined;
  if (pending) return pending;

  const request = fetcher()
    .then((data) => {
      setInstantCache(key, data);
      return data;
    })
    .finally(() => {
      inFlightRequests.delete(key);
    });

  inFlightRequests.set(key, request);
  return request;
}
