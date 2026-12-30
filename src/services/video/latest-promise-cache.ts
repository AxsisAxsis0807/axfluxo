/**
 * Keep only the latest snapshot's preparation promise in the shared cache.
 * Older callers retain their own promise, but cannot repopulate the cache
 * after a different snapshot starts. A failed preparation is retryable.
 */
export function createLatestPromiseCache<T>() {
  let entry: { key: string; promise: Promise<T> } | undefined;
  return {
    get(key: string, load: () => Promise<T>): Promise<T> {
      if (entry?.key === key) return entry.promise;
      const next = { key, promise: Promise.resolve().then(load) };
      entry = next;
      void next.promise.catch(() => {
        if (entry === next) entry = undefined;
      });
      return next.promise;
    },
  };
}
