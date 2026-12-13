import { afterEach, expect, it, vi } from "vitest";
import { validateLocalOutput } from "../src/services/video/local-output";
vi.mock("../src/services/video/local-output", () => ({
  validateLocalOutput: vi.fn(async () => {}),
}));
import { encodeLocal } from "../src/services/video/local-encode";
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
for (const [cancelDuringRest, timestamped] of [[false, false], [true, false], [false, true]])
  it(`pauses recording and playback during rest (cancel=${cancelDuringRest}, timed=${timestamped})`, async () => {
    vi.useFakeTimers();
    const states: string[] = [],
      tracks = [{ stop: vi.fn(), requestFrame: vi.fn() }];
    let position = 0,
      started = 0,
      playing = false;
    const media = Object.assign(new EventTarget(), {
      style: { cssText: "" },
      src: "",
      ended: false,
      readyState: 0,
      play: async () => {
        if (timestamped) states.push("play");
        playing = true;
        started = Date.now();
      },
      pause: () => {
        if (playing) position += (Date.now() - started) / 1000;
        playing = false;
      },
      load() {
        media.readyState = 0;
        setTimeout(() => {
          media.readyState = 2;
          media.dispatchEvent(new Event("loadeddata"));
        }, 0);
      },
      remove: vi.fn(),
      removeAttribute: vi.fn(),
    });
    Object.defineProperty(media, "currentTime", {
      get: () => position + (playing ? (Date.now() - started) / 1000 : 0),
    });
    const ctx = {};
    const stream = {
      addTrack: vi.fn(),
      getTracks: () => tracks,
      getVideoTracks: () => tracks,
    };
    const canvas = {
      width: 0,
      height: 0,
      getContext: () => ctx,
      captureStream: () => stream,
    };
    vi.stubGlobal("document", {
      createElement: (tag: string) => (tag === "canvas" ? canvas : media),
      body: { append: vi.fn() },
    });
    class Recorder extends EventTarget {
      static isTypeSupported() {
        return true;
      }
      state = "inactive";
      start() {
        this.state = "recording";
        states.push("start");
        this.dispatchEvent(new Event("start"));
      }
      pause() {
        this.state = "paused";
        states.push("pause");
        this.dispatchEvent(new Event("pause"));
      }
      resume() {
        this.state = "recording";
        states.push("resume");
        this.dispatchEvent(new Event("resume"));
      }
      stop() {
        this.state = "inactive";
        states.push("stop");
        this.dispatchEvent(new Event("stop"));
      }
    }
    vi.stubGlobal("MediaRecorder", Recorder);
    const audio = {
      createMediaStreamDestination: () => ({
        stream: { getAudioTracks: () => [] },
      }),
      createMediaElementSource: () => ({
        connect: vi.fn(),
        disconnect: vi.fn(),
      }),
    } as unknown as AudioContext;
    const status = vi.fn(),
      controller = new AbortController(),
      signal = controller.signal;
    const result = encodeLocal(
      {
        filename: "test.mp4",
        timestamped,
        width: 320,
        height: 180,
        pieces: [
          { url: async () => "https://source.test", start: 0, end: 601 },
        ],
        draw: vi.fn(),
      },
      audio,
      signal,
      true,
      { processing: 0 },
      status,
    );
    await vi.advanceTimersByTimeAsync(600_100);
    expect(status).toHaveBeenLastCalledWith(
      "4分休憩中（処理と録画を停止しています）",
    );
    expect(states.at(-1)).toBe("pause");
    if (timestamped)
      expect(states.slice(0, 4)).toEqual(["play", "start", "play", "pause"]);
    const pausedAt = (media as unknown as HTMLVideoElement).currentTime;
    if (cancelDuringRest) {
      const rejected = expect(result).rejects.toThrow("cancelled during rest");
      controller.abort(Error("cancelled during rest"));
      await vi.advanceTimersByTimeAsync(1);
      await rejected;
      expect(tracks[0].stop).toHaveBeenCalled();
      expect(states.at(-1)).toBe("stop");
      return;
    }
    await vi.advanceTimersByTimeAsync(239_000);
    expect((media as unknown as HTMLVideoElement).currentTime).toBe(pausedAt);
    expect(states.at(-1)).toBe("pause");
    await vi.advanceTimersByTimeAsync(2_000);
    expect((await result).filename).toBe("test.mp4");
    expect(tracks[0].requestFrame).toHaveBeenCalled();
    expect(validateLocalOutput).toHaveBeenCalled();
    expect(states.at(-1)).toBe("stop");
    expect(
      (media as unknown as HTMLVideoElement).currentTime,
    ).toBeGreaterThanOrEqual(600.98);
    expect((media as unknown as HTMLVideoElement).currentTime).toBeLessThan(
      601.1,
    );
    expect(tracks[0].stop).toHaveBeenCalled();
  });
