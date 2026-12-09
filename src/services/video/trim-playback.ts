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
  // 'seeking' events of that seek, so 'seeked' can ask again after the decoder
  // is idle. A new user seek drops it, and the retries are bounded.
  let correction: number | null = null;
  let rejected: number | null = null;
  let attempts = 0;
  let deadline = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const MAX_ATTEMPTS = 8;
  const near = (a: number, b: number) => Math.abs(a - b) <= 0.00001;
  const stop = () => {
    correction = null;
    rejected = null;
    attempts = 0;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };
  const write = (target: number) => {
    correction = target;
    rejected = null;
    attempts = 1;
    deadline = Date.now() + 2000;
    video.currentTime = target;
  };
  // A write made while the decoder is still busy can be dropped too, so check
  // the result later. The attempt count and the deadline stop the loop.
  const retryLater = () => {
    if (correction === null || timer !== null) return;
    timer = setTimeout(() => {
      timer = null;
      if (correction === null) return;
      // While a seek is in flight the decoder can report the target position
      // for a moment. Do not take that as the edge being reached, or a dropped
      // seek would lose the correction before 'seeked' can retry it.
      if (video.seeking) {
        if (attempts >= MAX_ATTEMPTS || Date.now() > deadline) {
          stop();
          return;
        }
        retryLater();
        return;
      }
      if (near(correction, video.currentTime)) {
        stop();
        return;
      }
      if (attempts >= MAX_ATTEMPTS || Date.now() > deadline) {
        stop();
        return;
      }
      attempts++;
      video.currentTime = correction;
      retryLater();
    }, 40);
  };
  const seek = () => {
    if (video.readyState === 0) return;
    const target = clampToTrim(video.currentTime, ranges);
    if (correction !== null) {
      if (near(video.currentTime, correction)) return;
      if (target === video.currentTime) {
        // The playhead sits inside the trim area. Take it as a new user seek,
        // unless it is the stale position WebKit echoed back to us.
        if (rejected === null || !near(video.currentTime, rejected)) stop();
        return;
      }
      // Still outside the trim area: wait for 'seeked' to retry. Do not write
      // the same edge again here, or a sync 'seeking' would loop forever.
      if (target === correction) return;
    }
    if (!near(target, video.currentTime)) write(target);
  };
  const settle = () => {
    if (correction === null) return;
    if (near(correction, video.currentTime)) {
      stop();
      return;
    }
    if (attempts >= MAX_ATTEMPTS || Date.now() > deadline) {
      stop();
      return;
    }
    rejected = video.currentTime;
    attempts++;
    video.currentTime = correction;
    retryLater();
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
    stop();
    cancelAnimationFrame(frame);
    video.removeEventListener("loadedmetadata", seek);
    video.removeEventListener("play", play);
    video.removeEventListener("seeking", seek);
    video.removeEventListener("seeked", settle);
    video.removeEventListener("timeupdate", tick);
  };
}
