export type TrimRange = { start: number; end: number };
export function trimRanges(items: TrimRange[], duration: number): TrimRange[] {
  const result: TrimRange[] = [];
  for (const item of items
    .filter(
      (r) =>
        Number.isFinite(r.start) && Number.isFinite(r.end) && r.end > r.start,
    )
    .sort((a, b) => a.start - b.start)) {
    const start = Math.max(0, Math.min(duration, item.start));
    const end = Math.max(start, Math.min(duration, item.end));
    if (end <= start) continue;
    const last = result.at(-1);
    if (last && start <= last.end) last.end = Math.max(last.end, end);
    else result.push({ start, end });
  }
  return result.length ? result : [{ start: 0, end: duration }];
}
export function clampToTrim(time: number, ranges: TrimRange[]) {
  if (ranges.some((r) => time >= r.start && time <= r.end)) return time;
  return ranges
    .flatMap((r) => [r.start, r.end])
    .reduce(
      (nearest, edge) =>
        Math.abs(edge - time) < Math.abs(nearest - time) ? edge : nearest,
      ranges[0].start,
    );
}
/** Bind to a preview element only; encoding owns a different media element. */
export function bindTrimPlayback(video: HTMLMediaElement, ranges: TrimRange[]) {
  let frame = 0;
  const start = ranges[0].start,
    end = ranges.at(-1)!.end;
  // WebKit can drop a seek that replaces one still in flight and then report
  // the old position as settled. Keep the edge we asked for across the
  // 'seeking' events of that seek, so 'seeked' can ask once more after the
  // decoder is idle. Drop it for a real user seek, and retry only once.
  let correction: number | null = null;
  let retried = false;
  const write = (target: number) => {
    correction = target;
    retried = false;
    video.currentTime = target;
  };
  const seek = () => {
    if (video.readyState === 0) return;
    const target = clampToTrim(video.currentTime, ranges);
    if (correction !== null) {
      if (Math.abs(video.currentTime - correction) <= 0.00001) return;
      // A new position inside the trim area is a user seek; do not fight it.
      if (target === video.currentTime) {
        correction = null;
        return;
      }
      // Still outside the trim area: wait for 'seeked' to retry once. Do not
      // write the same edge again, or a sync 'seeking' would loop forever.
      if (target === correction) return;
    }
    if (Math.abs(target - video.currentTime) > 0.00001) write(target);
  };
  const settle = () => {
    if (correction === null) return;
    if (Math.abs(correction - video.currentTime) <= 0.00001) {
      correction = null;
      return;
    }
    if (retried) {
      // The browser dropped the edge twice; stop instead of looping.
      correction = null;
      return;
    }
    retried = true;
    video.currentTime = correction;
  };
  const tick = () => {
    if (video.currentTime >= end) {
      if (video.loop && !video.paused) video.currentTime = start;
      else {
        video.pause();
        if (Math.abs(video.currentTime - end) > 0.000001)
          video.currentTime = end;
      }
    } else {
      const previous = ranges.find(
        (r, i) =>
          video.currentTime >= r.end &&
          video.currentTime < (ranges[i + 1]?.start ?? end),
      );
      if (previous)
        video.currentTime = ranges[ranges.indexOf(previous) + 1]?.start ?? end;
      else seek();
    }
  };
  const animate = () => {
    tick();
    if (!video.paused) frame = requestAnimationFrame(animate);
  };
  const play = () => {
    if (video.currentTime >= end - 0.001) video.currentTime = start;
    else seek();
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(animate);
  };
  video.addEventListener("loadedmetadata", seek);
  video.addEventListener("play", play);
  video.addEventListener("seeking", seek);
  video.addEventListener("seeked", settle);
  video.addEventListener("timeupdate", tick);
  seek();
  if (!video.paused) play();
  return () => {
    correction = null;
    retried = false;
    cancelAnimationFrame(frame);
    video.removeEventListener("loadedmetadata", seek);
    video.removeEventListener("play", play);
    video.removeEventListener("seeking", seek);
    video.removeEventListener("seeked", settle);
    video.removeEventListener("timeupdate", tick);
  };
}
