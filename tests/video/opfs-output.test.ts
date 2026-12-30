import {
  EncodedAudioPacketSource,
  EncodedPacket,
  Mp4OutputFormat,
  Output,
} from "mediabunny";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, expect, it, vi } from "vitest";
import type { StreamTargetChunk } from "mediabunny";
import {
  collectOpfsOutputs,
  createOpfsOutput,
  readOpfsOutput,
} from "../../src/services/video/opfs-output";

function mockStorage({
  write = async () => {},
  close = async () => {},
  create = () => {},
}: {
  write?: () => Promise<void>;
  close?: () => Promise<void>;
  create?: () => void;
} = {}) {
  const files = new Map<string, MockFile>();
  const locks = new Set<string>();
  const positions: number[] = [];
  const events: string[] = [];
  class MockFile {
    readonly kind = "file";
    bytes = new Uint8Array(0);
    constructor(readonly name: string) {}
    async getFile() {
      if (!files.has(this.name)) throw new DOMException("", "NotFoundError");
      return new File([this.bytes], this.name, { type: "video/mp4" });
    }
    async createWritable() {
      create();
      const writer = new WritableStream<StreamTargetChunk>({
        write: async ({ position, data }) => {
          positions.push(position);
          await write();
          const end = position + data.byteLength;
          if (end > this.bytes.length) {
            const next = new Uint8Array(end);
            next.set(this.bytes);
            this.bytes = next;
          }
          this.bytes.set(data, position);
          events.push("write");
        },
        close: async () => {
          await close();
          events.push("close");
        },
        abort: () => {
          events.push("abort");
        },
      }).getWriter();
      return {
        write: (chunk: StreamTargetChunk) => writer.write(chunk),
        close: () => writer.close(),
        abort: () => writer.abort(),
      };
    }
  }
  const folder = {
    async getFileHandle(name: string, options?: { create?: boolean }) {
      if (options?.create) files.set(name, new MockFile(name));
      if (!files.has(name)) throw new DOMException("", "NotFoundError");
      return files.get(name);
    },
    async *values() {
      yield* files.values();
    },
    async removeEntry(name: string) {
      events.push("remove");
      files.delete(name);
    },
  };
  vi.stubGlobal("FileSystemFileHandle", MockFile);
  vi.stubGlobal("navigator", {
    storage: {
      getDirectory: async () => ({ getDirectoryHandle: async () => folder }),
    },
    locks: {
      async request(
        name: string,
        options: LockOptions,
        task: LockGrantedCallback<unknown>,
      ) {
        if (options.ifAvailable && locks.has(name)) return task(null);
        locks.add(name);
        try {
          return await task({ name, mode: options.mode ?? "exclusive" });
        } finally {
          locks.delete(name);
        }
      },
    },
  });
  return { files, folder, locks, positions, events };
}
afterEach(() => vi.unstubAllGlobals());

async function startOutput(
  limit = 512 * 1024 * 1024,
  signal = new AbortController().signal,
) {
  const storage = (await createOpfsOutput(signal, limit))!;
  const output = new Output({
    format: new Mp4OutputFormat({ fastStart: false }),
    target: storage.target,
  });
  const track = new EncodedAudioPacketSource("aac");
  output.addAudioTrack(track);
  await output.start();
  let index = 0;
  const packet = (data = new Uint8Array([1, 2, 3, 4])) =>
    track.add(
      new EncodedPacket(data, "key", (index++ * 1024) / 48000, 1024 / 48000),
      {
        decoderConfig: {
          codec: "mp4a.40.2",
          numberOfChannels: 2,
          sampleRate: 48000,
          description: new Uint8Array([0x11, 0x90]),
        },
      },
    );
  return { storage, output, packet };
}

it("persists ordered MP4 writes and rewrites mdat before closing", async () => {
  const { positions, events, files } = mockStorage();
  const { storage, output, packet } = await startOutput();
  for (let i = 0; i < 80; i++) await packet();
  await output.finalize();
  const { blob, opfs } = await storage.finish();
  expect(events.at(-1)).toBe("close");
  expect(positions[0]).toBe(0);
  expect(positions.slice(0, 3)).toEqual(
    [...positions.slice(0, 3)].sort((a, b) => a - b),
  );
  expect(
    positions.some((position, index) => position < positions[index - 1]),
  ).toBe(true);
  const content = new Uint8Array(await blob.arrayBuffer());
  const mdat = Buffer.from(content).indexOf("mdat");
  expect(mdat).toBeGreaterThan(4);
  expect(new DataView(content.buffer).getUint32(mdat - 4)).toBeGreaterThan(8);
  await collectOpfsOutputs(async () => false);
  expect(files.has(opfs.name)).toBe(true);
  expect(await blob.arrayBuffer()).toEqual(
    await (await readOpfsOutput(opfs)).arrayBuffer(),
  );
});

it("backpressures a slow disk and waits for active writes before cancellation removes the file", async () => {
  const gate = Promise.withResolvers<void>();
  const { events, positions, files } = mockStorage({
    write: () => gate.promise,
  });
  const controller = new AbortController();
  const { storage, output, packet } = await startOutput(
    undefined,
    controller.signal,
  );
  const encoding = (async () => {
    for (let i = 0; i < 80; i++) await packet();
  })();
  const settled = vi.fn();
  void encoding.then(settled, settled);
  await new Promise((resolve) => setImmediate(resolve));
  expect(positions).toEqual([0]);
  expect(storage.peakPendingBytes).toBeGreaterThan(0);
  expect(settled).not.toHaveBeenCalled();
  controller.abort();
  const stopping = storage.stopWriting();
  const cancelling = output.cancel().catch(() => {});
  expect(files.size).toBe(1);
  gate.resolve();
  await Promise.allSettled([encoding, stopping, cancelling]);
  await storage.discard();
  expect(events).toEqual(["write", "abort", "remove"]);
  expect(files.size).toBe(0);
});

it.each([
  [
    "quota",
    {
      write: async () => {
        throw new DOMException("", "QuotaExceededError");
      },
    },
    /保存容量/,
  ],
  [
    "write",
    {
      write: async () => {
        throw Error("disk failure");
      },
    },
    /書き込めません/,
  ],
  [
    "close",
    {
      close: async () => {
        throw Error("close failure");
      },
    },
    /確定できません/,
  ],
  ["queue capacity", {}, /キューの保存容量/],
] as const)(
  "rejects %s and discards the unpublishable output",
  async (kind, options, message) => {
    const { files } = mockStorage(options);
    const limit = kind === "queue capacity" ? 64 : undefined;
    const { storage, output, packet } = await startOutput(limit);
    await expect(
      (async () => {
        await packet();
        await output.finalize();
      })(),
    ).rejects.toThrow(message);
    await expect(storage.finish()).rejects.toThrow("完了していません");
    await storage.discard();
    expect(files.size).toBe(0);
  },
);

it("rejects oversized writes before enqueuing their data", async () => {
  const { files } = mockStorage();
  const { storage, output, packet } = await startOutput();
  await expect(
    (async () => {
      await packet(new Uint8Array(16 * 1024 * 1024 + 1));
      await output.finalize();
    })(),
  ).rejects.toThrow("未処理書き込み容量");
  expect(storage.peakPendingBytes).toBeLessThan(1024);
  await storage.discard();
  expect(files.size).toBe(0);
});

it("removes an empty file on create failure and permits RAM when OPFS is unsupported", async () => {
  const { files } = mockStorage({
    create: () => {
      throw Error("create failed");
    },
  });
  const signal = new AbortController().signal;
  await expect(createOpfsOutput(signal, 1024)).rejects.toThrow(
    "作成できません",
  );
  expect(files.size).toBe(0);
  vi.stubGlobal("FileSystemFileHandle", undefined);
  await expect(createOpfsOutput(signal, 1024)).resolves.toBeUndefined();
});

it.each(["UnknownError", "NotAllowedError", "SecurityError"])(
  "falls back before generation if the origin cannot open its OPFS root (%s)",
  async (name) => {
    const { files } = mockStorage();
    vi.spyOn(navigator.storage, "getDirectory").mockRejectedValue(
      new DOMException("", name),
    );
    await expect(
      createOpfsOutput(new AbortController().signal, 1024),
    ).resolves.toBeUndefined();
    expect(files.size).toBe(0);
  },
);

it("restores a file reference after reload and only collects unpinned orphan outputs", async () => {
  vi.resetModules();
  vi.stubGlobal("indexedDB", new IDBFactory());
  const { files, locks, folder } = mockStorage();
  const { storage, output, packet } = await startOutput();
  await packet();
  await output.finalize();
  const result = await storage.finish();
  const store = await import("../../src/services/video/recovery-store");
  await store.saveExportEntries([
    {
      id: "saved-job",
      state: "completed",
      progress: 1,
      rest: false,
      message: "",
      filename: "All Versions.mp4",
      result: { ...result, filename: "All Versions.mp4" },
    },
  ]);
  // Simulate page teardown releasing the Web Locks. The job row remains durable.
  locks.clear();
  const orphan = crypto.randomUUID() + ".mp4";
  await folder.getFileHandle(orphan, { create: true });
  await folder.getFileHandle("user-video.mp4", { create: true });
  await store.collectOrphanedExportOutputs();
  expect([...files.keys()]).toEqual([result.opfs.name, "user-video.mp4"]);
  const [restored] = await store.loadExportEntries();
  expect(restored.result?.blob).toBeInstanceOf(File);
  expect(restored.result?.opfs).toEqual(result.opfs);
  expect(await restored.result?.blob.arrayBuffer()).toEqual(
    await result.blob.arrayBuffer(),
  );
  await store.saveExportEntries([]);
  await store.collectOrphanedExportOutputs();
  expect(files.has(result.opfs.name)).toBe(true);
  locks.clear();
  await store.collectOrphanedExportOutputs();
  expect([...files.keys()]).toEqual(["user-video.mp4"]);
});

it("does not remove a file or publish it when cancellation overlaps native close", async () => {
  const entered = Promise.withResolvers<void>();
  const closing = Promise.withResolvers<void>();
  const { files, events } = mockStorage({
    close: () => {
      entered.resolve();
      return closing.promise;
    },
  });
  const controller = new AbortController();
  const { storage, output, packet } = await startOutput(
    undefined,
    controller.signal,
  );
  await packet();
  const finalize = output.finalize();
  await entered.promise;

  const reason = Error("cancel during close");
  controller.abort(reason);
  const discard = storage.discard();
  await collectOpfsOutputs(async () => false);
  expect(files.size).toBe(1);
  expect(events).not.toContain("remove");
  closing.resolve();
  await Promise.all([finalize, discard]);

  await expect(storage.finish()).rejects.toBe(reason);
  expect(events.slice(-2)).toEqual(["close", "remove"]);
  expect(files.size).toBe(0);
});
