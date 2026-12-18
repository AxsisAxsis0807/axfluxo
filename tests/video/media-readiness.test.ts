import { afterEach, expect, it, vi } from "vitest";
import { waitForMediaState } from "../../src/services/video/media-readiness";

afterEach(() => vi.useRealTimers());

function source() {
  return Object.assign(new EventTarget(), { readyState: 0, duration: NaN, error: null });
}

it("waits through missing duration on loadedmetadata and accepts durationchange", async () => {
  const media = source();
  const ready = waitForMediaState(media as unknown as HTMLMediaElement,
    () => media.readyState >= 1 && Number.isFinite(media.duration),
    undefined, () => {}, "timeout", "error");
  media.readyState = 1;
  media.dispatchEvent(new Event("loadedmetadata"));
  media.duration = 2;
  media.dispatchEvent(new Event("durationchange"));
  await ready;
});

it("detects readiness without a native notification and clears its timers", async () => {
  vi.useFakeTimers();
  const media = source();
  const ready = waitForMediaState(media as unknown as HTMLMediaElement,
    () => media.readyState >= 2, undefined, () => {}, "timeout", "error");
  media.readyState = 2;
  await vi.advanceTimersByTimeAsync(100);
  await ready;
  expect(vi.getTimerCount()).toBe(0);
});

it("rejects a stalled source or abort and detaches all timers", async () => {
  vi.useFakeTimers();
  const media = source();
  const controller = new AbortController();
  const wait = (signal?: AbortSignal) => waitForMediaState(
    media as unknown as HTMLMediaElement, () => false, signal, () => {}, "timeout", "error");
  const timeout = expect(wait()).rejects.toThrow("timeout");
  await vi.advanceTimersByTimeAsync(30_000);
  await timeout;
  const aborted = expect(wait(controller.signal)).rejects.toThrow("cancelled");
  controller.abort(Error("cancelled"));
  await aborted;
  expect(vi.getTimerCount()).toBe(0);
});
