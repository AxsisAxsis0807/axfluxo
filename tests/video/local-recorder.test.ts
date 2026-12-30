import { afterEach, describe, expect, it, vi } from "vitest";
import { transitionRecorder } from "../../src/services/video/local-recorder";

afterEach(() => vi.useRealTimers());

const transitions = [
  ["start", "inactive", "recording"],
  ["pause", "recording", "paused"],
  ["resume", "paused", "recording"],
  ["stop", "recording", "inactive"],
] as const;

describe.each(transitions)("%s", (operation, from, to) => {
  function setup() {
    const recorder = Object.assign(new EventTarget(), {
      state: from as RecordingState,
      [operation]: vi.fn(),
    });
    const controller = new AbortController();
    const pending = transitionRecorder(
      recorder as unknown as MediaRecorder,
      operation,
      controller.signal,
    );
    return { recorder, controller, pending };
  }
  it("waits for the matching native event and state, then ignores duplicates", async () => {
    const { recorder, pending } = setup();
    const acknowledged = vi.fn();
    void pending.then(acknowledged);
    recorder.dispatchEvent(new Event(operation));
    await Promise.resolve();
    expect(acknowledged).not.toHaveBeenCalled();
    recorder.state = to;
    recorder.dispatchEvent(new Event(operation));
    await pending;
    recorder.dispatchEvent(new Event(operation));
    expect(acknowledged).toHaveBeenCalledTimes(1);
  });
  it("times out if the native event never arrives", async () => {
    vi.useFakeTimers();
    const { pending } = setup();
    const stopped = expect(pending).rejects.toThrow("タイムアウト");
    await vi.advanceTimersByTimeAsync(30_000);
    await stopped;
    expect(vi.getTimerCount()).toBe(0);
  });
  it("cancels and releases the timer before a late event", async () => {
    vi.useFakeTimers();
    const { recorder, controller, pending } = setup();
    controller.abort(Error("cancelled"));
    recorder.state = to;
    recorder.dispatchEvent(new Event(operation));
    await expect(pending).rejects.toThrow("cancelled");
    expect(vi.getTimerCount()).toBe(0);
  });
});

it("rejects resume from inactive without calling the native encoder", () => {
  const resume = vi.fn();
  expect(() =>
    transitionRecorder(
      { state: "inactive", resume } as unknown as MediaRecorder,
      "resume",
      new AbortController().signal,
    ),
  ).toThrow("録画の状態");
  expect(resume).not.toHaveBeenCalled();
});

it("supplies post-start frames until the encoder acknowledges start", async () => {
  vi.useFakeTimers();
  const recorder = Object.assign(new EventTarget(), {
    state: "inactive" as RecordingState,
    start: vi.fn(() => { recorder.state = "recording"; }),
  });
  const controller = new AbortController();
  let frames = 0;
  const prime = vi.fn(() => {
    if (++frames === 2) recorder.dispatchEvent(new Event("start"));
  });
  const pending = transitionRecorder(
    recorder as unknown as MediaRecorder, "start", controller.signal, prime,
  );
  expect(recorder.start).toHaveBeenCalledTimes(1);
  expect(prime).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(50);
  await pending;
  await vi.advanceTimersByTimeAsync(200);
  expect(prime).toHaveBeenCalledTimes(2);
  expect(vi.getTimerCount()).toBe(0);
});

it("releases priming after cancellation, timeout or drawing failure", async () => {
  vi.useFakeTimers();
  for (const reason of ["cancel", "timeout", "draw"] as const) {
    const recorder = Object.assign(new EventTarget(), {
      state: "inactive" as RecordingState,
      start: vi.fn(() => { recorder.state = "recording"; }),
    });
    const controller = new AbortController();
    const prime = vi.fn(() => {
      if (reason === "draw") throw Error("draw failure");
    });
    const pending = transitionRecorder(
      recorder as unknown as MediaRecorder, "start", controller.signal, prime,
    );
    const rejected = expect(pending).rejects.toThrow(
      reason === "timeout" ? "タイムアウト" : reason === "draw" ? "draw failure" : "cancel",
    );
    if (reason === "cancel") controller.abort(Error("cancel"));
    if (reason === "timeout") await vi.advanceTimersByTimeAsync(30_000);
    await rejected;
    const count = prime.mock.calls.length;
    await vi.advanceTimersByTimeAsync(200);
    expect(prime).toHaveBeenCalledTimes(count);
    expect(vi.getTimerCount()).toBe(0);
  }
});

it("does not prime after a synchronous start acknowledgement", async () => {
  const recorder = Object.assign(new EventTarget(), {
    state: "inactive" as RecordingState,
    start: vi.fn(() => {
      recorder.state = "recording";
      recorder.dispatchEvent(new Event("start"));
    }),
  });
  const prime = vi.fn();
  await transitionRecorder(
    recorder as unknown as MediaRecorder, "start", new AbortController().signal, prime,
  );
  expect(prime).not.toHaveBeenCalled();
});
