import { expect, test } from "@playwright/test";
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

for (const forceOpus of [false, true]) {
test(`one-second timed export keeps the first and last audio samples (${forceOpus ? "forced VP9/Opus fallback" : "default codec selection"})`, async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  const { outputFiles: [bundle] } = await build({
    stdin: {
      resolveDir: resolve("."),
      contents: `
        import { encodeLocal, usesTimedLocalEncoding } from "./src/services/video/local-encode";
        import { canEncodeAudio, canEncodeVideo } from "mediabunny";
        window.exportOneSecond = async (forceOpus) => {
          const rate = 48000, samples = rate, bytes = new ArrayBuffer(44 + samples * 2);
          const view = new DataView(bytes);
          const ascii = (at, value) => { for (let i = 0; i < value.length; i++) view.setUint8(at + i, value.charCodeAt(i)); };
          ascii(0, "RIFF"); view.setUint32(4, bytes.byteLength - 8, true);
          ascii(8, "WAVE"); ascii(12, "fmt "); view.setUint32(16, 16, true);
          view.setUint16(20, 1, true); view.setUint16(22, 1, true);
          view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true);
          view.setUint16(32, 2, true); view.setUint16(34, 16, true);
          ascii(36, "data"); view.setUint32(40, samples * 2, true);
          for (let i = 0; i < samples; i++)
            view.setInt16(44 + i * 2, Math.round(20000 * Math.sin(2 * Math.PI * 660 * i / rate)), true);
          const file = new File([bytes], "tone.wav", { type: "audio/wav" });
          const job = {
            filename: "one-second.mp4", timestamped: true, requireTimedMp4: true,
            width: 320, height: 180,
            pieces: [{ file, start: 0, end: 1, sourceDuration: 1, url: async () => "" }],
            draw(ctx) { ctx.fillStyle = "#206080"; ctx.fillRect(0, 0, 320, 180); },
          };
          if (!usesTimedLocalEncoding(job)) return false;
          if (forceOpus) {
            const native = AudioEncoder.isConfigSupported;
            // Change only the test's AAC capability report, not the encoder
            // implementation. The production fallback must select Opus.
            AudioEncoder.isConfigSupported = async config =>
              config.codec.startsWith("mp4a") ? { supported: false, config } : native.call(AudioEncoder, config);
            try {
              if (!(await canEncodeAudio("opus", { sampleRate: 48000, numberOfChannels: 2, bitrate: 320000 })) ||
                  !(await canEncodeVideo("vp9", { width: 320, height: 180, frameRate: 60, bitrate: 8000000, latencyMode: "quality" }))) return false;
              const result = await encodeLocal(job, undefined, new AbortController().signal,
                false, { processing: 0 }, () => {});
              document.querySelector("a").href = URL.createObjectURL(result.blob);
              return true;
            } finally {
              AudioEncoder.isConfigSupported = native;
            }
          }
          const result = await encodeLocal(job, undefined, new AbortController().signal,
            false, { processing: 0 }, () => {});
          document.querySelector("a").href = URL.createObjectURL(result.blob);
          return true;
        };
      `,
    },
    bundle: true,
    write: false,
    platform: "browser",
  });
  await page.route("https://opus-tail.test/", (route) =>
    route.fulfill({ contentType: "text/html", body: '<a download="one-second.mp4">Save</a>' }),
  );
  await page.goto("https://opus-tail.test/");
  await page.addScriptTag({ content: bundle.text });
  const supported = await page.evaluate(force =>
    (window as unknown as { exportOneSecond: (force: boolean) => Promise<boolean> }).exportOneSecond(force),
    forceOpus,
  );
  test.skip(!supported, forceOpus ? "Native VP9/Opus or required WebCodecs APIs unavailable." : "This browser lacks timed WebCodecs encoding.");
  const directory = await mkdtemp(join(tmpdir(), "ax-opus-tail-"));
  try {
    const path = join(directory, "one-second.mp4");
    const bytes = await page.evaluate(async () => {
      const url = (document.querySelector("a") as HTMLAnchorElement).href;
      return [...new Uint8Array(await (await fetch(url)).arrayBuffer())];
    });
    await writeFile(path, Buffer.from(bytes));
    const probe = JSON.parse(execFileSync("ffprobe", [
      "-v", "error", "-show_streams", "-count_frames", "-of", "json", path,
    ], { encoding: "utf8" })) as {
      streams: { codec_type: string; codec_name: string; duration: string; nb_read_frames?: string }[];
    };
    const video = probe.streams.find((stream) => stream.codec_type === "video");
    const audio = probe.streams.find((stream) => stream.codec_type === "audio");
    const pair = [video?.codec_name, audio?.codec_name].join("/");
    if (forceOpus) expect(pair).toBe("vp9/opus");
    else expect(["h264/aac", "vp9/opus"]).toContain(pair);
    expect(Number(video?.duration)).toBeCloseTo(1, 4);
    expect(Number(video?.nb_read_frames)).toBe(60);
    expect(Number(audio?.duration)).toBeCloseTo(1, 4);
    const pcm = execFileSync("ffmpeg", [
      "-v", "error", "-xerror", "-i", path, "-vn", "-ac", "1", "-ar", "48000",
      "-f", "f32le", "pipe:1",
    ]);
    expect(pcm.byteLength).toBeGreaterThanOrEqual(48000 * 4);
    const rms = (start: number, end = start + 960) => {
      let sum = 0;
      for (let i = start; i < end; i++) sum += pcm.readFloatLE(i * 4) ** 2;
      return Math.sqrt(sum / (end - start));
    };
    const lateRms = rms(47424, 47856); // 0.988–0.997s, past the old 0.987s end
    const evidence = { pair, streams: probe.streams, decodedSamples: pcm.byteLength / 4,
      firstRms: rms(0), last20msRms: rms(48000 - 960), lateRms };
    // Print the same values that are attached, so a list-reporter log keeps them.
    console.log(`OPUS_TAIL_EVIDENCE ${JSON.stringify(evidence)}`);
    await testInfo.attach("codec-and-tail-evidence", {
      body: JSON.stringify(evidence, null, 2),
      contentType: "application/json",
    });
    expect(rms(0)).toBeGreaterThan(0.05);
    expect(rms(48000 - 960)).toBeGreaterThan(0.05);
    expect(lateRms).toBeGreaterThan(0.05);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
}
