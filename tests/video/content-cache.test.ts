import { describe, expect, it, vi } from "vitest";
import { ContentCache } from "../../src/services/video/content-cache";

describe("ALL VERSIONS decoded-image cache", () => {
  it("reuses one pending decode for the same content key", async () => {
    const cache = new ContentCache<string>(4);
    let resolve!: (value: string) => void;
    const load = vi.fn(
      () => new Promise<string>((done) => { resolve = done; }),
    );
    const first = cache.get("cover:a", load);
    const second = cache.get("cover:a", load);
    expect(second).toBe(first);
    expect(load).toHaveBeenCalledTimes(1);
    resolve("decoded");
    await expect(first).resolves.toBe("decoded");
    expect(cache.size).toBe(1);
  });

  it("drops the least recently used entry past the limit", async () => {
    const cache = new ContentCache<string>(2);
    await cache.get("overlay:1", async () => "one");
    await cache.get("overlay:2", async () => "two");
    // Reading an entry protects it from the next eviction.
    await cache.get("overlay:1", async () => "stale");
    await cache.get("overlay:3", async () => "three");
    expect(cache.size).toBe(2);
    const loadOne = vi.fn(async () => "stale");
    await expect(cache.get("overlay:1", loadOne)).resolves.toBe("one");
    expect(loadOne).not.toHaveBeenCalled();
    // The entry that was not read was the one evicted, so it loads again.
    const loadTwo = vi.fn(async () => "two again");
    await expect(cache.get("overlay:2", loadTwo)).resolves.toBe("two again");
    expect(loadTwo).toHaveBeenCalledTimes(1);
  });

  it("does not keep a rejected decode, so a retry loads again", async () => {
    const cache = new ContentCache<string>(4);
    const failure = vi.fn(async () => {
      throw new Error("network");
    });
    await expect(cache.get("overlay:9", failure)).rejects.toThrow("network");
    await Promise.resolve();
    expect(cache.size).toBe(0);
    const retry = vi.fn(async () => "ok");
    await expect(cache.get("overlay:9", retry)).resolves.toBe("ok");
    expect(failure).toHaveBeenCalledTimes(1);
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("prunes every entry the current reservation no longer draws", async () => {
    const cache = new ContentCache<string>(96);
    await cache.get("cover:old", async () => "old");
    await cache.get("overlay:old|0", async () => "old text");
    await cache.get("cover:new", async () => "new");
    await cache.get("overlay:new|0", async () => "new text");
    cache.prune((key) => key.startsWith("cover:new") || key.startsWith("overlay:new|"));
    expect(cache.size).toBe(2);
    const reuse = vi.fn(async () => "unused");
    await expect(cache.get("cover:new", reuse)).resolves.toBe("new");
    expect(reuse).not.toHaveBeenCalled();
  });

  it("rejects a limit that cannot hold anything", () => {
    expect(() => new ContentCache(0)).toThrow();
    expect(() => new ContentCache(1.5)).toThrow();
  });
});
