/** Bounded, content-addressed cache for decoded images.
 *
 * Reservations of the same project rebuild identical covers and overlays.
 * Sharing one decode keeps queued work small, but an unbounded map would keep
 * every cover and name set the user tried for the life of the tab. Keep the
 * newest entries, drop the oldest, and never keep a rejected entry: a retry
 * must load again instead of reusing the failure. */
export class ContentCache<T> {
  private entries = new Map<string, Promise<T>>();
  constructor(private readonly limit: number) {
    if (!Number.isInteger(limit) || limit < 1)
      throw Error("キャッシュの保持数を確認してください。");
  }
  get size() {
    return this.entries.size;
  }
  clear() {
    this.entries.clear();
  }
  /** Drop every entry whose key is no longer used by the current build. */
  prune(keep: (key: string) => boolean) {
    for (const key of [...this.entries.keys()])
      if (!keep(key)) this.entries.delete(key);
  }
  get(key: string, load: () => Promise<T>): Promise<T> {
    const hit = this.entries.get(key);
    if (hit) {
      // Refresh recency so an entry still in use is not evicted first.
      this.entries.delete(key);
      this.entries.set(key, hit);
      return hit;
    }
    const pending = load();
    this.entries.set(key, pending);
    while (this.entries.size > this.limit) {
      const oldest = this.entries.keys().next().value as string | undefined;
      // The live insertion stays even when the limit is reached mid-build.
      if (oldest === undefined || oldest === key) break;
      this.entries.delete(oldest);
    }
    void pending.catch(() => {
      if (this.entries.get(key) === pending) this.entries.delete(key);
    });
    return pending;
  }
}
