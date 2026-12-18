import { expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { validateLocalOutput } from "../../src/services/video/local-output";
it("accepts real video/audio packets and rejects a nonempty audio-only MP4 before completion", async () => {
  const dir = await mkdtemp(join(tmpdir(), "validate-local-"));
  try {
    const good = join(dir, "good.mp4"),
      bad = join(dir, "audio.m4a");
    execFileSync("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=blue:size=16x16:rate=30:duration=1",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=1",
      "-c:v",
      "libx264",
      "-threads",
      "1",
      "-c:a",
      "aac",
      "-y",
      good,
    ]);
    execFileSync("ffmpeg", [
      "-v",
      "error",
      "-i",
      good,
      "-vn",
      "-c:a",
      "copy",
      "-y",
      bad,
    ]);
    const signal = new AbortController().signal;
    await expect(
      validateLocalOutput(new Blob([await readFile(good)]), signal),
    ).resolves.toBeUndefined();
    await expect(
      validateLocalOutput(new Blob([await readFile(bad)]), signal),
    ).rejects.toThrow("映像または音声");
    await expect(
      validateLocalOutput(
        new Blob([await readFile(good)], { type: "video/webm" }),
        signal,
      ),
    ).rejects.toThrow("形式が要求した形式と一致しません");
    const abort = new AbortController();
    abort.abort(Error("cancelled"));
    await expect(
      validateLocalOutput(new Blob([await readFile(good)]), abort.signal),
    ).rejects.toThrow("cancelled");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it("checks the muxed frame grid even when both tracks reach the requested end", async () => {
  const { ALL_FORMATS, BlobSource, BufferTarget, EncodedAudioPacketSource,
    EncodedPacketSink, EncodedVideoPacketSource, Input, Mp4OutputFormat, Output } =
    await import("mediabunny");
  const dir = await mkdtemp(join(tmpdir(), "frame-grid-"));
  try {
    const path = join(dir, "source.mp4");
    execFileSync("ffmpeg", [
      "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=32x32:rate=60:duration=1",
      "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=1",
      "-c:v", "libx264", "-threads", "1", "-bf", "2", "-c:a", "aac", "-y", path,
    ]);
    const signal = new AbortController().signal;
    const timing = { duration: 1, videoFrameRate: 60 };
    const blob = new Blob([await readFile(path)], { type: "video/mp4" });
    await expect(validateLocalOutput(blob, signal, timing)).resolves.toBeUndefined();
    for (const corrupt of ["missing", "duplicate"] as const) {
      const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
      try {
        const video = (await input.getPrimaryVideoTrack())!;
        const audio = (await input.getPrimaryAudioTrack())!;
        const target = new BufferTarget();
        const output = new Output({ format: new Mp4OutputFormat(), target });
        const vs = new EncodedVideoPacketSource("avc");
        const as = new EncodedAudioPacketSource("aac");
        output.addVideoTrack(vs);
        output.addAudioTrack(as);
        await output.start();
        const videoConfig = (await video.getDecoderConfig())!;
        const audioConfig = (await audio.getDecoderConfig())!;
        for await (const packet of new EncodedPacketSink(video).packets()) {
          const frame = Math.round(packet.timestamp * 60);
          if (frame !== 30) await vs.add(packet, { decoderConfig: videoConfig });
          if (frame === 30 && corrupt === "duplicate") {
            await vs.add(packet.clone({ timestamp: 29 / 60 }), { decoderConfig: videoConfig });
          }
        }
        for await (const packet of new EncodedPacketSink(audio).packets()) {
          await as.add(packet, { decoderConfig: audioConfig });
        }
        await output.finalize();
        const broken = new Blob([target.buffer!], { type: "video/mp4" });
        // Exercise the same duration and audio assertions on the corrupt file.
        await expect(validateLocalOutput(broken, signal, { duration: 1 })).resolves.toBeUndefined();
        await expect(validateLocalOutput(broken, signal, timing)).rejects.toThrow("フレーム時刻");
        const recorder = validateLocalOutput(broken, signal, { duration: 1, legacyRecorder: true });
        if (corrupt === "duplicate") await expect(recorder).rejects.toThrow("フレーム時刻");
        else await expect(recorder).resolves.toBeUndefined();
      } finally {
        input.dispose();
      }
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it("rejects a recorder timeline with an interior stall and matching track ends", async () => {
  const dir = await mkdtemp(join(tmpdir(), "recorder-stall-"));
  try {
    const path = join(dir, "stalled.mp4");
    execFileSync("ffmpeg", [
      "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=32x32:rate=30:duration=3",
      "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=3",
      "-vf", "select=not(between(t\\,0.3\\,2.1))", "-fps_mode", "vfr",
      "-c:v", "libx264", "-threads", "1", "-c:a", "aac", "-y", path,
    ]);
    const signal = new AbortController().signal;
    const blob = new Blob([await readFile(path)], { type: "video/mp4" });
    await expect(validateLocalOutput(blob, signal, { duration: 3 })).resolves.toBeUndefined();
    await expect(validateLocalOutput(blob, signal, {
      duration: 3, legacyRecorder: true,
    })).rejects.toThrow("フレーム時刻");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it("rejects a recorder Opus track whose packet timestamps hide missing samples", async () => {
  const {
    ALL_FORMATS, BlobSource, BufferTarget, EncodedAudioPacketSource, EncodedPacketSink,
    EncodedVideoPacketSource, Input, Mp4OutputFormat, Output,
  } = await import("mediabunny");
  const dir = await mkdtemp(join(tmpdir(), "recorder-opus-packets-"));
  try {
    const path = join(dir, "source.mp4");
    execFileSync("ffmpeg", [
      "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=32x32:rate=30:duration=1",
      "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=1",
      "-c:v", "libx264", "-threads", "1", "-c:a", "libopus", "-y", path,
    ]);
    const timing = { duration: 1, legacyRecorder: true };
    const signal = new AbortController().signal;
    const original = new Blob([await readFile(path)], { type: "video/mp4" });
    await expect(validateLocalOutput(original, signal, timing)).resolves.toBeUndefined();

    const input = new Input({ source: new BlobSource(original), formats: ALL_FORMATS });
    try {
      const video = (await input.getPrimaryVideoTrack())!;
      const audio = (await input.getPrimaryAudioTrack())!;
      const videoConfig = (await video.getDecoderConfig())!;
      const audioConfig = (await audio.getDecoderConfig())!;
      // A 20ms packet can be overstated by container timestamps, and a large
      // native pre-skip can also hide a deficit in the sum of raw samples.
      for (const [count, preSkip] of [[40, 312], [48, 3840]] as const) {
        const target = new BufferTarget();
        const output = new Output({ format: new Mp4OutputFormat(), target });
        const picture = new EncodedVideoPacketSource("avc");
        const sound = new EncodedAudioPacketSource("opus");
        output.addVideoTrack(picture);
        output.addAudioTrack(sound);
        await output.start();
        for await (const packet of new EncodedPacketSink(video).packets())
          await picture.add(packet, { decoderConfig: videoConfig });
        const description = Uint8Array.from(audioConfig.description as Uint8Array);
        new DataView(description.buffer).setUint16(10, preSkip, true);
        let index = 0;
        for await (const packet of new EncodedPacketSink(audio).packets()) {
          await sound.add(packet.clone({ timestamp: index / count, duration: 1 / count }), {
            decoderConfig: { ...audioConfig, description },
          });
          if (++index === count) break;
        }
        await output.finalize();
        const broken = new Blob([target.buffer!], { type: "video/mp4" });
        await expect(validateLocalOutput(broken, signal, timing)).rejects.toThrow("Opus音声サンプル");
      }
    } finally {
      input.dispose();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
