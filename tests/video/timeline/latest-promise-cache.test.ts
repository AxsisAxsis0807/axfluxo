import { expect, it, vi } from "vitest";
import { createLatestPromiseCache } from "../../../src/services/video/latest-promise-cache";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, resolve, reject };
}

it("shares both pending and completed preparation for the same snapshot", async () => {
  const cache = createLatestPromiseCache<object>();
  const pending = deferred<object>();
  const load = vi.fn(() => pending.promise);
  const first = cache.get("owner:A:revision:1", load);
  expect(cache.get("owner:A:revision:1", load)).toBe(first);
  const artwork = {};
  pending.resolve(artwork);
  expect(await first).toBe(artwork);
  expect(await cache.get("owner:A:revision:1", load)).toBe(artwork);
  expect(load).toHaveBeenCalledTimes(1);
});

it("releases the old snapshot from the cache even if it finishes last", async () => {
  const cache = createLatestPromiseCache<string>();
  const old = deferred<string>();
  const first = cache.get("owner:A:revision:1", () => old.promise);
  const second = cache.get("owner:A:revision:2", async () => "new");
  expect(await second).toBe("new");
  old.resolve("old");
  expect(await first).toBe("old");
  const unused = vi.fn(async () => "unexpected");
  expect(cache.get("owner:A:revision:2", unused)).toBe(second);
  expect(unused).not.toHaveBeenCalled();
  expect(await cache.get("owner:A:revision:1", async () => "rebuilt")).toBe("rebuilt");
});

it("does not let an older rejected preparation clear the current entry", async () => {
  const cache = createLatestPromiseCache<string>();
  const old = deferred<string>();
  const first = cache.get("owner:A", () => old.promise);
  const current = cache.get("owner:B", async () => "B");
  const failure = expect(first).rejects.toThrow("old");
  old.reject(Error("old"));
  await failure;
  expect(cache.get("owner:B", async () => "wrong")).toBe(current);
  expect(await current).toBe("B");
});

it("retries a rejected current preparation and handles synchronous loader errors", async () => {
  const cache = createLatestPromiseCache<string>();
  await expect(cache.get("A", () => { throw Error("offline"); })).rejects.toThrow("offline");
  await expect(cache.get("A", async () => { throw Error("decode"); })).rejects.toThrow("decode");
  expect(await cache.get("A", async () => "recovered")).toBe("recovered");
});
