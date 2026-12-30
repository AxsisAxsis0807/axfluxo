import type { StreamTargetChunk } from "mediabunny";

const directoryName = "axfluxo-video-outputs-v1";
const outputName = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.mp4$/;
const maxPendingBytes = 16 * 1024 * 1024;

export type OpfsOutputReference = { name: string; size: number };

async function directory(create = false) {
  if (
    typeof navigator === "undefined" ||
    !navigator.storage?.getDirectory ||
    !navigator.locks?.request
  )
    return;
  let root: FileSystemDirectoryHandle;
  try {
    root = await navigator.storage.getDirectory();
  } catch (error) {
    // WebKit can expose the API while denying the origin access to its root.
    if (
      error instanceof DOMException &&
      [
        "UnknownError",
        "NotAllowedError",
        "SecurityError",
        "NotSupportedError",
      ].includes(error.name)
    )
      return;
    throw error;
  }
  try {
    return await root.getDirectoryHandle(directoryName, { create });
  } catch (error) {
    if (
      error instanceof DOMException &&
      (error.name === "NotSupportedError" ||
        (!create && error.name === "NotFoundError"))
    )
      return;
    throw error;
  }
}

function lockName(name: string) {
  return directoryName + ":" + name;
}

// A File snapshot and its object URLs need the underlying file for their
// lifetime. Completed outputs pin the name until retirement or page exit.
async function pin(name: string) {
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  return new Promise<() => Promise<void>>((resolve, reject) => {
    const request = navigator.locks.request(
      lockName(name),
      { mode: "shared" },
      () => {
        resolve(async () => {
          release();
          await request;
        });
        return held;
      },
    );
    void request.catch(reject);
  });
}

// The recovery row and any object URLs have independent lifetimes. Release
// this page's shared lock only after a durable removal and the last URL revoke.
const outputPins = new WeakMap<
  Blob,
  {
    release: () => Promise<void>;
    users: number;
    retired?: () => void;
    retirement?: Promise<void>;
  }
>();

export function retainOpfsOutputUrl(blob: Blob) {
  const pin = outputPins.get(blob);
  if (!pin) return;
  pin.users++;
  return () => {
    pin.users--;
    if (!pin.users) pin.retired?.();
  };
}

export function releaseSavedOpfsOutput(blob: Blob) {
  const pin = outputPins.get(blob);
  if (!pin) return Promise.resolve();
  return (pin.retirement ??= new Promise<void>((resolve) => {
    pin.retired = () => {
      outputPins.delete(blob);
      resolve(pin.release());
    };
    if (!pin.users) pin.retired();
  }));
}

export async function readOpfsOutput(
  reference: OpfsOutputReference,
  signal?: AbortSignal,
) {
  if (!outputName.test(reference.name))
    throw Error("完成動画の保存先が不正です。");
  signal?.throwIfAborted();
  const folder = await directory();
  signal?.throwIfAborted();
  if (!folder) throw Error("完成動画の端末内保存領域を開けません。");
  const release = await pin(reference.name);
  try {
    // The shared lock is held, but the File is not published yet. Abort or a
    // size/read failure must drop this attempt's lock without deleting the file.
    signal?.throwIfAborted();
    const file = await (await folder.getFileHandle(reference.name)).getFile();
    signal?.throwIfAborted();
    if (!file.size || file.size !== reference.size)
      throw Error(
        "完成動画のファイルサイズが一致しません。データは保持しました。",
      );
    outputPins.set(file, { release, users: 0 });
    return file;
  } catch (error) {
    await release();
    throw error;
  }
}

export async function collectOpfsOutputs(
  isReferenced: (name: string) => Promise<boolean>,
) {
  const folder = await directory();
  if (!folder) return;
  // Directory iteration is supported by OPFS but omitted from some DOM typings.
  const files = folder as FileSystemDirectoryHandle & {
    values(): AsyncIterable<FileSystemHandle>;
  };
  if (!files.values) return;
  for await (const file of files.values()) {
    if (file.kind !== "file" || !outputName.test(file.name)) continue;
    await navigator.locks.request(
      lockName(file.name),
      { ifAvailable: true },
      async (lock) => {
        // Check durable roots under the lock so a concurrent publisher or reader
        // cannot race enumeration and removal.
        if (lock && !(await isReferenced(file.name))) {
          try {
            await folder.removeEntry(file.name);
          } catch (error) {
            if (!(
              error instanceof DOMException && error.name === "NotFoundError"
            ))
              throw error;
          }
        }
      },
    );
  }
}

export async function createOpfsOutput(
  signal: AbortSignal,
  limit: number,
  onUnavailable?: (reason: "missing-api" | "storage-unavailable") => void,
) {
  let folder: FileSystemDirectoryHandle | undefined;
  let name: string | undefined;
  let release: (() => Promise<void>) | undefined;
  let native: FileSystemWritableFileStream | undefined;
  try {
    signal.throwIfAborted();
    // Safari versions without a writable file stream retain the RAM path.
    if (
      typeof FileSystemFileHandle === "undefined" ||
      !FileSystemFileHandle.prototype.createWritable ||
      !navigator.storage?.getDirectory ||
      !navigator.locks?.request
    ) {
      onUnavailable?.("missing-api");
      return;
    }
    folder = await directory(true);
    if (!folder) {
      onUnavailable?.("storage-unavailable");
      return;
    }
    name = crypto.randomUUID() + ".mp4";
    release = await pin(name);
    const file = await folder.getFileHandle(name, { create: true });
    signal.throwIfAborted();
    native = await file.createWritable();
    signal.throwIfAborted();
    const { StreamTarget } = await import("mediabunny");
    signal.throwIfAborted();
    const writable = native;
    const id = name;
    const parent = folder;
    const unpin = release;
    let bytes = 0;
    let pendingBytes = 0;
    let peakPendingBytes = 0;
    let closed = false;
    let discarded: Promise<void> | undefined;
    const stop = new AbortController();
    const check = () => {
      signal.throwIfAborted();
      stop.signal.throwIfAborted();
    };
    const abort = () => {
      stop.abort();
      // Abort the underlying stream even when StreamTarget.cancel closes its
      // wrapper. The native abort settles any in-flight write before removal.
      return writable.abort(stop.signal.reason).catch(() => {});
    };
    let stopping: Promise<void> | undefined;
    const stopWriting = () => (stopping ??= abort());
    const target = new StreamTarget(
      new WritableStream<StreamTargetChunk>(
        {
          async write({ position, data }) {
            try {
              check();
              const end = position + data.byteLength;
              if (
                !Number.isSafeInteger(end) ||
                !Number.isSafeInteger(position) ||
                position < 0 ||
                position > bytes
              )
                throw Error("MP4の書き込み位置が不正です。");
              if (end > limit)
                throw Error("完成動画が書き出しキューの保存容量を超えました。");
              try {
                await writable.write({ type: "write", position, data });
              } catch (error) {
                throw outputError(error, "MP4を端末内に書き込めません。");
              }
              bytes = Math.max(bytes, end);
              check();
            } finally {
              pendingBytes -= data.byteLength;
            }
          },
          async close() {
            check();
            try {
              await writable.close();
              closed = true;
            } catch (error) {
              throw outputError(error, "MP4の端末内保存を確定できません。");
            }
          },
        },
        {
          // Any nonempty write blocks the next flush until this write settles.
          // The size callback also rejects a single oversized muxer flush.
          highWaterMark: 1,
          size({ data }) {
            if (pendingBytes + data.byteLength > maxPendingBytes)
              throw Error("端末内保存の未処理書き込み容量を超えました。");
            pendingBytes += data.byteLength;
            peakPendingBytes = Math.max(peakPendingBytes, pendingBytes);
            return Math.max(1, data.byteLength);
          },
        },
      ),
    );
    return {
      target,
      get bytes() {
        return bytes;
      },
      get peakPendingBytes() {
        return peakPendingBytes;
      },
      stopWriting,
      async finish() {
        check();
        if (!closed) throw Error("MP4の端末内保存が完了していません。");
        const blob = await file.getFile();
        check();
        if (!bytes || blob.size !== bytes)
          throw Error("完成MP4のファイルサイズが一致しません。");
        outputPins.set(blob, { release: unpin, users: 0 });
        return { blob, opfs: { name: id, size: bytes } };
      },
      async discard() {
        // One settlement for every caller. Abort in-flight writes first, and
        // ignore a file that is already gone, so cleanup can run twice.
        return discarded ??= (async () => {
          try {
            await stopWriting();
            try {
              await parent.removeEntry(id);
            } catch (error) {
              if (!(
                error instanceof DOMException && error.name === "NotFoundError"
              ))
                throw error;
            }
          } finally {
            await unpin();
          }
        })();
      },
    };
  } catch (error) {
    try {
      await native?.abort().catch(() => {});
      if (folder && name && release)
        await folder.removeEntry(name).catch(() => {});
    } finally {
      await release?.();
    }
    signal.throwIfAborted();
    if (error instanceof DOMException && error.name === "NotSupportedError") {
      onUnavailable?.("storage-unavailable");
      return;
    }
    throw outputError(error, "MP4の端末内保存ファイルを作成できません。");
  }
}

function outputError(error: unknown, message: string) {
  return new Error(
    error instanceof DOMException && error.name === "QuotaExceededError"
      ? "端末の保存容量が不足しています。"
      : message,
    { cause: error },
  );
}
