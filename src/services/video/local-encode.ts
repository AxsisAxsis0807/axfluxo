import type { ExportResult } from "./export-queue";
import { transitionRecorder } from "./local-recorder";
import { waitForMediaState } from "./media-readiness";
import {
  encodeFailureCategory,
  setEncodeReport,
} from "./local-encode-diagnostics";
import { validateLocalOutput } from "./local-output";
import type { LocalProjectData } from "./local-project";
export type LocalEncodeJob = {
  recovery?: { project: LocalProjectData; index: number };
  /** For compositions that can be rendered without decoding source video. */
  timestamped?: boolean;
  requireTimedMp4?: boolean;
  prepareVideo?: (signal: AbortSignal) => Promise<LocalEncodeJob["draw"]>;
  audioFadeOutSeconds?: number;
  filename: string;
  width: number;
  height: number;
  /** Record this much silence between consecutive source files; 0 by default. */
  gapBetweenPiecesSeconds?: number;
  pieces: {
    file?: File;
    url: () => Promise<string>;
    start: number;
    end: number;
    /** Original media duration, not a user trim or an inter-file gap. */
    sourceDuration?: number;
  }[];
  draw: (
    ctx: CanvasRenderingContext2D,
    media: HTMLVideoElement,
    seconds: number,
  ) => void;
};
export function audioFadeGain(
  remainingSeconds: number,
  fadeSeconds: number | undefined,
) {
  return fadeSeconds && fadeSeconds > 0
    ? Math.max(0, Math.min(1, remainingSeconds / fadeSeconds))
    : 1;
}
export function imageForEncode(url: string, signal?: AbortSignal): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const image = new Image();
    image.crossOrigin = "anonymous";
    let settled = false;
    const cleanup = () => {
      clearTimeout(timer);
      image.onload = null;
      image.onerror = null;
      signal?.removeEventListener("abort", abort);
    };
    const fail = (error: unknown) => {
      if (settled) return;
      settled = true;
      cleanup();
      // Detach this private image, never revoke the caller-owned Blob URL.
      image.removeAttribute("src");
      reject(error);
    };
    const abort = () => fail(signal?.reason);
    const timer = setTimeout(() => fail(Error("画像の読み込みがタイムアウトしました。")), 30000);
    image.onload = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(image);
    };
    image.onerror = () => fail(Error("画像を読み込めません。"));
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) { abort(); return; }
    try { image.src = url; } catch (error) { fail(error); }
  });
}
export const TIMED_MP4_UNAVAILABLE =
  "このブラウザーでは精密な60fps MP4書き出しに必要なWebCodecsまたはWeb Audioを利用できません。";

export function usesTimedLocalEncoding(job: LocalEncodeJob) {
  return (
    !!job.timestamped &&
    typeof VideoEncoder !== "undefined" &&
    typeof AudioEncoder !== "undefined" &&
    typeof AudioDecoder !== "undefined" &&
    typeof OfflineAudioContext !== "undefined"
  );
}
export function recorderType() {
  if (
    typeof MediaRecorder === "undefined" ||
    typeof MediaRecorder.isTypeSupported !== "function"
  )
    return null;
  return (
    [
      "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
      "video/mp4",
      "video/webm;codecs=vp8,opus",
    ].find((v) => MediaRecorder.isTypeSupported(v)) ?? null
  );
}
function wait(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const aborted = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", aborted);
      resolve();
    }, ms);
    signal.addEventListener("abort", aborted, { once: true });
  });
}
const playbackAttempts = new WeakMap<Pick<HTMLVideoElement, "play" | "pause">, object>();
/** Bound native playback acknowledgements, not the user's gesture wait. */
export function awaitPlayback(
  media: Pick<HTMLVideoElement, "play" | "pause">,
  signal: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const attempt = {};
    playbackAttempts.set(media, attempt);
    let settled = false;
    let failedAttempt = false;
    const stopPlayback = () => {
      if (playbackAttempts.get(media) !== attempt) return;
      try { media.pause(); } catch { /* Best-effort cleanup. */ }
    };
    const finish = (error?: unknown, failed = false) => {
      if (settled) return;
      settled = true;
      failedAttempt = failed;
      clearTimeout(timer);
      signal.removeEventListener("abort", aborted);
      if (failed) {
        stopPlayback();
        reject(error);
      } else resolve();
    };
    const aborted = () => finish(signal.reason, true);
    const timer = setTimeout(() => {
      finish(Error("再生開始がタイムアウトしました。再試行してください。"), true);
    }, 30_000);
    signal.addEventListener("abort", aborted, { once: true });
    if (signal.aborted) { aborted(); return; }
    try {
      // Keep the native call synchronous for Safari user activation.
      media.play().then(() => {
        if (failedAttempt) stopPlayback();
        else finish();
      }, (error) => finish(error, true));
    } catch (error) {
      finish(error, true);
    }
  });
}
async function playForEncode(
  media: HTMLVideoElement,
  signal: AbortSignal,
  status: (message: string) => void,
) {
  signal.throwIfAborted();
  try {
    await awaitPlayback(media, signal);
    return;
  } catch (error) {
    if (!(error instanceof DOMException) || error.name !== "NotAllowedError")
      throw error;
  }
  signal.throwIfAborted();
  status("再生を許可して書き出しを続けてください。");
  await new Promise<void>((resolve, reject) => {
    const button = document.createElement("button");
    button.textContent = "再生を許可して書き出しを続ける";
    button.style.cssText =
      "position:fixed;bottom:24px;left:16px;right:16px;min-height:44px;z-index:10000";
    const cleanup = () => {
      button.remove();
      signal.removeEventListener("abort", cancelled);
    };
    const cancelled = () => {
      cleanup();
      reject(signal.reason);
    };
    button.onclick = () => {
      // Invoke play synchronously in the Safari tap; never await a network call here.
      button.disabled = true;
      void awaitPlayback(media, signal).then(
        () => {
          cleanup();
          resolve();
        },
        (error) => {
          cleanup();
          reject(error);
        },
      );
    };
    signal.addEventListener("abort", cancelled, { once: true });
    if (signal.aborted) { cancelled(); return; }
    document.body.append(button);
  });
}
/** On-device encoding. No server render job or media upload is created. */
export async function encodeLocal(
  job: LocalEncodeJob,
  audio: AudioContext | undefined,
  signal: AbortSignal,
  rest: boolean,
  budget: { processing: number },
  status: (s: string) => void,
  progress: (fraction: number) => void = () => {},
  opfsLimit?: number,
): Promise<ExportResult> {
  const timed = usesTimedLocalEncoding(job);
  if (job.timestamped)
    setEncodeReport({
      route: timed || job.requireTimedMp4 ? "WebCodecs" : "MediaRecorder",
      format: timed || job.requireTimedMp4 ? undefined : (recorderType() ?? undefined),
      state: "running",
    });
  try {
    if (job.requireTimedMp4 && !timed) throw Error(TIMED_MP4_UNAVAILABLE);
    if (job.prepareVideo) {
      status("曲紹介用の周波数と明暗を解析中…");
      const draw = await job.prepareVideo(signal);
      signal.throwIfAborted();
      job = { ...job, draw };
    }
    let result;
    if (timed) {
      const { encodeTimedLocal } = await import("./local-timed-encode");
      result = await encodeTimedLocal(
        job,
        signal,
        status,
        progress,
        (duration) => {
          budget.processing += duration;
          if (!rest || budget.processing < 600) return;
          status("4分休憩中（処理と録画を停止しています）");
          return wait(240_000, signal).then(() => {
            budget.processing = 0;
          });
        },
        opfsLimit,
      );
    } else
      result = await recordLocal(
        job,
        audio,
        signal,
        rest,
        budget,
        status,
        progress,
      );
    if (job.timestamped) setEncodeReport({ state: "complete" });
    return result;
  } catch (error) {
    if (job.timestamped)
      setEncodeReport({
        state: "failed",
        failure: encodeFailureCategory(error),
      });
    throw error;
  }
}

async function recordLocal(
  job: LocalEncodeJob,
  audio: AudioContext | undefined,
  signal: AbortSignal,
  rest: boolean,
  budget: { processing: number },
  status: (s: string) => void,
  progress: (fraction: number) => void,
) {
  const gap = job.gapBetweenPiecesSeconds ?? 0;
  if (!Number.isFinite(gap) || gap < 0)
    throw Error("音源間の無音秒数が不正です。");
  const mimeType = recorderType();
  if (!audio || !mimeType)
    throw Error(
      "このSafariは端末内エンコードに対応していません。対応ブラウザーを使用してください。",
    );
  const canvas = document.createElement("canvas");
  canvas.width = job.width;
  canvas.height = job.height;
  const ctx = canvas.getContext("2d");
  if (!ctx || !canvas.captureStream)
    throw Error("端末内エンコードに対応していません。");
  const media = document.createElement("video");
  media.crossOrigin = "anonymous";
  media.playsInline = true;
  // The element feeds only the recording destination, not the speakers.
  // Muting it would also mute MediaElementAudioSourceNode and produce silence.
  media.muted = false;
  media.preload = "auto";
  media.style.cssText =
    "position:fixed;width:1px;height:1px;opacity:0;pointer-events:none";
  document.body.append(media);
  const { source, gain, stream, recorder } = (() => {
    let source: MediaElementAudioSourceNode | undefined;
    let destination: MediaStreamAudioDestinationNode | undefined;
    let gain: GainNode | undefined;
    let stream: MediaStream | undefined;
    try {
      destination = audio.createMediaStreamDestination();
      source = audio.createMediaElementSource(media);
      if (job.audioFadeOutSeconds) {
        gain = audio.createGain();
        source.connect(gain);
        gain.connect(destination);
      } else source.connect(destination);
      stream = canvas.captureStream(60);
      destination.stream.getAudioTracks().forEach((t) => stream!.addTrack(t));
      const recorder = new MediaRecorder(stream, {
        mimeType,
        videoBitsPerSecond: 8_000_000,
        audioBitsPerSecond: 320_000,
      });
      return { source, gain, stream, recorder };
    } catch (error) {
      source?.disconnect();
      gain?.disconnect();
      stream?.getTracks().forEach((t) => t.stop());
      destination?.stream.getTracks().forEach((t) => t.stop());
      media.remove();
      throw error;
    }
  })();
  const total = job.pieces.reduce((n, p) => n + p.end - p.start, 0) +
    Math.max(0, job.pieces.length - 1) * gap;
  const drawFrame = (seconds: number) => {
    gain?.gain.setTargetAtTime(
      audioFadeGain(total - seconds, job.audioFadeOutSeconds),
      audio.currentTime,
      0.008,
    );
    job.draw(ctx, media, seconds);
    // Some engines drop the pre-start frame while the recorder is paused.
    // Explicitly request a fresh frame after resume, including static artwork.
    const track = stream.getVideoTracks()[0] as
      CanvasCaptureMediaStreamTrack | undefined;
    track?.requestFrame?.();
  };
  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data.size) chunks.push(e.data);
  };
  let recordError: Error | null = null;
  let stopping = false;
  recorder.onerror = () => {
    recordError ??= Error("端末内エンコードに失敗しました。");
  };
  recorder.onstop = () => {
    if (!stopping) recordError ??= Error("録画が途中で停止しました。");
  };
  const transition = async (
    operation: Parameters<typeof transitionRecorder>[1],
    transitionSignal = signal,
    primeStartFrame?: () => void,
  ) => {
    if (recordError) throw recordError;
    await transitionRecorder(recorder, operation, transitionSignal, primeStartFrame);
    if (recordError) throw recordError;
  };
  let elapsed = 0;
  let outputBytes = 0;
  const collect = recorder.ondataavailable;
  recorder.ondataavailable = (event) => {
    outputBytes += event.data.size;
    if (outputBytes > 256 * 1024 * 1024) {
      recordError = Error(
        "完成ファイルが安全な保持上限256MiBを超えました。区間を短くしてください。",
      );
      if (recorder.state !== "inactive") recorder.stop();
    } else collect?.call(recorder, event);
  };
  try {
    for (const [index, piece] of job.pieces.entries()) {
      signal.throwIfAborted();
      // Keep the existing recorder and audio graph running during the explicit
      // inter-file silence. Do not include source loading time in the gap.
      if (index && gap) {
        await transition("resume");
        const started = performance.now();
        for (;;) {
          signal.throwIfAborted();
          if (recordError) throw recordError;
          const seconds = Math.min(gap, (performance.now() - started) / 1000);
          drawFrame(elapsed + seconds);
          progress((elapsed + seconds) / total);
          if (seconds >= gap) break;
          await wait(Math.min(16, (gap - seconds) * 1000), signal);
        }
        await transition("pause");
        elapsed += gap;
        budget.processing += gap;
      }
      const url = await piece.url();
      signal.throwIfAborted();
      const mediaError = "素材を読み込めません。接続と形式を確認してください。";
      await waitForMediaState(media, () => media.readyState >= 2, signal, () => {
        media.src = url;
        media.load();
      }, mediaError, mediaError);
      const seekToStart = () => waitForMediaState(media, () =>
        !media.seeking && Math.abs(media.currentTime - piece.start) <= 1 / 120,
        signal, () => { media.currentTime = piece.start; }, mediaError, mediaError);
      const firstTimedPiece = recorder.state === "inactive" && job.timestamped;
      if (firstTimedPiece) {
        // Resolve any Safari playback gesture before recording can collect data.
        await playForEncode(media, signal, status);
        media.pause();
      }
      if (media.currentTime !== piece.start) await seekToStart();
      drawFrame(elapsed);
      if (firstTimedPiece) {
        // Start the recorder and source together. A start/pause warm-up
        // records a static lead-in while waiting for the native start event.
        const start = new AbortController();
        const cancelStart = () => start.abort(signal.reason);
        signal.addEventListener("abort", cancelStart, { once: true });
        if (signal.aborted) cancelStart();
        try {
          await Promise.all([
            transition("start", start.signal, () => {
              // Some recorders acknowledge start only after a fresh frame.
              // Follow the running media clock while waiting for that event.
              const time = Math.min(media.currentTime, piece.end);
              if (!media.paused && time > piece.start)
                drawFrame(elapsed + time - piece.start);
            }),
            playForEncode(media, start.signal, status),
          ]);
        } finally {
          signal.removeEventListener("abort", cancelStart);
          start.abort();
        }
      } else {
        if (recorder.state === "inactive") {
          // Request a fresh canvas frame after start(), not only before it.
          // Keep media paused until the recorder acknowledges the transition.
          await transition("start", signal, () => drawFrame(elapsed));
          await transition("pause");
        }
        await playForEncode(media, signal, status);
        await transition("resume");
      }
      drawFrame(elapsed);
      let last = media.currentTime,
        stalled = performance.now();
      while (media.currentTime < piece.end - 1 / 120) {
        signal.throwIfAborted();
        if (recordError) throw recordError;
        if (media.ended) {
          if (piece.end - media.currentTime > 0.1)
            throw Error("素材が指定区間より短いため停止しました。");
          break;
        }
        const current = media.currentTime;
        const delta = Math.max(0, current - last);
        budget.processing += delta;
        if (delta > 0) stalled = performance.now();
        if (performance.now() - stalled > 30_000)
          throw Error("再生が停止しました。接続を確認して再試行してください。");
        drawFrame(elapsed + current - piece.start);
        last = current;
        if (rest && budget.processing >= 600) {
          media.pause();
          await transition("pause");
          status("4分休憩中（処理と録画を停止しています）");
          await wait(240_000, signal);
          budget.processing = 0;
          stalled = performance.now();
          await playForEncode(media, signal, status);
          await transition("resume");
        }
        progress((elapsed + current - piece.start) / total);
        status(
          `端末内で処理中：${Math.floor(elapsed + current - piece.start)}秒`,
        );
        await wait(16, signal);
      }
      media.pause();
      await transition("pause");
      elapsed += piece.end - piece.start;
    }
    signal.throwIfAborted();
    stopping = true;
    await transition("stop");
    signal.throwIfAborted();
    if (recordError) throw recordError;
    const blob = new Blob(chunks, { type: mimeType });
    await validateLocalOutput(
      blob,
      signal,
      job.timestamped
        ? {
            duration: total,
            legacyRecorder: true,
          }
        : undefined,
    );
    return {
      blob,
      filename:
        job.filename.replace(/\.(mp4|webm)$/i, "") +
        (mimeType.startsWith("video/mp4") ? ".mp4" : ".webm"),
    };
  } finally {
    recorder.ondataavailable = recorder.onerror = recorder.onstop = null;
    try {
      if (recorder.state !== "inactive") recorder.stop();
    } catch {
      // The stream may have ended before cleanup. Always release its resources.
    }
    stream.getTracks().forEach((track) => track.stop());
    media.pause();
    media.removeAttribute("src");
    media.load();
    media.remove();
    source.disconnect();
    gain?.disconnect();
  }
}
