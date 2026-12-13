import { describe, expect, it } from "vitest";
import { opusPacketSamples } from "../../src/services/video/local-timed-opus";

describe("Opus packet clock", () => {
  it("reads the packet's encoded frame length instead of an unreliable browser duration", () => {
    expect(opusPacketSamples(new Uint8Array([0x08]))).toBe(960); // SILK 20ms
    expect(opusPacketSamples(new Uint8Array([0x80]))).toBe(120); // CELT 2.5ms
    expect(opusPacketSamples(new Uint8Array([0x09]))).toBe(1920); // two 20ms frames
    expect(opusPacketSamples(new Uint8Array([0x0b, 3]))).toBe(2880); // three 20ms frames
  });

  it("rejects empty, incomplete and overlong packets", () => {
    expect(() => opusPacketSamples(new Uint8Array())).toThrow();
    expect(() => opusPacketSamples(new Uint8Array([0x0b]))).toThrow();
    expect(() => opusPacketSamples(new Uint8Array([0x0b, 0]))).toThrow();
    expect(() => opusPacketSamples(new Uint8Array([0x0b, 7]))).toThrow();
  });
});
