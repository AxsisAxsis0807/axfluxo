import { ALL_VERSIONS_REFERENCE as REF, type AllVersionsLayout } from "../../domain/video/all-versions-reference";
import {
  drawAllVersionsCover,
  drawReferenceFrame,
  loadReferenceFonts,
  referenceArtwork,
  referenceCanvasTitle,
} from "./all-versions-canvas";
import { imageForEncode, type LocalEncodeJob } from "./local-encode";
import { fnfFilenames, FNF_HEADING } from "../../domain/video/fnf-showcase";
import { allVersionsShortJob, validShortRange, type AllVersionsShort } from "./all-versions-short";
import { deferredV4Showcase, musicShowcase } from "./music-showcase";

export type TimelineState = {
  boundarySettings?: import("./track-boundaries").BoundarySettings;
  boundaryPlacement?: import("./track-boundaries").BoundaryPlacement;
  detection?: import("./track-boundaries").BoundaryAnalysis;
  selectedBoundary?: string;
  snapEnabled?: boolean;
  currentUs: number;
  zoom: number;
  gain: number;
  editing: boolean;
  selected: string;
};
export type Source = {
  timeline?: TimelineState;
  id: string;
  file: File;
  url: string;
  duration: number;
  width: number;
  height: number;
  start: number;
  end: number;
  markers: string;
};
export type Range = { id: string; start: number; end: number; name: string };
export const ALL_VERSIONS_FILE_GAP_SECONDS = 0;

type SourceTiming = Pick<Source, "start" | "end" | "duration" | "markers">;

function sourceBounds(s: SourceTiming) {
  if (
    ![s.start, s.end, s.duration].every(Number.isFinite) ||
    s.start < 0 ||
    s.end <= s.start ||
    s.end > s.duration
  )
    throw Error("開始・終了時刻を素材の長さの範囲内で指定してください。");
  const markers = s.markers.trim()
    ? s.markers.split(",").map((v) => Number(v.trim()))
    : [];
  if (
    markers.some(
      (m, i) =>
        !Number.isFinite(m) ||
        m <= s.start ||
        m >= s.end ||
        (i > 0 && m <= markers[i - 1]),
    )
  )
    throw Error(
      "version境界は区間内の秒数を昇順・カンマ区切りで指定してください。",
    );
  return [s.start, ...markers, s.end];
}

export function localIntervals(sources: SourceTiming[], gapBetweenFiles = 0) {
  let offset = 0;
  return sources.flatMap((s, index) => {
    if (index) offset += gapBetweenFiles;
    const bounds = sourceBounds(s);
    const result = bounds.slice(0, -1).map((value, i) => ({
      start: offset + value - s.start,
      end: offset + bounds[i + 1] - s.start,
    }));
    offset += s.end - s.start;
    return result;
  });
}
export type LocalProjectData = {
  rest?: boolean;
  layout?: AllVersionsLayout;
  id: string;
  mode: "all-versions" | "fnf-showcase";
  sources: Source[];
  cover: string;
  coverFile?: File;
  coverId: string;
  short?: AllVersionsShort;
  musicShowcase?: {
    version: 1 | 2;
    title: string;
    individual: boolean;
    /** Legacy recipes use project.short and omit these optional fields. */
    portraits?: AllVersionsShort[];
    individualSourceIds?: string[];
  };
  names: string;
  ranges: Range[];
  username: string;
  scaleFactor: number;
  cropTop: number;
  cropBottom: number;
};
function line(
  ctx: CanvasRenderingContext2D,
  text: string,
  y: number,
  max: number,
  size = 56,
) {
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  do {
    ctx.font = `700 ${size--}px sans-serif`;
  } while (ctx.measureText(text).width > max && size > 10);
  ctx.lineWidth = 6;
  ctx.strokeStyle = "black";
  ctx.fillStyle = "white";
  ctx.strokeText(text, ctx.canvas.width / 2, y, max);
  ctx.fillText(text, ctx.canvas.width / 2, y, max);
}
async function createLocalJobs(
  project: LocalProjectData,
  signal?: AbortSignal,
): Promise<LocalEncodeJob[]> {
  signal?.throwIfAborted();
  const {
    sources,
    names,
    username,
    cropTop,
    cropBottom,
    scaleFactor,
    ranges,
    cover,
    mode,
  } = project;
  const fnf = mode === "fnf-showcase";
  if (!sources.length) throw Error("素材を選択してください。");
  if (fnf) {
    const source = sources[0];
    if (!/^@\S+$/.test(username))
      throw Error("@から始まるユーザー名を入力してください。");
    if (
      ![cropTop, cropBottom].every((v) => Number.isInteger(v) && v >= 0) ||
      cropTop + cropBottom >= source.height
    )
      throw Error("crop後に映像が残る値を指定してください。");
    if (
      !ranges.length ||
      ranges.some(
        (r) =>
          !r.name.trim() ||
          ![r.start, r.end].every(Number.isFinite) ||
          r.start < 0 ||
          r.end <= r.start ||
          r.end > source.duration,
      )
    )
      throw Error("各rangeの譜面名と開始・終了時刻を確認してください。");
    const ordered = [...ranges].sort((a, b) => a.start - b.start),
      filenames = fnfFilenames(ordered.map((r) => r.name));
    const cropped = source.height - cropTop - cropBottom,
      scale =
        Math.min(1080 / source.width, 1400 / cropped) *
        Math.min(2, Math.max(0.1, scaleFactor)),
      w = source.width * scale,
      h = cropped * scale;
    return ordered.map((range, i) => ({
      filename: filenames[i],
      width: 1080,
      height: 1920,
      pieces: [
        {
          file: source.file,
          url: async () => source.url,
          start: range.start,
          end: range.end,
        },
      ],
      draw: (ctx, media) => {
        ctx.fillStyle = "black";
        ctx.fillRect(0, 0, 1080, 1920);
        ctx.drawImage(
          media,
          0,
          cropTop,
          source.width,
          cropped,
          (1080 - w) / 2,
          (1920 - h) / 2,
          w,
          h,
        );
        line(ctx, FNF_HEADING, 130, 1000, 46);
        line(ctx, range.name, 240, 1000, 44);
        line(ctx, username, 1770, 1000, 64);
      },
    }));
  }
  const intervals = localIntervals(sources, ALL_VERSIONS_FILE_GAP_SECONDS),
    labels = names.replace(/\r\n?/g, "\n").split("\n");
  if (labels.length !== intervals.length || labels.some((v) => !v.trim()))
    throw Error(
      `名前をversion数（${intervals.length}）と同じ行数で入力してください。複数のVersion名にはVersion境界の設定が必要です。`,
    );
  const image = cover ? await imageForEncode(cover, signal) : null;
  signal?.throwIfAborted();
  const width = 1920;
  const height = 1080;
  const reference = project.layout !== "provisional-v1";
  if (!reference && !image) throw Error("カバー画像を選択してください。");
  // Do not allocate a full-size artwork canvas for a request waiting on fonts.
  if (reference) await loadReferenceFonts(labels, signal);
  signal?.throwIfAborted();
  const artwork = reference ? await referenceArtwork(image, width, height, true, signal) : null;
  signal?.throwIfAborted();
  const drawTitle = referenceCanvasTitle(labels);
  const versions = intervals.map(({ start, end }) => ({
    startFrame: Math.round(start * 60),
    endFrame: Math.round(end * 60),
  }));
  const jobs: LocalEncodeJob[] = [
    {
      filename: "All Versions.mp4",
      gapBetweenPiecesSeconds: ALL_VERSIONS_FILE_GAP_SECONDS,
      timestamped: true,
      width: 1920,
      height: 1080,
      pieces: sources.map((s) => ({
        file: s.file,
        url: async () => s.url,
        start: s.start,
        end: s.end,
        sourceDuration: s.duration,
      })),
      draw: (ctx, _media, seconds) => {
        if (artwork) {
          drawReferenceFrame(ctx, artwork, Math.round(seconds * 60), versions, REF, drawTitle);
          return;
        }
        if (!image) return;
        ctx.fillStyle = "black";
        ctx.fillRect(0, 0, 1920, 1080);
        ctx.save();
        ctx.globalAlpha = 0.65;
        ctx.filter = "blur(24px)";
        const scale = Math.max(2080 / image.width, 1200 / image.height);
        ctx.drawImage(
          image,
          (1920 - image.width * scale) / 2,
          (1080 - image.height * scale) / 2,
          image.width * scale,
          image.height * scale,
        );
        ctx.restore();
        drawAllVersionsCover(ctx, image, 660, 130, 600);
        const i = intervals.findIndex(
          (v) => seconds >= v.start && seconds < v.end,
        );
        if (i >= 0) {
          ctx.save();
          ctx.globalAlpha = Math.max(
            0,
            Math.min(
              1,
              (seconds - intervals[i].start) / 0.15,
              (intervals[i].end - seconds) / 0.15,
            ),
          );
          line(ctx, labels[i], 920, 1728, 80);
          ctx.restore();
        }
      },
    },
  ];
  // Index 0 is the existing full mix, index 1 the short when selected.
  // Previously reserved jobs have no showcase recipe and keep their old renderer.
  const settings = project.musicShowcase;
  const needsShowcase = settings && (
    project.short || settings.portraits?.length ||
    (settings.individual && (!settings.individualSourceIds || settings.individualSourceIds.length))
  );
  // V4-specific assets are needed only when a V4 job actually runs, never
  // while admitting or restoring the immutable batch (including its full mix).
  const makeShowcase = settings && image && needsShowcase
    ? settings.version === 2
      ? deferredV4Showcase(image, settings.title.trim(), settings.individual)
      : await musicShowcase(image, settings.title.trim(), settings.individual, false, signal)
    : undefined;
  signal?.throwIfAborted();
  if (project.short && image) {
    const short = project.short;
    const source = sources.find((item) => item.id === short.sourceId);
    if (!source) throw Error("ショート動画の音源がありません。");
    jobs.push(makeShowcase
      ? makeShowcase(source, short.start, short.end, "portrait", "All Versions Short.mp4")
      : allVersionsShortJob(short, source, image));
  }
  if (settings?.portraits && makeShowcase) {
    for (let i = 0; i < sources.length; i++) {
      const source = sources[i];
      const short = settings.portraits.find(item => item.sourceId === source.id);
      if (!short) continue;
      const name = source.file.name.replace(/\.[^.]+$/, "").replace(/[\u0000-\u001f\/\\:*?"<>|]/g, "_");
      const filename = `${String(i + 1).padStart(2, "0")} ${Array.from(name).slice(0, 100).join("")} Short.mp4`;
      jobs.push(makeShowcase(source, short.start, short.end, "portrait", filename));
    }
  }
  if (settings?.individual && makeShowcase) {
    let i = 0;
    for (const source of sources) {
      const bounds = sourceBounds(source);
      for (let j = 1; j < bounds.length; j++) {
        const name = labels[i].trim().replace(/[\u0000-\u001f\/\\:*?"<>|]/g, "_");
        const filename = `${String(i + 1).padStart(2, "0")} ${Array.from(name).slice(0, 110).join("")}.mp4`;
        if (!settings.individualSourceIds || settings.individualSourceIds.includes(source.id))
          jobs.push(makeShowcase(source, bounds[j - 1], bounds[j], "landscape", filename));
        i++;
      }
    }
  }
  return jobs;
}

export async function buildLocalJobs(
  value: LocalProjectData,
  signal?: AbortSignal,
): Promise<LocalEncodeJob[]> {
  signal?.throwIfAborted();
  const issue = localProjectIssue(value);
  if (issue) throw Error(issue);
  const project = {
    ...value,
    ...(value.short ? { short: { ...value.short } } : {}),
    ...(value.musicShowcase ? { musicShowcase: {
      ...value.musicShowcase,
      ...(value.musicShowcase.portraits ? { portraits: value.musicShowcase.portraits.map(item => ({ ...item })) } : {}),
      ...(value.musicShowcase.individualSourceIds ? { individualSourceIds: [...value.musicShowcase.individualSourceIds] } : {}),
    } } : {}),
    sources: value.sources.map((s) => ({ ...s })),
    ranges: value.ranges.map((r) => ({ ...r })),
  };
  const jobs = await createLocalJobs(project, signal);
  signal?.throwIfAborted();
  return jobs.map((job, index) => ({ ...job, recovery: { project, index } }));
}

/** Safe to call during rendering even while numeric inputs are incomplete. */
export function localProjectIssue(project: LocalProjectData): string {
  try {
    if (!project.sources.length) return "素材を選択してください。";
    if (project.mode === "all-versions") {
      const count = localIntervals(project.sources).length;
      const labels = project.names.replace(/\r\n?/g, "\n").split("\n");
      if (labels.length !== count || labels.some((label) => !label.trim()))
        return `Version名は${count}行必要です。1つの素材に複数の名前を付ける場合は、Version境界を設定してください。`;
      if (project.layout === "provisional-v1" && !project.cover) return "カバー画像を選択してください。";
      if (project.musicShowcase && ((project.musicShowcase.version !== 1 && project.musicShowcase.version !== 2) || !project.cover ||
        !project.musicShowcase.title.trim()))
        return "曲紹介動画の曲名とカバー画像を指定してください。";
      const settings = project.musicShowcase;
      if (settings?.portraits) {
        if (project.short || new Set(settings.portraits.map(item => item.sourceId)).size !== settings.portraits.length)
          return "縦型動画の予約が重複しています。";
        for (const item of settings.portraits) {
          const source = project.sources.find(s => s.id === item.sourceId);
          if (!source || !item.title.trim() || !validShortRange(item, source.duration))
            return "縦型動画の開始・終了を音源の範囲内で指定してください。";
        }
      }
      if (settings?.individualSourceIds && (
        new Set(settings.individualSourceIds).size !== settings.individualSourceIds.length ||
        settings.individualSourceIds.some(id => !project.sources.some(s => s.id === id))
      )) return "個別横動画の音源設定を確認してください。";
      if (project.short) {
        const source = project.sources.find((item) => item.id === project.short?.sourceId);
        if (!project.cover || !project.short.title.trim())
          return "ショート動画の曲名とカバー画像を指定してください。";
        if (!source || !validShortRange(project.short, source.duration))
          return "ショート動画の開始・終了を音源の範囲内で指定してください。";
      }
    } else {
      const source = project.sources[0];
      if (!/^@\S+$/.test(project.username))
        return "@から始まるユーザー名を入力してください。";
      if (
        !Number.isFinite(project.scaleFactor) ||
        project.scaleFactor < 0.1 ||
        project.scaleFactor > 2
      )
        return "映像スケールは0.1〜2で指定してください。";
      if (
        ![project.cropTop, project.cropBottom].every(
          (v) => Number.isInteger(v) && v >= 0,
        ) ||
        project.cropTop + project.cropBottom >= source.height
      )
        return "crop後に映像が残る値を指定してください。";
      if (
        !project.ranges.length ||
        project.ranges.some(
          (r) =>
            !r.name.trim() ||
            ![r.start, r.end].every(Number.isFinite) ||
            r.start < 0 ||
            r.end <= r.start ||
            r.end > source.duration,
        )
      )
        return "各rangeの譜面名と開始・終了時刻を確認してください。";
    }
    return "";
  } catch (error) {
    return error instanceof Error
      ? error.message
      : "編集内容を確認してください。";
  }
}
