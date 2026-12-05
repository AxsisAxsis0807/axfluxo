import { ALL_FORMATS, BlobSource, Input } from "mediabunny";
import {
  showcaseAnalyzer,
  type ShowcaseFeatures,
} from "../../domain/video/music-showcase-analysis";
import {
  inspectTimedAudio,
  localAudioRate,
  timedAudio,
} from "./local-timed-audio";
import type { Source } from "./local-project";
import { v4Analyzer } from "../../domain/video/music-showcase-v4";
import { audioFadeGain } from "./local-encode";

// The native decoder/resampler may outlive an aborted JavaScript waiter.
// Bound actual outstanding analysis tasks across previews, jobs and factories,
// including abandoned tasks. A stuck task releases its slot only when it settles.
const maxOutstandingAnalyses = 2;
let outstandingAnalyses = 0;

export function showcaseFeatureProvider(v4 = false) {
  // Only identical ranges of the same immutable File may reuse the analysis.
  // One cached range per build bounds retained feature memory.
  let cached:
    { file: File; key: string; features: ShowcaseFeatures } | undefined;
  return async (
    source: Source,
    start: number,
    end: number,
    parent: AbortSignal,
  ) => {
    parent.throwIfAborted();
    const key = JSON.stringify([start, end, source.duration]);
    if (cached?.file === source.file && cached.key === key)
      return cached.features;
    if (outstandingAnalyses >= maxOutstandingAnalyses)
      throw Error("曲紹介の音声処理がまだ終了していません。時間をおいて再試行し、改善しない場合は保存済みのキューを再読み込みしてください。");
    cached = undefined;
    const samples = Math.round((end - start) * localAudioRate);
    const analyzer = v4 ? v4Analyzer(samples) : showcaseAnalyzer(samples);
    let analyzed = 0;
    const input = new Input({
      source: new BlobSource(source.file),
      formats: ALL_FORMATS,
    });
    const control = new AbortController();
    const signal = control.signal;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let disposed = false;
    const dispose = () => {
      if (disposed) return;
      disposed = true;
      input.dispose();
    };
    // A progress deadline, not a total-duration limit: long healthy PCM scans
    // may exceed 30 seconds. A stalled native decode must not hold the queue.
    let lastProgress = Date.now();
    const progress = () => {
      signal.throwIfAborted();
      lastProgress = Date.now();
    };
    const watchdog = () => {
      const remaining = 30_000 - (Date.now() - lastProgress);
      if (remaining <= 0) control.abort(Error("曲紹介のPCM解析がタイムアウトしました。再試行してください。"));
      else timer = setTimeout(watchdog, remaining);
    };
    const forwardAbort = () => control.abort(parent.reason);
    const onAbort = () => { try { dispose(); } catch { /* cancellation still releases the waiter */ } };
    parent.addEventListener("abort", forwardAbort, { once: true });
    signal.addEventListener("abort", onAbort, { once: true });
    if (parent.aborted) forwardAbort();
    timer = setTimeout(watchdog, 30_000);
    const run = async () => {
      signal.throwIfAborted();
      const audio = await input.getPrimaryAudioTrack();
      progress();
      if (!audio) throw Error("曲紹介に使える音声トラックがありません。");
      const plan = await inspectTimedAudio(
        audio,
        start,
        end,
        source.duration,
        signal,
        source.file,
        progress,
      );
      progress();
      for await (const sample of timedAudio(
        audio,
        plan,
        0,
        samples,
        signal,
        source.file,
        progress,
      )) {
        try {
          progress();
          const left = new Float32Array(sample.numberOfFrames);
          const right = new Float32Array(sample.numberOfFrames);
          sample.copyTo(left, { planeIndex: 0, format: "f32-planar" });
          sample.copyTo(right, { planeIndex: 1, format: "f32-planar" });
          if (v4) {
            for (let i = 0; i < left.length; i++) {
              const gain = audioFadeGain((samples - analyzed - i) / localAudioRate, Math.min((end - start), 2));
              left[i] *= gain;
              right[i] *= gain;
            }
          }
          analyzed += left.length;
          // Yield within each bounded PCM block rather than holding the UI for one second of FFTs.
          for (let offset = 0; offset < left.length; offset += 6400) {
            analyzer.add(
              left.subarray(offset, offset + 6400),
              right.subarray(offset, offset + 6400),
            );
            await new Promise<void>((resolve) => setTimeout(resolve, 0));
            progress();
          }
        } finally {
          sample.close();
        }
      }
      signal.throwIfAborted();
      const features = analyzer.finish();
      cached = { file: source.file, key, features };
      return features;
    };
    try {
      // OfflineAudioContext promises have no cancellation API. Dispose the
      // media input, reject the waiter promptly, and fence any late result.
      outstandingAnalyses++;
      const task = run();
      return await new Promise<ShowcaseFeatures>((resolve, reject) => {
        const cleanup = () => signal.removeEventListener("abort", abort);
        const abort = () => { cleanup(); reject(signal.reason); };
        signal.addEventListener("abort", abort, { once: true });
        if (signal.aborted) abort();
        void task.then(
          value => { outstandingAnalyses--; cleanup(); resolve(value); },
          error => { outstandingAnalyses--; cleanup(); reject(error); },
        );
      });
    } finally {
      clearTimeout(timer);
      parent.removeEventListener("abort", forwardAbort);
      signal.removeEventListener("abort", onAbort);
      dispose();
    }
  };
}
