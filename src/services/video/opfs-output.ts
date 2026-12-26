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
// lifetime. Completed outputs pin the name until this document is discarded.
async function pin(name: string) {
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  return new Promise<() => void>((resolve, reject) => {
    void navigator.locks
      .request(lockName(name), { mode: "shared" }, () => {
        resolve(release);
        return held;
      })
      .catch(reject);
  });
}

export async function readOpfsOutput(reference: OpfsOutputReference) {
  if (!outputName.test(reference.name))
    throw Error("完成動画の保存先が不正です。");
  const folder = await directory();
  if (!folder) throw Error("完成動画の端末内保存領域を開けません。");
  const release = await pin(reference.name);
  try {
    const file = await (await folder.getFileHandle(reference.name)).getFile();
    if (!file.size || file.size !== reference.size)
      throw Error(
        "完成動画のファイルサイズが一致しません。データは保持しました。",
      );
    return file;
  } catch (error) {
    release();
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

export async function createOpfsOutput(signal: AbortSignal, limit: number) {
  let folder: FileSystemDirectoryHandle | undefined;
  let name: string | undefined;
  let release: (() => void) | undefined;
  let native: FileSystemWritableFileStream | undefined;
  try {
    signal.throwIfAborted();
    // Safari versions without a writable file stream retain the RAM path.
    if (
      typeof FileSystemFileHandle === "undefined" ||
      !FileSystemFileHandle.prototype.createWritable
    )
      return;
    folder = await directory(true);
    if (!folder) return;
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
        return { blob, opfs: { name: id, size: bytes } };
      },
      async discard() {
        try {
          await stopWriting();
          await parent.removeEntry(id);
        } finally {
          unpin();
        }
      },
    };
  } catch (error) {
    try {
      await native?.abort().catch(() => {});
      if (folder && name && release)
        await folder.removeEntry(name).catch(() => {});
    } finally {
      release?.();
    }
    signal.throwIfAborted();
    if (error instanceof DOMException && error.name === "NotSupportedError")
      return;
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
