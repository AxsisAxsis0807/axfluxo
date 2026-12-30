import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { StreamTargetChunk } from "mediabunny";

const control = vi.hoisted(() => ({
  mode: "",
  controller: null as AbortController | null,
}));

vi.mock("mediabunny", async (importOriginal) => {
  const actual = await importOriginal<typeof import("mediabunny")>();
  class Packet {
    data = new Uint8Array([1, 2, 3, 4]);
    constructor(
      readonly timestamp: number,
      readonly duration: number,
    ) {}
    clone(over: { timestamp?: number; duration?: number } = {}) {
      return new Packet(
        over.timestamp ?? this.timestamp,
        over.duration ?? this.duration,
      );
    }
  }
  class Input {
    async getPrimaryAudioTrack() {
      return {};
    }
    dispose() {}
  }
  class VideoSample {
    timestamp: number;
    duration: number;
    constructor(
      _source: unknown,
      init: { timestamp: number; duration: number },
    ) {
      this.timestamp = init.timestamp;
      this.duration = init.duration;
    }
    close() {}
  }
  class AudioSample {
    timestamp: number;
    numberOfFrames: number;
    constructor(init: {
      data: Float32Array;
      numberOfChannels: number;
      timestamp: number;
    }) {
      this.timestamp = init.timestamp;
      this.numberOfFrames = init.data.length / init.numberOfChannels;
    }
    close() {}
    copyTo() {}
  }
  class VideoSampleSource {
    constructor(
      readonly config: {
        onEncodedPacket?: (packet: Packet) => void;
      },
    ) {
      if (control.mode === "video") throw new Error("video-encoder-init");
      if (control.mode === "abort")
        control.controller?.abort(new Error("init-cancel"));
    }
    async add(sample: VideoSample) {
      this.config.onEncodedPacket?.(
        new Packet(sample.timestamp, sample.duration),
      );
    }
    close() {}
  }
  class AudioSampleSource {
    constructor(
      readonly config: {
        onEncodedPacket?: (
          packet: Packet,
          metadata: { decoderConfig: { description: Uint8Array } },
        ) => void;
      },
    ) {
      if (control.mode === "audio") throw new Error("audio-encoder-init");
    }
    async add(sample: AudioSample) {
      this.config.onEncodedPacket?.(
        new Packet(sample.timestamp, sample.numberOfFrames / 48_000),
        { decoderConfig: { description: new Uint8Array([0x11, 0x90]) } },
      );
    }
  }
  class EncodedAudioPacketSource {
    constructor(readonly codec: string) {}
    async add() {}
    close() {}
  }
  class Output {
    state: "pending" | "started" | "canceled" | "finalized" = "pending";
    constructor(
      readonly options: {
        target: {
          _start?: () => void;
          _write?: (data: Uint8Array, position: number) => void;
          _flush?: () => Promise<void>;
          _finalize?: () => Promise<void>;
        };
      },
    ) {
      if (control.mode === "output" && options.target._start)
        throw new Error("output-init");
    }
    addVideoTrack() {
      if (control.mode === "video-track") throw new Error("video-track");
    }
    addAudioTrack() {
      if (control.mode === "audio-track" && this.options.target._start)
        throw new Error("audio-track");
    }
    async start() {
      this.state = "started";
      await this.options.target._start?.();
    }
    async finalize() {
      if (this.options.target._write && this.options.target._flush) {
        this.options.target._write(new Uint8Array([9, 8, 7, 6]), 0);
        await this.options.target._flush();
      }
      await this.options.target._finalize?.();
      this.state = "finalized";
    }
    async cancel() {
      if (this.state === "canceled" || this.state === "finalized") return;
      this.state = "canceled";
    }
  }
  return {
    ...actual,
    canEncodeAudio: async () => true,
    canEncodeVideo: async () => true,
    Input: Input as unknown as typeof actual.Input,
    BlobSource: class {} as unknown as typeof actual.BlobSource,
    VideoSample: VideoSample as unknown as typeof actual.VideoSample,
    AudioSample: AudioSample as unknown as typeof actual.AudioSample,
    VideoSampleSource:
      VideoSampleSource as unknown as typeof actual.VideoSampleSource,
    AudioSampleSource:
      AudioSampleSource as unknown as typeof actual.AudioSampleSource,
    EncodedAudioPacketSource:
      EncodedAudioPacketSource as unknown as typeof actual.EncodedAudioPacketSource,
    Output: Output as unknown as typeof actual.Output,
  };
});

vi.mock(
  "../../src/services/video/local-timed-audio",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("../../src/services/video/local-timed-audio")
      >();
    return {
      ...actual,
      inspectTimedAudio: async () => ({
        rate: 48_000,
        channels: 2,
        first: 0,
        limit: 800,
        decodedEnd: 800,
        decoder: "webaudio" as const,
      }),
      timedAudio: async function* () {
        const { AudioSample } = await import("mediabunny");
        yield new AudioSample({
          data: new Float32Array(800 * 2),
          format: "f32",
          numberOfChannels: 2,
          sampleRate: 48_000,
          timestamp: 0,
        });
      },
    };
  },
);

vi.mock("../../src/services/video/local-timed-aac", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../../src/services/video/local-timed-aac")
    >();
  return { ...actual, aacPacketStartSample: async () => 0 };
});

vi.mock("../../src/services/video/local-output", () => ({
  validateLocalOutput: vi.fn(async () => {}),
}));

import { createOpfsOutput } from "../../src/services/video/opfs-output";
import { encodeTimedLocal } from "../../src/services/video/local-timed-encode";

let abortHold: Promise<void> | undefined;
let closeHold: Promise<void> | undefined;
let files: Map<string, { name: string }>;
let locks: Set<string>;
let events: string[];
let canvas: { width: number; height: number; getContext: () => object };

function mockStorage() {
  files = new Map();
  locks = new Set();
  events = [];
  class MockFile {
    readonly kind = "file";
    bytes = new Uint8Array(0);
    constructor(readonly name: string) {}
    async getFile() {
      return new File([this.bytes], this.name, { type: "video/mp4" });
    }
    createWritable() {
      const writer = new WritableStream<StreamTargetChunk>({
        write: async ({ position, data }) => {
          events.push("write");
          const end = position + data.byteLength;
          if (end > this.bytes.length) {
            const next = new Uint8Array(end);
            next.set(this.bytes);
            this.bytes = next;
          }
          this.bytes.set(data, position);
        },
        close: async () => {
          events.push("close-start");
          if (closeHold) await closeHold;
          events.push("close");
        },
        abort: () => {
          events.push("abort");
          return abortHold;
        },
      }).getWriter();
      return {
        write: (chunk: StreamTargetChunk) => writer.write(chunk),
        close: () => writer.close(),
        abort: (reason?: unknown) => writer.abort(reason),
      };
    }
  }
  const folder = {
    async getFileHandle(name: string, options?: { create?: boolean }) {
      if (options?.create) files.set(name, new MockFile(name));
      const file = files.get(name);
      if (!file) throw new DOMException("", "NotFoundError");
      return file;
    },
    async removeEntry(name: string) {
      events.push("remove:" + name);
      if (!files.has(name)) throw new DOMException("", "NotFoundError");
      files.delete(name);
    },
  };
  vi.stubGlobal("FileSystemFileHandle", MockFile);
  vi.stubGlobal("navigator", {
    storage: {
      getDirectory: async () => ({
        getDirectoryHandle: async () => folder,
      }),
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
}

function installDocument() {
  canvas = {
    width: 16,
    height: 16,
    getContext: () => ({}),
  };
  vi.stubGlobal("document", {
    visibilityState: "visible",
    createElement: (tag: string) => (tag === "canvas" ? canvas : { style: {} }),
  });
}

beforeEach(() => {
  control.mode = "";
  control.controller = null;
  abortHold = undefined;
  closeHold = undefined;
  mockStorage();
  installDocument();
});
afterEach(() => vi.unstubAllGlobals());

function job() {
  return {
    filename: "All Versions.mp4",
    width: 16,
    height: 16,
    pieces: [
      {
        file: new File([new Uint8Array([1])], "piece.mp3"),
        url: async () => "https://source.test/piece.mp3",
        start: 0,
        end: 800 / 48_000,
      },
    ],
    draw: vi.fn(),
  };
}

function run(opfs = true) {
  const controller = new AbortController();
  control.controller = controller;
  const pending = encodeTimedLocal(
    job(),
    controller.signal,
    vi.fn(),
    vi.fn(),
    () => undefined,
    opfs ? 256 * 1024 * 1024 : undefined,
  );
  return { controller, pending };
}

async function expectCleanup(mode: string, message: string) {
  control.mode = mode;
  const { pending } = run();
  await expect(pending).rejects.toThrow(message);
  expect(files.size).toBe(0);
  expect(locks.size).toBe(0);
  expect(canvas.width).toBe(0);
  expect(canvas.height).toBe(0);
}

it("drops the unfinished OPFS file when output setup fails immediately", async () => {
  await expectCleanup("output", "output-init");
  expect(events.some((event) => event.startsWith("remove:"))).toBe(true);
});

it("drops the unfinished OPFS file when the video encoder fails to initialize", async () => {
  await expectCleanup("video", "video-encoder-init");
});

it("drops the unfinished OPFS file when the audio encoder fails to initialize", async () => {
  await expectCleanup("audio", "audio-encoder-init");
});

it.each(["video-track", "audio-track"])(
  "drops the unfinished OPFS file when adding the %s fails",
  async (mode) => {
    await expectCleanup(mode, mode);
  },
);

it("cleans up when initialization is cancelled", async () => {
  await expectCleanup("abort", "init-cancel");
});

it("does not delete the file until the in-flight writer abort settles", async () => {
  let release!: () => void;
  abortHold = new Promise<void>((resolve) => {
    release = resolve;
  });
  control.mode = "video";
  const { pending } = run();
  await vi.waitFor(() => expect(events).toContain("abort"));
  expect(events.some((event) => event.startsWith("remove:"))).toBe(false);
  expect(files.size).toBe(1);
  release();
  await expect(pending).rejects.toThrow("video-encoder-init");
  expect(files.size).toBe(0);
  expect(locks.size).toBe(0);
});

it("does not delete the file while native close is still running", async () => {
  let release!: () => void;
  closeHold = new Promise<void>((resolve) => {
    release = resolve;
  });
  const { controller, pending } = run();
  await vi.waitFor(() => expect(events).toContain("close-start"));
  expect(files.size).toBe(1);
  controller.abort(new Error("cancel-during-close"));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(events.some((event) => event.startsWith("remove:"))).toBe(false);
  expect(files.size).toBe(1);
  release();
  await expect(pending).rejects.toThrow("cancel-during-close");
  const closed = events.indexOf("close");
  const removed = events.findIndex((event) => event.startsWith("remove:"));
  expect(closed).toBeGreaterThanOrEqual(0);
  expect(removed).toBeGreaterThan(closed);
  expect(files.size).toBe(0);
  expect(locks.size).toBe(0);
});

it("can retry after an initialization failure without a leftover lock or file", async () => {
  await expectCleanup("video", "video-encoder-init");
  await expectCleanup("audio", "audio-encoder-init");
});

it("keeps a completed OPFS file and its lock when a later attempt fails", async () => {
  const { pending } = run();
  const saved = await pending;
  expect(saved.opfs?.name).toMatch(/\.mp4$/);
  expect(saved.blob.size).toBe(4);
  expect(files.has(saved.opfs!.name)).toBe(true);
  expect(locks.size).toBe(1);
  const kept = saved.opfs!.name;
  control.mode = "output";
  await expect(run().pending).rejects.toThrow("output-init");
  expect([...files.keys()]).toEqual([kept]);
  expect(locks.size).toBe(1);
});

it("keeps the RAM path free of OPFS files when setup fails or completes", async () => {
  control.mode = "video";
  await expect(run(false).pending).rejects.toThrow("video-encoder-init");
  expect(files.size).toBe(0);
  expect(locks.size).toBe(0);
  expect(canvas.width).toBe(0);
  control.mode = "";
  const saved = await run(false).pending;
  expect(saved.opfs).toBeUndefined();
  expect(saved.blob.size).toBe(4);
  expect(files.size).toBe(0);
  expect(locks.size).toBe(0);
});

it("releases the OPFS writer and lock once when discard runs twice", async () => {
  const storage = (await createOpfsOutput(new AbortController().signal, 1024))!;
  await storage.discard();
  await storage.discard();
  expect(files.size).toBe(0);
  expect(locks.size).toBe(0);
  expect(events.filter((event) => event.startsWith("remove:"))).toHaveLength(1);
});
