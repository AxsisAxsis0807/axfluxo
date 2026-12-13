import { expect, it } from "vitest";
import { advancePcmClock, createAudioPacketTrace } from "../../../src/services/video/local-audio-clock";

it("accepts contiguous PCM blocks with an exact fractional-second boundary", () => {
  const end = advancePcmClock(0, 48000, 0, 32000, 48000);
  expect(advancePcmClock(end, 48000, 2 / 3, 16000, 48000)).toBe(48000);
});

it("rejects a gap or overlap of even one PCM sample", () => {
  for (const start of [799, 801])
    expect(() => advancePcmClock(800, 48000, start / 48000, 100, 48000)).toThrow(/音声時刻/);
});

it("rejects invalid samples and a block past the requested end", () => {
  for (const frames of [0, -1, 1.5, NaN, Infinity])
    expect(() => advancePcmClock(0, 48000, 0, frames, 48000)).toThrow(/音声時刻/);
  expect(() => advancePcmClock(0, 48000, NaN, 1, 48000)).toThrow(/音声時刻/);
  expect(() => advancePcmClock(47000, 48000, 47000 / 48000, 1001, 48000)).toThrow(/音声時刻/);
});

it("summarizes encoder priming and packet end positions without retaining packets", () => {
  const trace = createAudioPacketTrace();
  expect(trace.snapshot()).toEqual({ count: 0, first: null, lastEnd: null, maxEnd: null });
  trace.record(-0.02, 0.02);
  trace.record(0, 1);
  trace.record(0.2, 0.3);
  expect(trace.snapshot()).toEqual({ count: 3, first: -0.02, lastEnd: 0.5, maxEnd: 1 });
});
