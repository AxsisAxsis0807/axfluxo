import { afterEach, describe, expect, it, vi } from "vitest";
import { awaitPlayback } from "../../src/services/video/local-encode";

afterEach(() => vi.useRealTimers());

describe("native playback acknowledgement", () => {
  it("rejects a pending play after 30 seconds and ignores late completion", async () => {
    vi.useFakeTimers();
    let complete!: () => void;
    const play = vi.fn(() => new Promise<void>((resolve) => { complete = resolve; }));
    const result = awaitPlayback({ play }, new AbortController().signal);
    const check = expect(result).rejects.toThrow("タイムアウト");
    await vi.advanceTimersByTimeAsync(30_000);
    await check;
    complete();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("clears the timer on successful playback", async () => {
    vi.useFakeTimers();
    await awaitPlayback({ play: () => Promise.resolve() }, new AbortController().signal);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("preserves the native rejection for gesture handling", async () => {
    vi.useFakeTimers();
    const error = new DOMException("gesture required", "NotAllowedError");
    await expect(awaitPlayback({ play: () => Promise.reject(error) }, new AbortController().signal)).rejects.toBe(error);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("cancels pending playback and clears the timer", async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const result = awaitPlayback({ play: () => new Promise<void>(() => {}) }, controller.signal);
    const reason = Error("cancelled");
    const check = expect(result).rejects.toBe(reason);
    controller.abort(reason);
    await check;
    expect(vi.getTimerCount()).toBe(0);
  });
});
