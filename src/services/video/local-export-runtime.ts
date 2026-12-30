import { setEncodeReport } from "./local-encode-diagnostics";
import { releaseSavedOpfsOutput } from "./opfs-output";
import { ExportQueue, type ExportEntry } from "./export-queue";
import { encodeLocal, TIMED_MP4_UNAVAILABLE, usesTimedLocalEncoding } from "./local-encode";
import type { RecoverableLocalJob } from "./cloud-local-job";
import { isUnlocked } from "../developer/local-lock";
let audio: AudioContext | undefined;
const budget = { processing: 0 };
/** Call synchronously from a tap to unlock Web Audio on Safari. */
export function allowExportAudio(): Promise<void> {
  try {
    if (typeof AudioContext === "undefined")
      return Promise.reject(
        Error("このブラウザーは音声処理に対応していません。"),
      );
    audio ??= new AudioContext();
    return audio.resume();
  } catch (error) {
    return Promise.reject(error);
  }
}
export const localExportQueue = new ExportQueue(
  async (job, signal, rest, update, remainingOutputBytes) => {
    if (!isUnlocked(sessionStorage)) {
      localExportQueue.pause();
      throw Error("簡易ロックを解除して再試行してください。");
    }
    await flushExportRecovery();
    signal.throwIfAborted();
    if (job.needsCloudRebuild) {
      update(0, "クラウド素材の設定を復旧しています…");
      const { rebuildCloudLocalJob } = await import("./cloud-local-job");
      job = await rebuildCloudLocalJob(job);
      signal.throwIfAborted();
    }
    const urls: string[] = [];
    try {
      const legacyRecorder = !usesTimedLocalEncoding(job);
      if (job.requireTimedMp4 && legacyRecorder) {
        setEncodeReport({ route: "WebCodecs", state: "failed", stage: "api-check", failure: "APIが非対応" });
        throw Error(TIMED_MP4_UNAVAILABLE);
      }
      if (legacyRecorder) audio ??= new AudioContext();
      if (legacyRecorder && audio?.state !== "running") {
        update(0, "音声処理を許可してください");
        // Automatic processing continues once the explicit Safari activation is given.
        await new Promise<void>((resolve, reject) => {
          const cleanup = () => {
            audio?.removeEventListener("statechange", check);
            signal.removeEventListener("abort", abort);
          };
          const check = () => {
            if (audio?.state === "running") {
              cleanup();
              resolve();
            }
          };
          const abort = () => {
            cleanup();
            reject(signal.reason);
          };
          audio!.addEventListener("statechange", check);
          signal.addEventListener("abort", abort, { once: true });
          check();
        });
      }
      signal.throwIfAborted();
      if (persistenceEnabled) await renewRecoveryLease();
      const owned = {
        ...job,
        pieces: job.pieces.map((p) => {
          if (!p.file) return p;
          const url = URL.createObjectURL(p.file);
          urls.push(url);
          return { ...p, url: async () => url };
        }),
      };
      let message = "端末内で処理中",
        progress = 0,
        lastUpdate = 0;
      const opfsLimit = persistenceEnabled &&
        (job.recovery?.project.mode === "all-versions" || job.cloudRecovery?.kind === "all-versions")
        ? remainingOutputBytes : undefined;
      const result = await encodeLocal(
        owned,
        audio,
        signal,
        rest,
        budget,
        (value) => {
          const changed = message !== value;
          message = value;
          const now = performance.now();
          if (changed || now - lastUpdate >= 100) {
            lastUpdate = now;
            update(progress, message);
          }
        },
        (value) => {
          progress = value;
        },
        opfsLimit,
      );
      try {
        if (persistenceEnabled) await renewRecoveryLease();
        signal.throwIfAborted();
        return result;
      } catch (error) {
        await result.discard?.().catch(() => {});
        throw error;
      }
    } finally {
      urls.forEach(URL.revokeObjectURL);
    }
  },
  12,
  512 * 1024 * 1024,
  256 * 1024 * 1024,
);
// Release idle audio only after the slot's cleanup and the whole drain finish.
export function releaseIdleExportAudio() {
  queueMicrotask(() => {
    const state = localExportQueue.getSnapshot();
    if (
      !localExportQueue.isRunning() &&
      (state.paused ||
        !state.entries.some((e) =>
          ["queued", "preparing", "rendering"].includes(e.state),
        )) &&
      audio
    ) {
      const idle = audio;
      audio = undefined;
      void idle.close().catch(() => {});
    }
  });
}
localExportQueue.subscribe(releaseIdleExportAudio);

// The queue owns storage initialization and the lease independently of editor mounts.
let initialized: Promise<void> | undefined;
let restored = false;
let persistenceTail = Promise.resolve();
let persistenceEnabled = false;
let lastPublishedEntries: ExportEntry[] = [];
let recoveryFailure = "";
let pausedBeforePersistenceFailure = false;
const recoveryListeners = new Set<() => void>();
export const subscribeRecovery = (listener: () => void) => {
  recoveryListeners.add(listener);
  return () => {
    recoveryListeners.delete(listener);
  };
};
export const getRecoveryError = () => recoveryFailure;
let restoredOutputs = 0;
export const getRestoredOutputCount = () => restoredOutputs;
function setRecoveryError(message: string) {
  recoveryFailure = message;
  recoveryListeners.forEach((listener) => listener());
}
function stopPersistence(error: unknown) {
  if (!persistenceEnabled) return;
  persistenceEnabled = false;
  pausedBeforePersistenceFailure = localExportQueue.getSnapshot().paused;
  setRecoveryError(recoveryMessage(error));
  localExportQueue.pause(true);
}
export function flushExportRecovery() {
  return persistenceTail;
}

const RECOVERY_TIMEOUT_MS = 90_000;
const RECOVERY_TIMEOUT_MESSAGE =
  "書き出しデータの復旧が応答していません。保存済みデータは削除していません。";
type RecoveryAttempt = { controller: AbortController };
let activeRecovery: RecoveryAttempt | undefined;

function releaseUnownedEntries(entries: readonly ExportEntry[]) {
  return Promise.all(
    entries.map((entry) =>
      entry.result?.blob
        ? releaseSavedOpfsOutput(entry.result.blob)
        : Promise.resolve(),
    ),
  );
}

function initializeExportRecovery() {
  if (initialized) return initialized;
  const attempt: RecoveryAttempt = { controller: new AbortController() };
  const signal = attempt.controller.signal;
  activeRecovery = attempt;
  const superseded = () => activeRecovery !== attempt || signal.aborted;
  let handedOff = false;
  let pendingEntries: ExportEntry[] | undefined;
  const work = (async () => {
    const timer = setTimeout(() => {
      if (activeRecovery === attempt)
        attempt.controller.abort(Error(RECOVERY_TIMEOUT_MESSAGE));
    }, RECOVERY_TIMEOUT_MS);
    try {
      await acquireStartupRecoveryLease(signal, () => {});
      pendingEntries = await loadExportEntries(signal);
      // Ownership stays with this attempt until restore. A timed-out or
      // replaced attempt must not publish into a newer queue.
      if (!pendingEntries || superseded())
        throw signal.reason ?? Error(RECOVERY_TIMEOUT_MESSAGE);
      void collectOrphanedExportOutputs().catch(reportCollectionFailure);
      if (superseded()) throw signal.reason ?? Error(RECOVERY_TIMEOUT_MESSAGE);
      const wasPaused = localExportQueue.getSnapshot().paused;
      if (superseded()) throw signal.reason ?? Error(RECOVERY_TIMEOUT_MESSAGE);
      const entries = pendingEntries;
      localExportQueue.restore(entries);
      handedOff = true;
      pendingEntries = undefined;
      restoredOutputs = entries.filter((entry) => entry.result).length;
      // Restoring existing rows is a read of the queue. A pause/resume that
      // leaves all rows intact does not need an IDB write or asset collection.
      lastPublishedEntries = [...entries];
      restored = true;
      persistenceEnabled = true;
      setRecoveryError("");
      if (!wasPaused) localExportQueue.resume();
    } finally {
      clearTimeout(timer);
      if (!handedOff && pendingEntries) {
        const abandoned = pendingEntries;
        pendingEntries = undefined;
        // Releasing the lock must not replace the failure that caused cleanup.
        await releaseUnownedEntries(abandoned).catch(() => {});
      }
    }
  })();
  const promise = new Promise<void>((resolve, reject) => {
    let settled = false;
    const fail = (error: unknown) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", onAbort);
      // A newer attempt owns the queue and the visible error. Do not overwrite it.
      if (activeRecovery === attempt) {
        activeRecovery = undefined;
        if (initialized === promise) initialized = undefined;
        setRecoveryError(recoveryMessage(error));
      }
      reject(error);
    };
    const onAbort = () =>
      fail(signal.reason ?? Error(RECOVERY_TIMEOUT_MESSAGE));
    signal.addEventListener("abort", onAbort);
    void work.then(() => {
      if (settled) return;
      if (superseded()) {
        fail(signal.reason ?? Error(RECOVERY_TIMEOUT_MESSAGE));
        return;
      }
      settled = true;
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, fail);
  });
  initialized = promise;
  return promise;
}

export async function discoverExportRecovery(signal: AbortSignal, explicitRetry = false) {
  try {
    if (initialized) {
      await initialized;
      signal.throwIfAborted();
      if (explicitRetry && recoveryFailure) await retryRecoveryPersistence();
      return;
    }
    const count = await countStoredExportEntries();
    signal.throwIfAborted();
    if (count) await initializeExportRecovery();
    else if (!initialized) {
      setRecoveryError("");
      void collectOrphanedExportOutputs().catch(reportCollectionFailure);
    }
  } catch (error) {
    if (!signal.aborted && (!restored || explicitRetry)) setRecoveryError(recoveryMessage(error));
  }
}

export async function reserveLocalExports(jobs: RecoverableLocalJob[], rest: boolean) {
  try {
    await initializeExportRecovery();
    if (!persistenceEnabled) throw Error(recoveryFailure);
    if (jobs.some(job => !job.recovery && !job.cloudRecovery))
      throw Error("復旧に必要な設定が不足しています。予約していません。");
    const ids = localExportQueue.enqueue(jobs, rest, true);
    // Capture this admission transaction, not a later progress transaction.
    // Until it succeeds the new rows cannot run or appear as accepted jobs.
    const admission = flushExportRecovery();
    try {
      await admission;
    } catch (error) {
      localExportQueue.settleAdmission(ids, false);
      throw error;
    }
    localExportQueue.settleAdmission(ids, true);
  } catch (error) {
    if (recoveryFailure) throw Error(recoveryFailure, { cause: error });
    throw error;
  }
}

const retiredOutputs = new Set<Blob>();
function collectRetiredOutputs(entries: ExportEntry[]) {
  for (const entry of lastPublishedEntries) {
    if (entry.result?.opfs && !entries.some(current => current.result?.blob === entry.result?.blob))
      retiredOutputs.add(entry.result.blob);
  }
}

function releaseRetiredOutputs(entries: ExportEntry[], candidates: Blob[]) {
  for (const blob of candidates) {
    if (entries.some(entry => entry.result?.blob === blob)) continue;
    if (!retiredOutputs.delete(blob)) continue;
    // Do not hold the persistence queue while React releases the download URL.
    void releaseSavedOpfsOutput(blob)
      .then(collectOrphanedExportOutputs)
      .catch(reportCollectionFailure);
  }
}

localExportQueue.subscribe(() => {
  const { entries } = localExportQueue.getSnapshot();
  collectRetiredOutputs(entries);
  if (!persistenceEnabled) return;
  if (
    entries.length === lastPublishedEntries.length &&
    entries.every((entry, index) => entry === lastPublishedEntries[index])
  ) return;
  lastPublishedEntries = entries;
  const candidates = [...retiredOutputs];
  const save = persistenceTail.then(async () => {
    await saveExportEntries(entries);
    releaseRetiredOutputs(entries, candidates);
  });
  persistenceTail = save;
  void save.catch(stopPersistence);
});

let heartbeat: ReturnType<typeof setTimeout> | undefined;
let renewing = false;
let pageHidden = false;
function scheduleHeartbeat() {
  if (
    pageHidden || renewing || heartbeat !== undefined ||
    !persistenceEnabled || !localExportQueue.isRunning()
  ) return;
  heartbeat = setTimeout(() => {
    heartbeat = undefined;
    if (!persistenceEnabled || !localExportQueue.isRunning()) return;
    renewing = true;
    void renewRecoveryLease().catch(stopPersistence).finally(() => {
      renewing = false;
      scheduleHeartbeat();
    });
  }, 5000);
}
localExportQueue.subscribe(scheduleHeartbeat);
if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => {
    pageHidden = true;
    clearTimeout(heartbeat);
    heartbeat = undefined;
  });
  window.addEventListener("pageshow", () => {
    pageHidden = false;
    scheduleHeartbeat();
  });
}
import {
  acquireStartupRecoveryLease,
  collectOrphanedExportOutputs,
  countStoredExportEntries,
  loadExportEntries,
  saveExportEntries,
  recoveryMessage,
  renewRecoveryLease,
} from "./recovery-store";

function reportCollectionFailure(error: unknown) {
  console.warn("[AxFluxo] temporary output cleanup failed", error);
}

let retrying: Promise<void> | undefined;
export function retryRecoveryPersistence() {
  if (!restored) return initializeExportRecovery();
  if (!recoveryFailure) return Promise.resolve();
  return (retrying ??= (async () => {
    await persistenceTail.catch(() => {});
    await renewRecoveryLease();
    const before = localExportQueue.getSnapshot();
    const candidates = [...retiredOutputs];
    await saveExportEntries(before.entries);
    releaseRetiredOutputs(before.entries, candidates);
    persistenceTail = Promise.resolve();
    lastPublishedEntries = before.entries;
    persistenceEnabled = true;
    setRecoveryError("");
    // Replay any queue changes made while the retry was writing its snapshot.
    const current = localExportQueue.getSnapshot();
    if (before !== current) {
      lastPublishedEntries = current.entries;
      const candidates = [...retiredOutputs];
      persistenceTail = saveExportEntries(current.entries);
      void persistenceTail.catch(stopPersistence);
      await persistenceTail;
      releaseRetiredOutputs(current.entries, candidates);
    }
    if (!pausedBeforePersistenceFailure && isUnlocked(sessionStorage) && !document.hidden)
      localExportQueue.resume();
  })().finally(() => { retrying = undefined; }));
}
