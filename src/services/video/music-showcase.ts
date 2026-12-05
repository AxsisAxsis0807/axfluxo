import { ALL_VERSIONS_COVER_RADIUS_RATIO } from "../../domain/video/all-versions-reference";
import {
  SHORT_AUDIO_FADE_SECONDS,
  shortReferenceCoverReaction,
  shortReferenceOpacity,
} from "../../domain/video/all-versions-short-reference";
import {
  SHOWCASE_SPECTRUM,
  type ShowcaseFeatures,
} from "../../domain/video/music-showcase-analysis";
import { referenceArtwork } from "./all-versions-canvas";
import { V4, v4Opacity } from "../../domain/video/music-showcase-v4";
import type { LocalEncodeJob } from "./local-encode";
import type { Source } from "./local-project";
import { showcaseFeatureProvider } from "./music-showcase-features";

const size = 1080;
const portrait = {
  width: 1080,
  height: 1920,
  x: 0,
  y: 420,
  titleY: 690,
  clockY: 912,
};
const landscape = {
  width: 1920,
  height: 1080,
  x: 420,
  y: 0,
  titleY: 690,
  clockY: 973,
};
const titleFont = '700 56px Arial, "Ax Noto", sans-serif';
const clockFont = "400 30px Arial, sans-serif";

/** Detach cancelled waiters even when a native promise cannot be interrupted. */
function waitForPreparation<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const cleanup = () => signal.removeEventListener("abort", abort);
    const abort = () => { cleanup(); reject(signal.reason); };
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
    void work.then(
      value => { cleanup(); resolve(value); },
      error => { cleanup(); reject(error); },
    );
  });
}

type PreparationAttempt<T> = {
  control: AbortController;
  promise: Promise<T>;
  users: number;
  ready: boolean;
};

/** Release ownership synchronously on abort, before a same-turn retry joins. */
function joinPreparation<T>(
  attempt: PreparationAttempt<T>,
  signal: AbortSignal,
  onIdle: () => void,
): Promise<T> {
  signal.throwIfAborted();
  attempt.users++;
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    signal.removeEventListener("abort", release);
    if (--attempt.users === 0 && !attempt.ready) onIdle();
  };
  signal.addEventListener("abort", release, { once: true });
  return waitForPreparation(attempt.promise, signal).finally(release);
}

let arimoLoaded = false;
let arimo: PreparationAttempt<void> | undefined;
function loadArimo(signal: AbortSignal) {
  signal.throwIfAborted();
  if (arimoLoaded) return Promise.resolve();
  const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
  if (arimo?.control.signal.aborted) arimo = undefined;
  if (!arimo) {
    const control = new AbortController();
    const timer = setTimeout(() => control.abort(Error("V4のフォント取得がタイムアウトしました。")), 15_000);
    const work = Promise.all(["400", "700"].map(async weight => {
      // Fetch bytes explicitly: aborting a FontFace URL load does not cancel its
      // underlying browser request, and a retry can join that stalled request.
      const url = `${basePath}/fonts/arimo-latin-${weight}-normal.woff2`;
      const response = await fetch(url, { signal: control.signal, cache: "no-store" });
      if (!response.ok) throw Error("指定フォントを取得できません。");
      const bytes = await response.arrayBuffer();
      control.signal.throwIfAborted();
      const font = await new FontFace("AxFluxo Arimo", bytes, {
        weight,
        unicodeRange: "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD",
      }).load();
      control.signal.throwIfAborted();
      return font;
    }));
    const attempt: PreparationAttempt<void> = {
      control, users: 0, ready: false,
      promise: waitForPreparation(work, control.signal).then(fonts => {
        control.signal.throwIfAborted();
        for (const font of fonts) document.fonts.add(font);
        arimoLoaded = true;
        attempt.ready = true;
      }).finally(() => {
        clearTimeout(timer);
        if (arimo === attempt) arimo = undefined;
        control.abort();
      }),
    };
    arimo = attempt;
  }
  const attempt = arimo;
  return joinPreparation(attempt, signal, () => {
    if (arimo !== attempt) return;
    arimo = undefined;
    attempt.control.abort(Error("V4のフォント取得を中止しました。"));
  });
}

function surface(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw Error("曲紹介の描画領域を確保できません。");
  return { canvas, ctx };
}

function lettering(ctx: CanvasRenderingContext2D, font: string, text: string, v4 = false, clock = false) {
  ctx.font = font;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "white";
  ctx.shadowColor = "rgba(0,0,0,.72)";
  ctx.shadowBlur = 4;
  if (v4) {
    ctx.shadowColor = "rgba(0,0,0,.46)";
    ctx.shadowBlur = 2.4;
    ctx.strokeStyle = clock ? "rgba(0,0,0,.50)" : "rgba(0,0,0,.65)";
    ctx.lineWidth = clock ? 2 : 4;
    ctx.lineJoin = "round";
    ctx.strokeText(text, ctx.canvas.width / 2, ctx.canvas.height / 2, ctx.canvas.width - 16);
  }
  ctx.fillText(
    text,
    ctx.canvas.width / 2,
    ctx.canvas.height / 2,
    ctx.canvas.width - 16,
  );
}

// Generate a soft-knee highlight mask and blur it once at reduced size.
// The same 1-4-6-4-1 kernel runs on Safari and Chromium without Canvas filters.
function highlights(artwork: HTMLCanvasElement) {
  const edge = 216;
  const { canvas, ctx } = surface(edge, edge);
  ctx.drawImage(artwork, 0, 0, edge, edge);
  const pixels = ctx.getImageData(0, 0, edge, edge);
  const alpha = new Float32Array(edge * edge);
  const pass = new Float32Array(alpha.length);
  for (let p = 0; p < alpha.length; p++) {
    const i = p * 4;
    const y =
      (pixels.data[i] * 0.2126 +
        pixels.data[i + 1] * 0.7152 +
        pixels.data[i + 2] * 0.0722) /
      255;
    alpha[p] =
      (Math.max(0, (y - 0.55) / 0.45) ** 2 * 255 * pixels.data[i + 3]) / 255;
  }
  const weights = [1, 4, 6, 4, 1];
  const clampEdge = (i: number) => Math.max(0, Math.min(edge - 1, i));
  for (let y = 0; y < edge; y++) {
    for (let x = 0; x < edge; x++) {
      for (let d = -2; d <= 2; d++)
        pass[y * edge + x] +=
          (alpha[y * edge + clampEdge(x + d)] * weights[d + 2]) / 16;
    }
  }
  for (let y = 0; y < edge; y++) {
    for (let x = 0; x < edge; x++) {
      const i = (y * edge + x) * 4;
      pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = 255;
      let value = 0;
      for (let d = -2; d <= 2; d++)
        value += (pass[clampEdge(y + d) * edge + x] * weights[d + 2]) / 16;
      pixels.data[i + 3] = value;
    }
  }
  ctx.putImageData(pixels, 0, 0);
  return canvas;
}

// V4 uses a source-colored halo, precomputed once. Blur at 1/5 scale
// (sigma 4 corresponds to 20 output pixels); no per-frame readback.
function v4Highlights(artwork: HTMLCanvasElement) {
  const edge = 216;
  const { canvas, ctx } = surface(edge, edge);
  ctx.drawImage(artwork, 0, 0, edge, edge);
  const data = ctx.getImageData(0, 0, edge, edge);
  const a = new Float32Array(edge * edge * 3), b = new Float32Array(a.length);
  const radius = 12;
  const weights = Float64Array.from({length: radius*2+1},(_,i)=>Math.exp(-((i-radius)**2)/32));
  const sum = weights.reduce((x,y)=>x+y,0);
  const bound = (x:number)=>Math.max(0,Math.min(edge-1,x));
  for(let p=0;p<edge*edge;p++){
    const i=p*4;
    const y=(data.data[i]*0.2126+data.data[i+1]*0.7152+data.data[i+2]*0.0722)/255;
    const mask=Math.max(0,(y-0.55)/0.45)**2*data.data[i+3]/255;
    for(let c=0;c<3;c++)a[p*3+c]=data.data[i+c]*mask;
  }
  for(let y=0;y<edge;y++)for(let x=0;x<edge;x++)for(let d=-radius;d<=radius;d++)
    for(let c=0;c<3;c++)b[(y*edge+x)*3+c]+=a[(y*edge+bound(x+d))*3+c]*weights[d+radius]/sum;
  for(let y=0;y<edge;y++)for(let x=0;x<edge;x++){
    const p=y*edge+x;
    for(let c=0;c<3;c++){
      let v=0;
      for(let d=-radius;d<=radius;d++)v+=b[(bound(y+d)*edge+x)*3+c]*weights[d+radius]/sum;
      data.data[p*4+c]=v;
    }
    data.data[p*4+3]=255;
  }
  ctx.putImageData(data,0,0);
  return canvas;
}

export async function musicShowcase(
  cover: HTMLImageElement,
  title: string,
  needsLandscape: boolean,
  v4 = false,
  signal: AbortSignal = new AbortController().signal,
) {
  signal.throwIfAborted();
  if (v4) await loadArimo(signal);
  const selectedTitleFont = v4 ? '700 54px "AxFluxo Arimo", Arial, "Ax Noto", sans-serif' : titleFont;
  const selectedClockFont = v4 ? '400 29px "AxFluxo Arimo", Arial, sans-serif' : clockFont;
  await waitForPreparation(document.fonts.load(selectedTitleFont, title), signal);
  if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(title))
    await waitForPreparation(document.fonts.load(v4 ? '700 54px "Ax Noto"' : '700 56px "Ax Noto"', title), signal);
  await waitForPreparation(document.fonts.load(selectedClockFont, "00:00"), signal);
  signal.throwIfAborted();
  const titleLayer = surface(988, 104);
  lettering(titleLayer.ctx, selectedTitleFont, title, v4);
  const art = surface(size, size);
  const side = Math.min(cover.naturalWidth, cover.naturalHeight);
  art.ctx.imageSmoothingQuality = "high";
  art.ctx.drawImage(
    cover,
    (cover.naturalWidth - side) / 2,
    (cover.naturalHeight - side) / 2,
    side,
    side,
    0,
    0,
    size,
    size,
  );
  const bloom = v4 ? v4Highlights(art.canvas) : highlights(art.canvas);
  const background = needsLandscape
    ? await referenceArtwork(cover, landscape.width, landscape.height, false)
    : undefined;
  signal.throwIfAborted();
  const getFeatures = showcaseFeatureProvider(v4);

  return function job(
    source: Source,
    start: number,
    end: number,
    layout: "portrait" | "landscape",
    filename: string,
  ): LocalEncodeJob {
    const layoutProfile = layout === "portrait" ? portrait : landscape;
    const { width, height, x, y, titleY, clockY } = layoutProfile;
    const fixed = layout === "landscape" ? background : undefined;
    const duration = end - start;

    function renderer(features?: ShowcaseFeatures): LocalEncodeJob["draw"] {
      const clock = surface(256, 64);
      let lastSecond = -1;
      return (ctx, _media, seconds) => {
        const elapsed = Math.max(0, Math.min(seconds, duration));
        const opacity = v4 ? v4Opacity(elapsed, duration) : shortReferenceOpacity(elapsed, duration, true);
        const response = features?.sample(elapsed);
        const reaction = shortReferenceCoverReaction(elapsed, duration);
        const exposure = v4 ? response?.exposure ?? V4.darkness : 1 + ((response?.exposure ?? 1) - 1) * reaction;
        ctx.save();
        ctx.fillStyle = "#000";
        if (fixed) ctx.drawImage(fixed, 0, 0);
        else ctx.fillRect(0, 0, width, height);
        ctx.translate(x, y);
        ctx.save();
        if (fixed || v4) {
          ctx.beginPath();
          ctx.roundRect(
            0,
            0,
            size,
            size,
            v4 ? 11 : size * ALL_VERSIONS_COVER_RADIUS_RATIO,
          );
          ctx.clip();
        }
        ctx.fillRect(0, 0, size, size);
        if (v4) {
          ctx.globalAlpha = Math.min(1, opacity.cover * exposure);
          ctx.drawImage(art.canvas, 0, 0);
          ctx.globalCompositeOperation = "lighter";
          if (opacity.cover * exposure > 1) {
            ctx.globalAlpha = opacity.cover * exposure - 1;
            ctx.drawImage(art.canvas, 0, 0);
          }
          ctx.globalAlpha = opacity.cover * (V4.glowBase + V4.glowDelta * (response?.glow ?? 0));
          ctx.drawImage(bloom, 0, 0, size, size);
        } else {
        ctx.globalAlpha = opacity.cover;
        ctx.drawImage(art.canvas, 0, 0);
        if (exposure < 1) {
          ctx.globalAlpha = 1 - exposure;
          ctx.fillRect(0, 0, size, size);
        }
        if (exposure > 1) {
          ctx.globalCompositeOperation = "lighter";
          ctx.globalAlpha = opacity.cover * (exposure - 1);
          ctx.drawImage(art.canvas, 0, 0);
        }
        ctx.globalCompositeOperation = "screen";
        const intensity = opacity.cover * reaction * (response?.glow ?? 0) * 0.22;
        if (intensity > 0) {
          ctx.globalAlpha = intensity;
          ctx.drawImage(bloom, 0, 0, size, size);
        }
        }
        ctx.restore();

        const profile = v4 ? V4 : SHOWCASE_SPECTRUM;
        const { count, pitch, stroke, baseline, minHeight, maxHeight } = profile;
        const left = (size - ((count - 1) * pitch + stroke)) / 2;
        ctx.fillStyle = "#fff";
        if (!v4) {
          ctx.globalAlpha = opacity.spectrum * 0.36;
          ctx.fillRect(left, baseline - 0.4, (count - 1) * pitch + stroke, 0.8);
        }
        ctx.globalAlpha = opacity.spectrum * profile.opacity;
        for (let i = 0; i < count; i++) {
          const h =
            minHeight +
            (maxHeight - minHeight) * ((response?.bars[i] ?? 0) / 255);
          ctx.fillRect(left + i * pitch, baseline - (v4 ? h : h / 2), stroke, h);
        }
        ctx.globalAlpha = opacity.title;
        ctx.drawImage(
          titleLayer.canvas,
          (size - titleLayer.canvas.width) / 2,
          titleY - titleLayer.canvas.height / 2,
        );
        const whole = Math.floor(elapsed + 1e-6);
        if (whole !== lastSecond) {
          clock.ctx.clearRect(0, 0, clock.canvas.width, clock.canvas.height);
          lettering(
            clock.ctx,
            selectedClockFont,
            `${String(Math.floor(whole / 60)).padStart(2, "0")}:${String(whole % 60).padStart(2, "0")}`,
            v4, true,
          );
          lastSecond = whole;
        }
        ctx.globalAlpha = opacity.clock;
        ctx.drawImage(
          clock.canvas,
          (size - clock.canvas.width) / 2,
          clockY - clock.canvas.height / 2,
        );
        ctx.restore();
      };
    }

    return showcaseJob(
      source, start, end, layout, filename, renderer(),
      async (signal) => {
        const features = await getFeatures(source, start, end, signal);
        signal.throwIfAborted();
        return renderer(features);
      },
    );
  };
}

/** Keep job metadata identical for immediate and deferred render preparation. */
function showcaseJob(
  source: Source,
  start: number,
  end: number,
  layout: "portrait" | "landscape",
  filename: string,
  draw: LocalEncodeJob["draw"],
  prepareVideo: NonNullable<LocalEncodeJob["prepareVideo"]>,
): LocalEncodeJob {
  const { width, height } = layout === "portrait" ? portrait : landscape;
  return {
    filename, width, height,
    timestamped: true,
    requireTimedMp4: true,
    audioFadeOutSeconds: Math.min(end - start, SHORT_AUDIO_FADE_SECONDS),
    pieces: [{
      file: source.file,
      url: async () => source.url,
      start, end,
      sourceDuration: source.duration,
    }],
    draw,
    prepareVideo,
  };
}

/** Reconstruct V4 recipes without requesting fonts or allocating its layers.
 * Only the selected preview/export needs those resources. A rejected preparation
 * is not cached, so the same durable job can be retried after connectivity returns.
 */
export function deferredV4Showcase(
  cover: HTMLImageElement,
  title: string,
  needsLandscape: boolean,
) {
  type Attempt = PreparationAttempt<Awaited<ReturnType<typeof musicShowcase>>>;
  let pending: Attempt | undefined;
  function prepare() {
    if (pending?.control.signal.aborted && !pending.ready) pending = undefined;
    if (!pending) {
      const control = new AbortController();
      const timer = setTimeout(() => control.abort(Error("V4の描画準備がタイムアウトしました。")), 30_000);
      const attempt: Attempt = {
        control, users: 0, ready: false,
        promise: waitForPreparation(musicShowcase(cover, title, needsLandscape, true, control.signal), control.signal)
          .then(make => { attempt.ready = true; return make; })
          .catch((error: unknown) => {
            if (pending === attempt) pending = undefined;
            throw Error("V4の描画素材または指定フォントを準備できません。接続を確認して再試行してください。", { cause: error });
          }).finally(() => { clearTimeout(timer); control.abort(); }),
      };
      pending = attempt;
    }
    return pending;
  }
  async function acquire(signal: AbortSignal) {
    signal.throwIfAborted();
    const attempt = prepare();
    return joinPreparation(attempt, signal, () => {
      if (pending !== attempt) return;
      pending = undefined;
      attempt.control.abort(Error("V4の描画準備を中止しました。"));
    });
  }
  return (
    source: Source, start: number, end: number,
    layout: "portrait" | "landscape", filename: string,
  ): LocalEncodeJob => showcaseJob(
    source, start, end, layout, filename,
    () => { throw Error("V4の描画準備が完了していません。"); },
    async (signal) => {
      signal.throwIfAborted();
      const make = await acquire(signal);
      signal.throwIfAborted();
      const job = make(source, start, end, layout, filename);
      const draw = await job.prepareVideo!(signal);
      signal.throwIfAborted();
      return draw;
    },
  );
}
