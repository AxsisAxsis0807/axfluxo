import {
  ALL_VERSIONS_COVER_RADIUS_RATIO,
  ALL_VERSIONS_REFERENCE as REF,
  REFERENCE_BACKGROUND,
  referenceOpacity,
  referenceTimerText,
  referenceTitleSize,
  type VersionWindow,
} from "../../domain/video/all-versions-reference";

import {
  COVER_BLUR_HEIGHT,
  COVER_BLUR_WIDTH,
  drawCoverBackground,
} from "../../domain/video/cover-background";
import { imageForEncode } from "./local-encode";

export function drawAllVersionsCover(
  ctx: CanvasRenderingContext2D,
  cover: HTMLImageElement,
  x: number,
  y: number,
  side: number,
) {
  const crop = Math.min(cover.width, cover.height);
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x, y, side, side, side * ALL_VERSIONS_COVER_RADIUS_RATIO);
  ctx.clip();
  ctx.drawImage(
    cover,
    (cover.width - crop) / 2,
    (cover.height - crop) / 2,
    crop,
    crop,
    x,
    y,
    side,
    side,
  );
  ctx.restore();
}

let filterSupport: boolean | undefined;
let backdropScratch: HTMLCanvasElement | undefined;
/** Safari exposes ctx.filter but ignores it unless the Canvas Filters flag is on.
 * Probe the real behaviour once with a grayscale draw and read-back. */
export function canvasFilterSupported() {
  if (filterSupport !== undefined) return filterSupport;
  try {
    const source = document.createElement("canvas");
    source.width = source.height = 2;
    const from = source.getContext("2d");
    if (!from) return (filterSupport = false);
    from.fillStyle = "#ff0000";
    from.fillRect(0, 0, 2, 2);
    const target = document.createElement("canvas");
    target.width = target.height = 2;
    const to = target.getContext("2d", { willReadFrequently: true });
    if (!to) return (filterSupport = false);
    to.filter = "grayscale(1)";
    to.drawImage(source, 0, 0);
    const pixel = to.getImageData(0, 0, 1, 1).data;
    target.width = target.height = source.width = source.height = 0;
    filterSupport = pixel[0] === pixel[1] && pixel[1] === pixel[2];
  } catch {
    filterSupport = false;
  }
  return filterSupport;
}

/** Blurred, oversized cover backdrop shared by both local layouts.
 * Uses the native canvas filter where it works and a downscale/upscale
 * fallback on Safari, where canvas filters are off by default. */
export function drawBlurredCover(
  ctx: CanvasRenderingContext2D,
  cover: CanvasImageSource & { width: number; height: number },
  width: number,
  height: number,
  overscanWidth: number,
  overscanHeight: number,
  alpha: number,
) {
  const scale = Math.max(overscanWidth / cover.width, overscanHeight / cover.height);
  const w = cover.width * scale,
    h = cover.height * scale,
    x = (width - w) / 2,
    y = (height - h) / 2;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.imageSmoothingQuality = "high";
  if (canvasFilterSupported()) {
    ctx.filter = "blur(24px)";
    ctx.drawImage(cover, x, y, w, h);
  } else {
    // 1/16 scale keeps the same framing. The upscale gives Safari the soft
    // backdrop the design expects instead of a sharp, unblurred cover.
    // Reuse one small scratch canvas: draw() runs for every frame.
    const down = 16,
      sw = Math.max(1, Math.round(width / down)),
      sh = Math.max(1, Math.round(height / down));
    if (!backdropScratch) backdropScratch = document.createElement("canvas");
    const scratch = backdropScratch;
    if (scratch.width !== sw) scratch.width = sw;
    if (scratch.height !== sh) scratch.height = sh;
    const small = scratch.getContext("2d");
    if (!small) throw Error("Canvasを使用できません。");
    // The scratch canvas outlives a cover change. Clear it first, or pixels
    // from the previous cover show through transparent areas of the new one.
    small.clearRect(0, 0, sw, sh);
    small.imageSmoothingQuality = "high";
    small.drawImage(cover, x / down, y / down, w / down, h / down);
    ctx.drawImage(scratch, 0, 0, width, height);
  }
  ctx.restore();
}

export async function referenceArtwork(
  cover: HTMLImageElement | null,
  width: number,
  height: number,
  includeCover = true,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  const fallback = cover ? undefined : await imageForEncode(
    `${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/${REFERENCE_BACKGROUND}`, signal,
  );
  signal?.throwIfAborted();
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) throw Error("Canvasを使用できません。");

  if (cover) {
    const backdrop = document.createElement("canvas");
    backdrop.width = COVER_BLUR_WIDTH;
    backdrop.height = COVER_BLUR_HEIGHT;
    const backdropContext = backdrop.getContext("2d", { alpha: false });
    try {
      if (!backdropContext) throw Error("Canvasを使用できません。");
      drawCoverBackground<CanvasImageSource, ImageData>(
        ctx,
        backdropContext,
        backdrop,
        width,
        height,
        cover,
        cover.naturalWidth,
        cover.naturalHeight,
        includeCover,
      );
    } finally {
      // Only this private scratch canvas is released; the output canvas lives
      // with its job and may be used by a reservation.
      backdrop.width = 0;
      backdrop.height = 0;
    }
  } else if (fallback) {
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(fallback, 0, 0, width, height);
  }
  return canvas;
}

// A single observer per underlying operation, with removable consumers.
// Attaching one Promise.then per refresh retains cancelled continuations until
// the native operation settles, even after their AbortSignal has fired.
type FontOutcome = { ok: true } | { ok: false; error: unknown };
type FontWaiter = (outcome: FontOutcome) => void;
const FONT_WAIT_MS = 15_000;
function sharedFontWait(work: Promise<unknown>, onFinish: (outcome: FontOutcome) => void = () => {}) {
  const waiters = new Set<FontWaiter>();
  let outcome: FontOutcome | undefined;
  const finish = (result: FontOutcome) => {
    if (outcome) return;
    outcome = result;
    clearTimeout(timer);
    onFinish(result);
    for (const waiter of waiters) waiter(result);
    waiters.clear();
  };
  const timer = setTimeout(() => finish({ ok: false, error: Error("ALL VERSIONSのフォント取得がタイムアウトしました。") }), FONT_WAIT_MS);
  void work.then(
    () => finish({ ok: true }),
    error => finish({ ok: false, error }),
  );
  return {
    wait(signal?: AbortSignal): Promise<void> {
      return new Promise((resolve, reject) => {
        signal?.throwIfAborted();
        const cleanup = () => {
          waiters.delete(settle);
          signal?.removeEventListener("abort", abort);
        };
        const settle: FontWaiter = result => {
          cleanup();
          if (result.ok) resolve();
          else reject(result.error);
        };
        const abort = () => settle({ ok: false, error: signal?.reason });
        if (outcome) { settle(outcome); return; }
        waiters.add(settle);
        signal?.addEventListener("abort", abort, { once: true });
        if (signal?.aborted) abort();
      });
    },
  };
}

type FontAttempt = ReturnType<typeof sharedFontWait>;
let referenceFonts: FontAttempt | undefined;
function loadBaseFonts() {
  if (!referenceFonts) {
    const control = new AbortController();
    const basePath = process.env.NEXT_PUBLIC_BASE_PATH || "";
    // Fetch the actual bytes so a timed-out network request can be aborted.
    // A stale attempt must never register fonts after a later retry.
    const work = Promise.all([
      ["AxFluxoAleo", "Aleo.ttf"],
      ["AxFluxoClock", "ReferenceClock.ttf"],
    ].map(async ([family, file]) => {
      const response = await fetch(`${basePath}/fonts/${file}`, { signal: control.signal, cache: "no-store" });
      if (!response.ok) throw Error("ALL VERSIONSの指定フォントを取得できません。");
      const bytes = await response.arrayBuffer();
      control.signal.throwIfAborted();
      const font = await new FontFace(family, bytes).load();
      control.signal.throwIfAborted();
      return font;
    })).then(fonts => {
      control.signal.throwIfAborted();
      for (const font of fonts) document.fonts.add(font);
    });
    const attempt = sharedFontWait(work, result => {
      if (!result.ok && referenceFonts === attempt) referenceFonts = undefined;
      control.abort();
    });
    referenceFonts = attempt;
  }
  return referenceFonts;
}

// CSS FontFaceSet.load is native and cannot be aborted. Deduplicate identical
// character sets, retain the slot until the actual operation settles, and bound
// distinct outstanding sets. A timed-out native operation is not misreported
// as cancelled and cannot accumulate unbounded retries.
const japaneseFonts = new Map<string, FontAttempt>();
const MAX_NATIVE_FONT_LOADS = 4;
function loadJapaneseFonts(characters: string) {
  const existing = japaneseFonts.get(characters);
  if (existing) return existing;
  if (japaneseFonts.size >= MAX_NATIVE_FONT_LOADS)
    throw Error("日本語フォントの読み込みが停止しています。通信を確認して再試行してください。");
  const work = document.fonts.load('400 16px "Ax Noto"', characters);
  const attempt = sharedFontWait(work);
  japaneseFonts.set(characters, attempt);
  const release = () => {
    if (japaneseFonts.get(characters) === attempt) japaneseFonts.delete(characters);
  };
  void work.then(release, release);
  return attempt;
}

export async function loadReferenceFonts(labels: readonly string[], signal?: AbortSignal) {
  signal?.throwIfAborted();
  await loadBaseFonts().wait(signal);
  signal?.throwIfAborted();
  const japanese = [...new Set(labels.join(""))]
    .filter(character => /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u3000-\u303f]/u.test(character))
    .sort().join("");
  if (japanese) await loadJapaneseFonts(japanese).wait(signal);
  signal?.throwIfAborted();
}

export function referenceCanvasTitle(labels: readonly string[]) {
  // Reuse a single small strip, including on seeks and version switches.
  const strip = document.createElement("canvas");
  let lastIndex = -1;
  let lastWidth = 0;
  let lastHeight = 0;
  return (ctx: CanvasRenderingContext2D, index: number) => {
    const text = labels[index];
    if (!text?.trim()) return;
    const { width, height } = ctx.canvas;
    const scale = height / REF.height;
    if (index !== lastIndex || width !== lastWidth || height !== lastHeight) {
      const title = strip.getContext("2d");
      if (!title) throw Error("Canvasを使用できません。");
      const base = REF.titleFontSize * scale;
      const font = (size: number) => `${size}px AxFluxoAleo, "Ax Noto", serif`;
      title.font = font(base);
      const size = referenceTitleSize(
        base,
        width,
        title.measureText(text).width,
      );
      title.font = font(size);
      strip.width = Math.ceil(
        title.measureText(text).width + REF.titleBandPadding * scale,
      );
      strip.height = Math.ceil(REF.titleBandHeight * scale);
      title.fillStyle = `rgba(0,0,0,${REF.titleBandAlpha})`;
      title.fillRect(0, 0, strip.width, strip.height);
      title.font = font(size);
      title.textAlign = "center";
      title.textBaseline = "middle";
      title.lineJoin = "round";
      title.lineWidth = Math.max(1, size * REF.titleStrokeRatio);
      title.strokeStyle = "black";
      title.fillStyle = "white";
      title.strokeText(text, strip.width / 2, strip.height / 2);
      title.fillText(text, strip.width / 2, strip.height / 2);
      lastIndex = index;
      lastWidth = width;
      lastHeight = height;
    }
    ctx.drawImage(
      strip,
      Math.round((width - strip.width) / 2),
      Math.round(REF.titleBandTop * scale),
    );
  };
}

export function drawReferenceFrame(
  ctx: CanvasRenderingContext2D,
  artwork: HTMLCanvasElement,
  frame: number,
  versions: readonly VersionWindow[],
  design: { fadeInFrames: number; fadeOutFrames: number },
  drawTitle: (ctx: CanvasRenderingContext2D, index: number) => void,
) {
  const { width, height } = ctx.canvas;
  ctx.drawImage(artwork, 0, 0, width, height);
  const index = versions.findIndex(
    (v) => frame >= v.startFrame && frame < v.endFrame,
  );
  if (index < 0) return;
  const version = versions[index];
  const opacity = (track: "title" | "timer") =>
    referenceOpacity(
      frame,
      version,
      design.fadeInFrames,
      design.fadeOutFrames,
      track,
    );
  ctx.save();
  ctx.globalAlpha = opacity("title");
  drawTitle(ctx, index);
  ctx.globalAlpha = opacity("timer");
  ctx.fillStyle = "white";
  ctx.font = `${(height * REF.timerFontSize) / REF.height}px AxFluxoClock, sans-serif`;
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  ctx.fillText(
    referenceTimerText(frame, version),
    width / 2,
    (height * REF.timerCenterY) / REF.height,
  );
  ctx.restore();
}

/** Flatten the provisional cover background once at the job's output resolution. */
export function provisionalArtwork(
  cover: HTMLImageElement,
  width: number,
  height: number,
  style: "local" | "cloud",
): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) throw Error("カバー画像を描画できません。");
  ctx.scale(width / 1920, height / 1080);
  ctx.fillStyle = "black";
  ctx.fillRect(0, 0, 1920, 1080);
  if (style === "cloud") {
    drawBlurredCover(ctx, cover, 1920, 1080, 2150, 1210, 0.7);
    drawAllVersionsCover(ctx, cover, (1920 - 605) / 2, 130, 605);
    ctx.fillStyle = "rgba(0,0,0,.48)";
    ctx.fillRect(96, 842, 1728, 162);
  } else {
    drawBlurredCover(ctx, cover, 1920, 1080, 2080, 1200, 0.65);
    drawAllVersionsCover(ctx, cover, 660, 130, 600);
  }
  return canvas;
}
