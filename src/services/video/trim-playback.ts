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
  // Positions a dropped write replaced or the engine reported back as stale.
  // An engine can echo one of these later; that is not a new user seek.
  let echoes: number[] = [];
  // Set until the correction is reached or abandoned. Seeks reported while it
  // is set can be the engine's stale positions, not a new user operation.
  let awaitingResult = false;
  let userIntent = false;
  let attempts = 0;
  let deadline = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const MAX_ATTEMPTS = 8;
  const RETRY_MS = 40;
  const RETRY_WINDOW_MS = 2000;
  const near = (a: number, b: number) => Math.abs(a - b) <= 0.00001;
  const expired = () => attempts >= MAX_ATTEMPTS || Date.now() >= deadline;
  const stop = () => {
    correction = null;
    echoes = [];
    awaitingResult = false;
    userIntent = false;
    attempts = 0;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };
  const write = (target: number) => {
    echoes = [video.currentTime];
    awaitingResult = true;
    userIntent = false;
    correction = target;
    attempts = 1;
    deadline = Date.now() + RETRY_WINDOW_MS;
    video.currentTime = target;
    // A write is not guaranteed to dispatch 'seeked'; start the bounded retry
    // here so the first correction can recover from a missing event.
    retryLater();
  };
  // A write made while the decoder is still busy can be dropped too, so check
  // the result later. The attempt count and the deadline stop the loop.
  const retryLater = () => {
    if (correction === null || timer !== null) return;
    timer = setTimeout(() => {
      timer = null;
      if (correction === null) return;
      // While a seek is in flight the decoder can report the target position
      // for a moment. Do not take that as the edge being reached; wait for
      // 'seeked'. A stale position still gets the bounded retry below.
      if (near(correction, video.currentTime)) {
        if (video.seeking) {
          // 'seeking' can stay true across many retries. The time limit must
          // still end the wait, or the loop outlives its 2 second budget.
          if (expired()) stop();
          else retryLater();
        } else stop();
        return;
      }
      if (expired()) {
        stop();
        return;
      }
      attempts++;
      video.currentTime = correction;
      retryLater();
    }, RETRY_MS);
  };
  const echoed = (time: number) => echoes.some((value) => near(time, value));
  const seek = () => {
    if (video.readyState === 0) return;
    const target = clampToTrim(video.currentTime, ranges);
    if (correction !== null) {
      if (near(video.currentTime, correction)) return;
      if (target === video.currentTime) {
        // The playhead sits inside the trim area. Take it as a new user seek,
        // unless it is a position the browser echoed after dropping our write:
        // both the replaced position and a reported stale result count.
        // A report that arrives while our correction is still unanswered is
        // the engine echoing an old position, unless the user just interacted.
        if (echoed(video.currentTime) || (awaitingResult && !userIntent)) {
          retryLater();
          return;
        }
        stop();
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
    // Keep every position the engine reported after a dropped write, so a
    // later echo of an even older value is not taken for a user seek.
    echoes.push(video.currentTime);
    if (echoes.length > 8) echoes.shift();
    awaitingResult = true;
    userIntent = false;
    attempts++;
    video.currentTime = correction;
    // Schedule now: a dropped seek may not dispatch another 'seeked'.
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
  // Native controls and keyboard seeks start with an input event. They are
  // genuine user operations even while a correction is in flight.
  const markIntent = () => {
    userIntent = true;
  };
  video.addEventListener("pointerdown", markIntent);
  video.addEventListener("touchstart", markIntent);
  video.addEventListener("keydown", markIntent);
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
    video.removeEventListener("pointerdown", markIntent);
    video.removeEventListener("touchstart", markIntent);
    video.removeEventListener("keydown", markIntent);
    video.removeEventListener("loadedmetadata", seek);
    video.removeEventListener("play", play);
    video.removeEventListener("seeking", seek);
    video.removeEventListener("seeked", settle);
    video.removeEventListener("timeupdate", tick);
  };
}
