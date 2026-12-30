import { expect, it, vi } from "vitest";
import {
  trimRanges,
  clampToTrim,
  bindTrimPlayback,
} from "../../../src/services/video/trim-playback";
it("normalizes disjoint source ranges and clamps seeks without changing the source time axis", () => {
  const ranges = trimRanges(
    [
      { start: 120, end: 200 },
      { start: 300, end: 480 },
    ],
    600,
  );
  expect(clampToTrim(0, ranges)).toBe(120);
  expect(clampToTrim(600, ranges)).toBe(480);
  expect(clampToTrim(310, ranges)).toBe(310);
  expect(clampToTrim(220, ranges)).toBe(200);
  expect(
    trimRanges(
      [
        { start: 120, end: 200 },
        { start: 150, end: 300 },
      ],
      250,
    ),
  ).toEqual([{ start: 120, end: 250 }]);
});
it("retains tiny nonzero amplitudes in high-resolution source windows", async () => {
  const { PeakAccumulator } =
    await import("../../../src/services/video/local-waveform");
  const accumulator = new PeakAccumulator(1, 1 / 48000);
  accumulator.add([new Float32Array([0, 0.000001, -0.5])], 48000, 0.25);
  expect(accumulator.step).toBeLessThan(0.001);
  expect(accumulator.peaks.some((p) => p > 0 && p < 0.00001)).toBe(true);
  expect(accumulator.peaks.some((p) => p === -0.5)).toBe(true);
  expect(accumulator.peaks.length).toBeLessThanOrEqual(40002);
});

it("re-applies the clamp when the browser drops a superseded seek", () => {
  // WebKit accepts a seek, dispatches 'seeking', and can then drop that seek
  // when the handler asks for the trimmed edge instead. It reports the old
  // position through 'seeked'. The playhead must still land on the edge.
  vi.stubGlobal("cancelAnimationFrame", () => {});
  try {
    const target = new EventTarget();
    let time = 3,
      inSeek = false,
      dropped = false;
    Object.defineProperties(target, {
      currentTime: {
        get: () => time,
        set: (value: number) => {
          if (inSeek) {
            dropped = true;
            return;
          }
          const previous = time;
          time = value;
          inSeek = true;
          target.dispatchEvent(new Event("seeking"));
          inSeek = false;
          if (dropped) {
            dropped = false;
            time = previous;
          }
          target.dispatchEvent(new Event("seeked"));
        },
      },
      paused: { value: true },
      loop: { value: false },
      readyState: { value: 1 },
      pause: { value: () => {} },
    });
    const release = bindTrimPlayback(target as HTMLVideoElement, [
      { start: 2, end: 6 },
    ]);
    (target as HTMLVideoElement).currentTime = 0;
    expect(time).toBe(2);
    release();
  } finally {
    vi.unstubAllGlobals();
  }
});
it("keeps the trim edge across repeated 'seeking' events before a stale 'seeked'", () => {
  // Event order taken from the WebKit failure log: currentTime 0, clamped to 1,
  // two 'seeking' events at the edge, then 'seeked' at the old position
  // 2.067187967. The playhead must still land on the edge.
  vi.stubGlobal("cancelAnimationFrame", () => {});
  try {
    const target = new EventTarget();
    let time = 0;
    Object.defineProperties(target, {
      currentTime: {
        get: () => time,
        set: (value: number) => {
          time = value;
        },
      },
      paused: { value: true },
      loop: { value: false },
      readyState: { value: 1 },
      pause: { value: () => {} },
    });
    const release = bindTrimPlayback(target as HTMLVideoElement, [
      { start: 1, end: 6 },
    ]);
    expect(time).toBe(1);
    target.dispatchEvent(new Event("seeking"));
    target.dispatchEvent(new Event("seeking"));
    expect(time).toBe(1);
    time = 2.067187967;
    target.dispatchEvent(new Event("seeked"));
    expect(time).toBe(1);
    release();
  } finally {
    vi.unstubAllGlobals();
  }
});
it("lets a new user seek inside the trim area replace a pending correction", () => {
  vi.stubGlobal("cancelAnimationFrame", () => {});
  try {
    const target = new EventTarget();
    let time = 0,
      writes = 0;
    Object.defineProperties(target, {
      currentTime: {
        get: () => time,
        set: (value: number) => {
          time = value;
          writes++;
        },
      },
      paused: { value: true },
      loop: { value: false },
      readyState: { value: 1 },
      pause: { value: () => {} },
    });
    const release = bindTrimPlayback(target as HTMLVideoElement, [
      { start: 1, end: 6 },
    ]);
    expect(writes).toBe(1);
    target.dispatchEvent(new Event("pointerdown"));
    time = 3;
    target.dispatchEvent(new Event("seeking"));
    target.dispatchEvent(new Event("seeked"));
    expect(time).toBe(3);
    expect(writes).toBe(1);
    release();
  } finally {
    vi.unstubAllGlobals();
  }
});
it("bounds the retries of a dropped clamp and does not loop", () => {
  vi.stubGlobal("cancelAnimationFrame", () => {});
  try {
    const target = new EventTarget();
    let time = 0,
      writes = 0;
    Object.defineProperties(target, {
      currentTime: {
        get: () => time,
        set: (value: number) => {
          time = value;
          writes++;
        },
      },
      paused: { value: true },
      loop: { value: false },
      readyState: { value: 1 },
      pause: { value: () => {} },
    });
    const release = bindTrimPlayback(target as HTMLVideoElement, [
      { start: 1, end: 6 },
    ]);
    target.dispatchEvent(new Event("seeking"));
    target.dispatchEvent(new Event("seeking"));
    expect(writes).toBe(1);
    time = 2.067187967;
    target.dispatchEvent(new Event("seeked"));
    expect(time).toBe(1);
    expect(writes).toBe(2);
    // The browser drops the edge again and again: retries must stop.
    for (let i = 0; i < 12; i++) {
      time = 2.067187967;
      target.dispatchEvent(new Event("seeked"));
    }
    expect(writes).toBeLessThanOrEqual(8);
    const settled = writes;
    time = 2.067187967;
    target.dispatchEvent(new Event("seeked"));
    expect(writes).toBe(settled);
    release();
  } finally {
    vi.unstubAllGlobals();
  }
});
it("holds no correction after the listeners are released", () => {
  vi.stubGlobal("cancelAnimationFrame", () => {});
  try {
    const target = new EventTarget();
    let time = 0,
      writes = 0;
    Object.defineProperties(target, {
      currentTime: {
        get: () => time,
        set: (value: number) => {
          time = value;
          writes++;
        },
      },
      paused: { value: true },
      loop: { value: false },
      readyState: { value: 1 },
      pause: { value: () => {} },
    });
    const release = bindTrimPlayback(target as HTMLVideoElement, [
      { start: 1, end: 6 },
    ]);
    release();
    time = 0.5;
    target.dispatchEvent(new Event("seeking"));
    target.dispatchEvent(new Event("seeked"));
    expect(time).toBe(0.5);
    expect(writes).toBe(1);
  } finally {
    vi.unstubAllGlobals();
  }
});
it("keeps the correction when the decoder reports the target while still seeking", () => {
  // The decoder can report the target position for a moment while a seek is
  // in flight. The retry timer must not take that as the edge being reached.
  // If it does, a dropped seek loses the correction before 'seeked' retries.
  vi.stubGlobal("cancelAnimationFrame", () => {});
  vi.useFakeTimers();
  try {
    const target = new EventTarget();
    let time = 0,
      seeking = false;
    Object.defineProperties(target, {
      currentTime: {
        get: () => time,
        set: (value: number) => {
          time = value;
        },
      },
      paused: { value: true },
      loop: { value: false },
      readyState: { value: 1 },
      seeking: { get: () => seeking },
      pause: { value: () => {} },
    });
    const release = bindTrimPlayback(target as HTMLVideoElement, [
      { start: 1, end: 6 },
    ]);
    expect(time).toBe(1);
    // The browser drops the seek and reports the old position.
    time = 2.067187967;
    target.dispatchEvent(new Event("seeked"));
    expect(time).toBe(1);
    // The retry write starts a seek. The decoder reports the target before
    // the seek finishes, so the edge is not reached yet.
    seeking = true;
    time = 1;
    vi.advanceTimersByTime(40);
    expect(time).toBe(1);
    // The seek fails again and reports the old position.
    seeking = false;
    time = 2.067187967;
    target.dispatchEvent(new Event("seeked"));
    expect(time).toBe(1);
    release();
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
it("retries the clamp while a superseded seek is still in flight", () => {
  // A dropped seek must still get the bounded retry when the decoder reports
  // a stale position before it reports the seek as finished.
  vi.stubGlobal("cancelAnimationFrame", () => {});
  vi.useFakeTimers();
  try {
    const target = new EventTarget();
    let time = 0,
      seeking = false;
    Object.defineProperties(target, {
      currentTime: {
        get: () => time,
        set: (value: number) => {
          time = value;
        },
      },
      paused: { value: true },
      loop: { value: false },
      readyState: { value: 1 },
      seeking: { get: () => seeking },
      pause: { value: () => {} },
    });
    const release = bindTrimPlayback(target as HTMLVideoElement, [
      { start: 2, end: 6 },
    ]);
    expect(time).toBe(2);
    time = 3;
    target.dispatchEvent(new Event("seeked"));
    expect(time).toBe(2);
    seeking = true;
    time = 3;
    vi.advanceTimersByTime(40);
    expect(time).toBe(2);
    seeking = false;
    time = 2;
    target.dispatchEvent(new Event("seeked"));
    expect(time).toBe(2);
    release();
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
it("does not repeatedly seek to an already reached end boundary", () => {
  vi.stubGlobal("cancelAnimationFrame", () => {});
  try {
    const target = new EventTarget();
    let time = 6,
      writes = 0;
    Object.defineProperties(target, {
      currentTime: {
        get: () => time,
        set: (value: number) => {
          time = value;
          writes++;
        },
      },
      paused: { value: true },
      loop: { value: false },
      readyState: { value: 1 },
      pause: { value: () => {} },
    });
    const release = bindTrimPlayback(target as HTMLVideoElement, [
      { start: 2, end: 6 },
    ]);
    target.dispatchEvent(new Event("timeupdate"));
    target.dispatchEvent(new Event("timeupdate"));
    expect(writes).toBe(0);
    time = 6.01;
    target.dispatchEvent(new Event("timeupdate"));
    expect(time).toBe(6);
    expect(writes).toBe(1);
    release();
  } finally {
    vi.unstubAllGlobals();
  }
});
it("starts the bounded retry on the first correction even without a 'seeked' event", () => {
  // AV-01: a dropped first write must still be corrected when the engine never
  // dispatches 'seeked' for it.
  vi.stubGlobal("cancelAnimationFrame", () => {});
  vi.useFakeTimers();
  try {
    const target = new EventTarget();
    let time = 0,
      writes = 0;
    Object.defineProperties(target, {
      currentTime: {
        get: () => time,
        set: (value: number) => {
          time = value;
          writes++;
          // The engine drops this seek and restores the old position shortly
          // after the write, without any 'seeked' notification.
          const previous = value === 1 ? 0 : value;
          setTimeout(() => { time = previous; }, 0);
        },
      },
      paused: { value: true },
      loop: { value: false },
      readyState: { value: 1 },
      seeking: { value: false },
      pause: { value: () => {} },
    });
    const release = bindTrimPlayback(target as HTMLVideoElement, [
      { start: 1, end: 6 },
    ]);
    expect(writes).toBe(1);
    vi.advanceTimersByTime(1);
    expect(writes).toBe(1);
    vi.advanceTimersByTime(40);
    expect(writes).toBeGreaterThan(1);
    release();
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it("ends the retry when 'seeking' never clears, instead of rescheduling forever", () => {
  // AV-02: 'seeking' can remain true across retries. The 2 second window and
  // the attempt cap must still stop the loop.
  vi.stubGlobal("cancelAnimationFrame", () => {});
  vi.useFakeTimers();
  try {
    const target = new EventTarget();
    let time = 0,
      writes = 0,
      seeking = false;
    Object.defineProperties(target, {
      currentTime: {
        get: () => time,
        set: (value: number) => {
          time = value;
          writes++;
        },
      },
      paused: { value: true },
      loop: { value: false },
      readyState: { value: 1 },
      seeking: { get: () => seeking },
      pause: { value: () => {} },
    });
    const release = bindTrimPlayback(target as HTMLVideoElement, [
      { start: 1, end: 6 },
    ]);
    expect(writes).toBe(1);
    // The engine answers with a stale position, so a bounded retry starts.
    time = 3;
    target.dispatchEvent(new Event("seeked"));
    expect(writes).toBe(2);
    // Then the seek never finishes and keeps reporting the target.
    seeking = true;
    time = 1;
    vi.advanceTimersByTime(3000);
    expect(writes).toBe(2);
    expect(vi.getTimerCount()).toBe(0);
    release();
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it("keeps the correction when the engine echoes an older position after a retry", () => {
  // AV-03: a retry replaces the recorded stale position. A later echo of the
  // original position is still the engine, not a new user seek.
  vi.stubGlobal("cancelAnimationFrame", () => {});
  vi.useFakeTimers();
  try {
    const target = new EventTarget();
    let time = 0,
      writes = 0;
    Object.defineProperties(target, {
      currentTime: {
        get: () => time,
        set: (value: number) => {
          time = value;
          writes++;
        },
      },
      paused: { value: true },
      loop: { value: false },
      readyState: { value: 1 },
      seeking: { value: false },
      pause: { value: () => {} },
    });
    const release = bindTrimPlayback(target as HTMLVideoElement, [
      { start: 2, end: 6 },
    ]);
    expect(time).toBe(2);
    // The engine reports a stale position inside the trim area.
    time = 3;
    target.dispatchEvent(new Event("seeked"));
    expect(time).toBe(2);
    const afterRetry = writes;
    // Then it echoes the original position that the correction replaced.
    time = 0;
    target.dispatchEvent(new Event("seeking"));
    expect(writes).toBe(afterRetry);
    vi.advanceTimersByTime(40);
    expect(time).toBe(2);
    expect(writes).toBe(afterRetry + 1);
    release();
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it("does not drop the correction for a stale position reported during the seek", () => {
  // AV-03: before the engine answers, it can report an old position inside the
  // trim area. That is not a new user seek.
  vi.stubGlobal("cancelAnimationFrame", () => {});
  vi.useFakeTimers();
  try {
    const target = new EventTarget();
    let time = 0,
      writes = 0;
    Object.defineProperties(target, {
      currentTime: {
        get: () => time,
        set: (value: number) => {
          time = value;
          writes++;
        },
      },
      paused: { value: true },
      loop: { value: false },
      readyState: { value: 1 },
      seeking: { value: true },
      pause: { value: () => {} },
    });
    const release = bindTrimPlayback(target as HTMLVideoElement, [
      { start: 2, end: 6 },
    ]);
    expect(writes).toBe(1);
    // A stale position inside the trim area arrives while the seek is pending.
    time = 3;
    target.dispatchEvent(new Event("seeking"));
    expect(writes).toBe(1);
    vi.advanceTimersByTime(40);
    expect(time).toBe(2);
    release();
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it("allows an explicit user seek to a previously echoed in-range position", () => {
  vi.stubGlobal("cancelAnimationFrame", () => {});
  vi.useFakeTimers();
  try {
    const target = new EventTarget();
    let time = 0;
    let writes = 0;
    Object.defineProperties(target, {
      currentTime: {
        get: () => time,
        set: (value: number) => {
          time = value;
          writes++;
        },
      },
      paused: { value: true },
      loop: { value: false },
      readyState: { value: 1 },
      seeking: { value: false },
      pause: { value: () => {} },
    });
    const release = bindTrimPlayback(target as HTMLVideoElement, [
      { start: 2, end: 6 },
    ]);
    try {
      time = 3;
      target.dispatchEvent(new Event("seeked"));
      expect(time).toBe(2);
      const afterRetry = writes;
      target.dispatchEvent(new Event("pointerdown"));
      time = 3;
      target.dispatchEvent(new Event("seeking"));
      target.dispatchEvent(new Event("seeked"));
      vi.advanceTimersByTime(100);
      expect(time).toBe(3);
      expect(writes).toBe(afterRetry);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      release();
    }
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
