import { IDBFactory } from "fake-indexeddb";
import { afterEach, expect, it, vi } from "vitest";
import type { ExportEntry } from "../../src/services/video/export-queue";
import type { LocalProjectData } from "../../src/services/video/local-project";

const realImmediate = setImmediate;
function useRecoveryTimers() {
  vi.useFakeTimers({
    toFake: [
      "setTimeout",
      "clearTimeout",
      "setInterval",
      "clearInterval",
      "Date",
    ],
  });
}

const OUTPUT_LOCK = "axfluxo-video-outputs-v1:";
const RECOVERY_DB = "axfluxo.local-video-recovery";
type Hold = { name: string; mode: LockMode };
type Release = () => void;

function installOpfs() {
  const files = new Map<string, Uint8Array>();
  const holds: Hold[] = [];
  const waiters: Release[] = [];
  const pendingReads: Release[] = [];
  const directoryWaiters: Release[] = [];
  let blockReads = false;
  let blockDirectory = false;
  let beforeReturn: ((name: string) => void) | undefined;
  const conflicts = (name: string, mode: LockMode) =>
    holds.some(
      (hold) =>
        hold.name === name &&
        (mode === "exclusive" || hold.mode === "exclusive"),
    );
  const wake = () => waiters.splice(0).forEach((resume) => resume());
  class MockFile {
    readonly kind = "file";
    constructor(readonly name: string) {}
    async getFile() {
      if (!files.has(this.name)) throw new DOMException("", "NotFoundError");
      if (blockReads)
        await new Promise<void>((resolve) => pendingReads.push(resolve));
      if (!files.has(this.name)) throw new DOMException("", "NotFoundError");
      beforeReturn?.(this.name);
      const bytes = files.get(this.name)!;
      const copy = new ArrayBuffer(bytes.byteLength);
      new Uint8Array(copy).set(bytes);
      return new File([copy], this.name, { type: "video/mp4" });
    }
  }
  const folder = {
    async getFileHandle(name: string, options?: { create?: boolean }) {
      if (options?.create && !files.has(name))
        files.set(name, new Uint8Array());
      if (!files.has(name)) throw new DOMException("", "NotFoundError");
      return new MockFile(name);
    },
    async *values() {
      for (const name of files.keys()) yield new MockFile(name);
    },
    async removeEntry(name: string) {
      files.delete(name);
    },
  };
  vi.stubGlobal("navigator", {
    storage: {
      getDirectory: async () => {
        if (blockDirectory)
          await new Promise<void>((resolve) => directoryWaiters.push(resolve));
        return { getDirectoryHandle: async () => folder };
      },
    },
    locks: {
      async request(
        name: string,
        options: LockOptions,
        task: LockGrantedCallback<unknown>,
      ) {
        const mode = options.mode ?? "exclusive";
        while (conflicts(name, mode)) {
          if (options.ifAvailable) return task(null);
          await new Promise<void>((resolve) => waiters.push(resolve));
        }
        const hold = { name, mode };
        holds.push(hold);
        try {
          return await task({ name, mode });
        } finally {
          const index = holds.indexOf(hold);
          if (index >= 0) holds.splice(index, 1);
          wake();
        }
      },
    },
  });
  return {
    files,
    holds,
    pendingReads,
    directoryWaiters,
    put: (name: string, bytes: Uint8Array) => files.set(name, bytes),
    set blockReads(value: boolean) {
      blockReads = value;
    },
    set blockDirectory(value: boolean) {
      blockDirectory = value;
    },
    set beforeReturn(value: ((name: string) => void) | undefined) {
      beforeReturn = value;
    },
  };
}

async function until(predicate: () => boolean) {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (predicate()) return;
    // fake-indexeddb schedules on setImmediate. Fake timers do not flush that.
    await new Promise((resolve) => realImmediate(resolve));
    // Synchronous advance only. The async helper waits for every pending
    // promise, including a read we intentionally left blocked.
    if (vi.isFakeTimers()) vi.advanceTimersByTime(0);
  }
  throw Error("restoration step did not become ready");
}

async function setup() {
  vi.resetModules();
  vi.stubGlobal("indexedDB", new IDBFactory());
  const opfs = installOpfs();
  const store = await import("../../src/services/video/recovery-store");
  const runtime = await import("../../src/services/video/local-export-runtime");
  const pins = await import("../../src/services/video/opfs-output");
  return { opfs, store, runtime, pins };
}

function outputName() {
  return `${crypto.randomUUID()}.mp4`;
}

function completed(id: string, name: string, size: number): ExportEntry {
  return {
    id,
    filename: `${id}.mp4`,
    state: "completed",
    progress: 1,
    message: "done",
    rest: false,
    result: {
      filename: `${id}.mp4`,
      blob: new Blob([new Uint8Array(size)]),
      opfs: { name, size },
    },
  };
}

function project(): LocalProjectData {
  return {
    id: "project-1",
    mode: "fnf-showcase",
    cover: "",
    coverId: "",
    names: "one",
    username: "@tester",
    cropTop: 0,
    cropBottom: 0,
    scaleFactor: 1,
    ranges: [{ id: "range", start: 0, end: 1, name: "chart" }],
    sources: [
      {
        id: "source",
        file: new File(["media"], "source.mp4"),
        url: "blob:old",
        start: 0,
        end: 2,
        duration: 2,
        width: 1920,
        height: 1080,
        markers: "",
      },
    ],
  };
}

function cancelledEntry(): ExportEntry {
  return {
    id: "cancelled-job",
    filename: "cancelled.mp4",
    state: "cancelled",
    progress: 0,
    message: "キャンセル済み",
    rest: false,
    recovery: { project: project(), index: 0 },
  };
}

async function storedJobs() {
  return new Promise<
    Array<{
      id: string;
      state: string;
      result?: { opfs?: { name: string; size: number } };
    }>
  >((resolve, reject) => {
    const request = indexedDB.open(RECOVERY_DB, 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const read = db.transaction("jobs").objectStore("jobs").getAll();
      read.onerror = () => reject(read.error);
      read.onsuccess = () => {
        resolve(read.result as Array<{ id: string; state: string }>);
        db.close();
      };
    };
  });
}

async function putJob(row: Record<string, unknown> & { id: string }) {
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.open(RECOVERY_DB, 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction("jobs", "readwrite");
      tx.objectStore("jobs").put(row, row.id);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => reject(tx.error);
    };
  });
}

function held(opfs: { holds: Hold[] }, name: string) {
  return opfs.holds.filter((hold) => hold.name === OUTPUT_LOCK + name);
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetModules();
});

it.each([
  ["missing", false],
  ["size mismatch", true],
] as const)(
  "releases the first completed file's lock when the second %s",
  async (_label, present) => {
    const { opfs, store } = await setup();
    const first = outputName();
    const second = outputName();
    const firstBytes = new Uint8Array([1, 2, 3, 4]);
    opfs.put(first, firstBytes);
    if (present) opfs.put(second, new Uint8Array([9]));
    await store.saveExportEntries([
      completed("first", first, firstBytes.length),
      completed("second", second, 4),
    ]);
    const before = await storedJobs();
    const failure = store.loadExportEntries();
    if (present)
      await expect(failure).rejects.toThrow(/ファイルサイズが一致しません/);
    else await expect(failure).rejects.toMatchObject({ name: "NotFoundError" });
    expect(opfs.holds).toHaveLength(0);
    expect(opfs.files.get(first)).toEqual(firstBytes);
    if (present) expect(opfs.files.get(second)).toEqual(new Uint8Array([9]));
    else expect(opfs.files.has(second)).toBe(false);
    expect(await storedJobs()).toEqual(before);
  },
);

it("releases every acquired file lock when a later local recipe cannot be restored", async () => {
  const { opfs, store } = await setup();
  const first = outputName();
  const second = outputName();
  opfs.put(first, new Uint8Array([1, 2, 3, 4]));
  opfs.put(second, new Uint8Array([5, 6, 7, 8]));
  await store.saveExportEntries([
    completed("first", first, 4),
    completed("second", second, 4),
  ]);
  await putJob({
    id: "broken-recipe",
    filename: "broken.mp4",
    state: "queued",
    progress: 0,
    message: "wait",
    rest: false,
    order: 2,
    recipe: {
      index: 0,
      project: {
        schema: 1,
        ...project(),
        sources: [
          {
            id: "missing-asset",
            start: 0,
            end: 1,
            duration: 1,
            width: 1,
            height: 1,
            markers: "",
          },
        ],
      },
    },
  });
  const before = await storedJobs();
  await expect(store.loadExportEntries()).rejects.toThrow(
    /ジョブの復旧に失敗しました。保存データは保持しています/,
  );
  expect(opfs.holds).toHaveLength(0);
  expect(opfs.files.has(first)).toBe(true);
  expect(opfs.files.has(second)).toBe(true);
  expect(await storedJobs()).toEqual(before);
});

it("releases acquired file locks when a later IndexedDB read throws", async () => {
  const { opfs, store } = await setup();
  const first = outputName();
  opfs.put(first, new Uint8Array([1, 2, 3, 4]));
  await store.saveExportEntries([
    completed("first", first, 4),
    {
      id: "idb-job",
      filename: "idb.mp4",
      state: "completed",
      progress: 1,
      message: "done",
      rest: false,
      result: { filename: "idb.mp4", blob: new Blob(["saved-output"]) },
    },
  ]);
  const before = await storedJobs();
  const prototype = await new Promise<IDBObjectStore>((resolve, reject) => {
    const request = indexedDB.open(RECOVERY_DB, 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      try {
        const store = db.transaction("jobs").objectStore("jobs");
        resolve(Object.getPrototypeOf(store) as IDBObjectStore);
      } finally {
        db.close();
      }
    };
  });
  const original = prototype.get;
  vi.spyOn(prototype, "get").mockImplementation(function (
    this: IDBObjectStore,
    key: IDBValidKey | IDBKeyRange,
  ) {
    if (this.name === "assets" && key === "output:idb-job")
      throw new DOMException("idb failed", "UnknownError");
    return original.call(this, key);
  });
  await expect(store.loadExportEntries()).rejects.toThrow(
    /UnknownError|idb failed/,
  );
  expect(opfs.holds).toHaveLength(0);
  expect(opfs.files.has(first)).toBe(true);
  expect(await storedJobs()).toEqual(before);
});

it("keeps an earlier file lock when a cloud recipe fails without aborting the batch", async () => {
  const { opfs, store } = await setup();
  const first = outputName();
  const bytes = new Uint8Array([1, 2, 3, 4]);
  opfs.put(first, bytes);
  await store.saveExportEntries([
    completed("first", first, bytes.length),
    {
      id: "cloud-job",
      filename: "cloud.mp4",
      state: "queued",
      progress: 0,
      message: "wait",
      rest: false,
      cloudRecovery: { version: 1 } as never,
    },
  ]);
  const before = await storedJobs();
  const entries = await store.loadExportEntries();
  expect(entries.map((entry) => entry.state)).toEqual(["completed", "failed"]);
  expect(entries[1].error).toMatch(/クラウド復旧設定/);
  expect(new Uint8Array(await entries[0].result!.blob.arrayBuffer())).toEqual(
    bytes,
  );
  expect(held(opfs, first)).toHaveLength(1);
  expect(opfs.files.has(first)).toBe(true);
  expect((await storedJobs()).map((row) => row.id)).toEqual(
    before.map((row) => row.id),
  );
});

it("aborts before a file is acquired and does not keep a lock", async () => {
  const { opfs, store } = await setup();
  const name = outputName();
  const bytes = new Uint8Array([1, 2, 3, 4]);
  opfs.put(name, bytes);
  await store.saveExportEntries([completed("only", name, bytes.length)]);
  const before = await storedJobs();
  opfs.blockDirectory = true;
  const controller = new AbortController();
  const pending = store.loadExportEntries(controller.signal);
  await until(() => opfs.directoryWaiters.length === 1);
  expect(opfs.holds).toHaveLength(0);
  controller.abort(Error("before-read"));
  opfs.directoryWaiters.shift()?.();
  await expect(pending).rejects.toThrow(/before-read/);
  expect(opfs.holds).toHaveLength(0);
  expect(opfs.files.get(name)).toEqual(bytes);
  expect(await storedJobs()).toEqual(before);
});

it("aborts during a file read and releases the lock acquired for that read", async () => {
  const { opfs, store } = await setup();
  const name = outputName();
  const bytes = new Uint8Array([1, 2, 3, 4]);
  opfs.put(name, bytes);
  await store.saveExportEntries([completed("only", name, bytes.length)]);
  const before = await storedJobs();
  opfs.blockReads = true;
  const controller = new AbortController();
  const pending = store.loadExportEntries(controller.signal);
  await until(() => opfs.pendingReads.length === 1);
  expect(held(opfs, name)).toHaveLength(1);
  controller.abort(Error("during-read"));
  opfs.pendingReads.shift()?.();
  await expect(pending).rejects.toThrow(/during-read/);
  expect(held(opfs, name)).toHaveLength(0);
  expect(opfs.files.get(name)).toEqual(bytes);
  expect(await storedJobs()).toEqual(before);
});

it("aborts immediately after the file bytes return and still releases the lock", async () => {
  const { opfs, store } = await setup();
  const name = outputName();
  const bytes = new Uint8Array([1, 2, 3, 4]);
  opfs.put(name, bytes);
  await store.saveExportEntries([completed("only", name, bytes.length)]);
  const before = await storedJobs();
  const controller = new AbortController();
  opfs.beforeReturn = () => controller.abort(Error("after-read"));
  await expect(store.loadExportEntries(controller.signal)).rejects.toThrow(
    /after-read/,
  );
  expect(held(opfs, name)).toHaveLength(0);
  expect(opfs.files.get(name)).toEqual(bytes);
  expect(await storedJobs()).toEqual(before);
});

it("does not let a timed-out restore publish when its file read finishes late", async () => {
  const { opfs, store, runtime } = await setup();
  const name = outputName();
  const bytes = new Uint8Array([1, 2, 3, 4]);
  opfs.put(name, bytes);
  await store.saveExportEntries([completed("only", name, bytes.length)]);
  const before = await storedJobs();
  useRecoveryTimers();
  opfs.blockReads = true;
  const pending = runtime.discoverExportRecovery(new AbortController().signal);
  await until(() => opfs.pendingReads.length === 1);
  vi.advanceTimersByTime(90_000);
  await pending;
  expect(runtime.getRecoveryError()).toMatch(/応答していません/);
  expect(runtime.getRestoredOutputCount()).toBe(0);
  expect(runtime.localExportQueue.getSnapshot().entries).toHaveLength(0);
  expect(held(opfs, name)).toHaveLength(1);
  opfs.pendingReads.shift()?.();
  await until(() => held(opfs, name).length === 0);
  expect(runtime.localExportQueue.getSnapshot().entries).toHaveLength(0);
  expect(runtime.getRecoveryError()).toMatch(/応答していません/);
  expect(runtime.getRestoredOutputCount()).toBe(0);
  expect(opfs.files.get(name)).toEqual(bytes);
  expect(await storedJobs()).toEqual(before);
});

it("retries immediately after timeout and ignores the superseded restore", async () => {
  const { opfs, store, runtime } = await setup();
  const name = outputName();
  const bytes = new Uint8Array([1, 2, 3, 4]);
  opfs.put(name, bytes);
  await store.saveExportEntries([completed("only", name, bytes.length)]);
  useRecoveryTimers();
  opfs.blockReads = true;
  const first = runtime.discoverExportRecovery(new AbortController().signal);
  await until(() => opfs.pendingReads.length === 1);
  vi.advanceTimersByTime(90_000);
  await first;
  expect(runtime.getRecoveryError()).toMatch(/応答していません/);
  const retry = runtime.discoverExportRecovery(
    new AbortController().signal,
    true,
  );
  await until(() => opfs.pendingReads.length === 2);
  const stale = opfs.pendingReads[0];
  opfs.pendingReads[1]();
  await until(
    () => runtime.localExportQueue.getSnapshot().entries.length === 1,
  );
  expect(runtime.getRecoveryError()).toBe("");
  stale();
  await until(() => held(opfs, name).length === 1);
  await retry;
  const [entry] = runtime.localExportQueue.getSnapshot().entries;
  expect(entry.state).toBe("completed");
  expect(new Uint8Array(await entry.result!.blob.arrayBuffer())).toEqual(bytes);
  expect(runtime.getRecoveryError()).toBe("");
  expect(runtime.getRestoredOutputCount()).toBe(1);
  expect(opfs.files.get(name)).toEqual(bytes);
  expect((await storedJobs()).map((row) => row.id)).toEqual(["only"]);
});

it("keeps the newer restore when the timed-out attempt finishes afterwards", async () => {
  const { opfs, store, runtime } = await setup();
  const name = outputName();
  const bytes = new Uint8Array([8, 7, 6, 5]);
  opfs.put(name, bytes);
  await store.saveExportEntries([
    cancelledEntry(),
    completed("only", name, bytes.length),
  ]);
  useRecoveryTimers();
  opfs.blockReads = true;
  const first = runtime.discoverExportRecovery(new AbortController().signal);
  await until(() => opfs.pendingReads.length === 1);
  vi.advanceTimersByTime(90_000);
  await first;
  const retry = runtime.discoverExportRecovery(
    new AbortController().signal,
    true,
  );
  await until(() => opfs.pendingReads.length === 2);
  const stale = opfs.pendingReads[0];
  opfs.pendingReads[1]();
  await until(() => runtime.getRecoveryError() === "");
  await retry;
  stale();
  await until(() => held(opfs, name).length === 1);
  const entries = runtime.localExportQueue.getSnapshot().entries;
  expect(entries.map((entry) => entry.state)).toEqual([
    "cancelled",
    "completed",
  ]);
  expect(entries[0].input).toBeUndefined();
  expect(runtime.localExportQueue.isRunning()).toBe(false);
  expect(new Uint8Array(await entries[1].result!.blob.arrayBuffer())).toEqual(
    bytes,
  );
  expect(runtime.getRecoveryError()).toBe("");
  expect(opfs.files.get(name)).toEqual(bytes);
  const durable = await storedJobs();
  expect(durable.find((row) => row.id === "cancelled-job")?.state).toBe(
    "cancelled",
  );
  expect(durable.find((row) => row.id === "only")?.state).toBe("completed");
});

it("keeps a restored file readable and locked after a normal recovery", async () => {
  const { opfs, store, runtime } = await setup();
  const name = outputName();
  const bytes = new Uint8Array([4, 3, 2, 1]);
  opfs.put(name, bytes);
  await store.saveExportEntries([completed("only", name, bytes.length)]);
  await runtime.discoverExportRecovery(new AbortController().signal);
  const [entry] = runtime.localExportQueue.getSnapshot().entries;
  expect(entry.state).toBe("completed");
  expect(new Uint8Array(await entry.result!.blob.arrayBuffer())).toEqual(bytes);
  expect(held(opfs, name)).toHaveLength(1);
  expect(runtime.getRecoveryError()).toBe("");
  await store.collectOrphanedExportOutputs();
  expect(opfs.files.has(name)).toBe(true);
});

it("holds the shared lock while an object URL still uses the file", async () => {
  const { opfs, store, pins } = await setup();
  const name = outputName();
  const bytes = new Uint8Array([1, 1, 1, 1]);
  opfs.put(name, bytes);
  await store.saveExportEntries([completed("only", name, bytes.length)]);
  const [entry] = await store.loadExportEntries();
  const blob = entry.result!.blob;
  const releaseUrl = pins.retainOpfsOutputUrl(blob);
  expect(releaseUrl).toEqual(expect.any(Function));
  let released = false;
  const releasing = pins.releaseSavedOpfsOutput(blob).then(() => {
    released = true;
  });
  await Promise.resolve();
  expect(released).toBe(false);
  expect(held(opfs, name)).toHaveLength(1);
  releaseUrl!();
  await releasing;
  expect(released).toBe(true);
  expect(held(opfs, name)).toHaveLength(0);
  expect(opfs.files.get(name)).toEqual(bytes);
});

it("does not delete a file whose shared lock is still held by a reader", async () => {
  const { opfs, store, pins } = await setup();
  const name = outputName();
  const bytes = new Uint8Array([9, 8, 7, 6]);
  opfs.put(name, bytes);
  const orphan = outputName();
  opfs.put(orphan, new Uint8Array([1]));
  opfs.put("notes.txt", new Uint8Array([2]));
  await store.saveExportEntries([completed("only", name, bytes.length)]);
  const [entry] = await store.loadExportEntries();
  await store.saveExportEntries([]);
  await store.collectOrphanedExportOutputs();
  expect(opfs.files.has(name)).toBe(true);
  expect(opfs.files.has(orphan)).toBe(false);
  expect(opfs.files.has("notes.txt")).toBe(true);
  await pins.releaseSavedOpfsOutput(entry.result!.blob);
  expect(held(opfs, name)).toHaveLength(0);
  await store.collectOrphanedExportOutputs();
  expect(opfs.files.has(name)).toBe(false);
  expect(opfs.files.has("notes.txt")).toBe(true);
});

it("restores successfully on retry after a failed restore released its locks", async () => {
  const { opfs, store } = await setup();
  const first = outputName();
  const second = outputName();
  const firstBytes = new Uint8Array([1, 2]);
  const secondBytes = new Uint8Array([3, 4, 5, 6]);
  opfs.put(first, firstBytes);
  opfs.put(second, new Uint8Array([9]));
  await store.saveExportEntries([
    completed("first", first, firstBytes.length),
    completed("second", second, secondBytes.length),
  ]);
  await expect(store.loadExportEntries()).rejects.toThrow(/保持しました/);
  expect(opfs.holds).toHaveLength(0);
  expect(opfs.files.has(first)).toBe(true);
  expect(opfs.files.has(second)).toBe(true);
  opfs.put(second, secondBytes);
  const entries = await store.loadExportEntries();
  expect(entries.map((entry) => entry.id)).toEqual(["first", "second"]);
  expect(new Uint8Array(await entries[0].result!.blob.arrayBuffer())).toEqual(
    firstBytes,
  );
  expect(new Uint8Array(await entries[1].result!.blob.arrayBuffer())).toEqual(
    secondBytes,
  );
  expect(held(opfs, first)).toHaveLength(1);
  expect(held(opfs, second)).toHaveLength(1);
  expect((await storedJobs()).map((row) => row.id)).toEqual([
    "first",
    "second",
  ]);
});

it("does not resume a cancelled job after a successful or failed restore", async () => {
  const { opfs, store, runtime } = await setup();
  const name = outputName();
  const bytes = new Uint8Array([1, 2, 3, 4]);
  opfs.put(name, bytes);
  await store.saveExportEntries([
    cancelledEntry(),
    completed("only", name, bytes.length),
  ]);
  await runtime.discoverExportRecovery(new AbortController().signal);
  await until(() => !runtime.localExportQueue.isRunning());
  expect(
    runtime.localExportQueue.getSnapshot().entries.map((entry) => entry.state),
  ).toEqual(["cancelled", "completed"]);
  expect(
    runtime.localExportQueue.getSnapshot().entries[0].input,
  ).toBeUndefined();
  expect(
    (await storedJobs()).find((row) => row.id === "cancelled-job")?.state,
  ).toBe("cancelled");

  const again = await setup();
  const bad = outputName();
  again.opfs.put(bad, new Uint8Array([1]));
  await again.store.saveExportEntries([
    cancelledEntry(),
    completed("broken", bad, 4),
  ]);
  const before = await storedJobs();
  await again.runtime.discoverExportRecovery(new AbortController().signal);
  expect(again.runtime.getRecoveryError()).toMatch(/保持しました/);
  expect(again.runtime.localExportQueue.getSnapshot().entries).toHaveLength(0);
  expect(again.runtime.localExportQueue.isRunning()).toBe(false);
  expect(again.opfs.holds).toHaveLength(0);
  expect(again.opfs.files.has(bad)).toBe(true);
  expect(await storedJobs()).toEqual(before);
});
