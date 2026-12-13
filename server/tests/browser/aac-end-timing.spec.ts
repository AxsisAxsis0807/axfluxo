import { expect, test } from "@playwright/test";
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

test("one-second AAC export preserves the requested audio and video end", async ({ page }) => {
  test.setTimeout(90_000);
  const dir = await mkdtemp(join(tmpdir(), "ax-aac-end-"));
  const logs: string[] = [];
  page.on("console", message => {
    if (message.type() === "error") logs.push(message.text());
  });
  try {
    const bundle = await build({
      stdin: {
        resolveDir: resolve("."),
        contents: `
          import { canEncodeAudio, canEncodeVideo } from "mediabunny";
          import { encodeTimedLocal } from "./src/services/video/local-timed-encode";
          window.run = async () => {
            if (typeof AudioDecoder === "undefined" || typeof OfflineAudioContext === "undefined" ||
                !(await canEncodeAudio("aac", { sampleRate: 48000, numberOfChannels: 2, bitrate: 320000 })) ||
                !(await canEncodeVideo("avc", { width: 320, height: 180, frameRate: 60, bitrate: 8000000, latencyMode: "quality" }))) return false;
            const frames = 96000;
            const wav = new ArrayBuffer(44 + frames * 4);
            const view = new DataView(wav);
            const ascii = (offset, text) => Array.from(text).forEach((c, i) => view.setUint8(offset + i, c.charCodeAt(0)));
            ascii(0, "RIFF"); view.setUint32(4, wav.byteLength - 8, true);
            ascii(8, "WAVE"); ascii(12, "fmt "); view.setUint32(16, 16, true);
            view.setUint16(20, 1, true); view.setUint16(22, 2, true);
            view.setUint32(24, 48000, true); view.setUint32(28, 192000, true);
            view.setUint16(32, 4, true); view.setUint16(34, 16, true);
            ascii(36, "data"); view.setUint32(40, frames * 4, true);
            for (let i = 0; i < frames; i++) {
              const value = Math.round(Math.sin(i * 2 * Math.PI * 440 / 48000) * 16000);
              view.setInt16(44 + i * 4, value, true);
              view.setInt16(46 + i * 4, value, true);
            }
            const file = new File([wav], "tone.wav", { type: "audio/wav" });
            const result = await encodeTimedLocal({
              filename: "aac-end.mp4", width: 320, height: 180, timestamped: true,
              audioFadeOutSeconds: 0.2,
              pieces: [{ file, url: async () => "", start: 0.25, end: 1.25, sourceDuration: 2 }],
              draw(ctx) { ctx.fillStyle = "#407080"; ctx.fillRect(0, 0, 320, 180); },
            }, AbortSignal.timeout(60000), () => {}, () => {}, () => undefined);
            document.querySelector("a").href = URL.createObjectURL(result.blob);
            return true;
          };
        `,
      },
      bundle: true,
      write: false,
      platform: "browser",
    });
    const origin = "https://aac-end.test";
    await page.route(origin + "/", route => route.fulfill({
      contentType: "text/html", body: '<a download="aac-end.mp4">Save</a>',
    }));
    await page.goto(origin);
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    const supported = await page.evaluate(() =>
      (window as unknown as { run: () => Promise<boolean> }).run(),
    );
    test.skip(!supported, "Native AAC/AVC encode or required audio APIs unavailable");
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByText("Save").click()]);
    const path = join(dir, "aac-end.mp4");
    await download.saveAs(path);
    const probe = JSON.parse(execFileSync("ffprobe", [
      "-v", "error", "-show_entries", "stream=codec_name,codec_type,duration", "-of", "json", path,
    ], { encoding: "utf8" })) as { streams: { codec_name: string; codec_type: string; duration: string }[] };
    const audio = probe.streams.find(stream => stream.codec_type === "audio");
    const video = probe.streams.find(stream => stream.codec_type === "video");
    expect(audio?.codec_name).toBe("aac");
    expect(video?.codec_name).toBe("h264");
    expect(Number(audio?.duration)).toBeCloseTo(1, 4);
    expect(Number(video?.duration)).toBeCloseTo(1, 4);
    const pcm = execFileSync("ffmpeg", [
      "-v", "error", "-i", path, "-vn", "-ac", "1", "-ar", "48000", "-f", "f32le", "pipe:1",
    ]);
    expect(pcm.length / 4).toBeGreaterThanOrEqual(48000);
    let power = 0;
    // Check actual signal past 0.987s, during the fade and before the final samples.
    const start = 47424; // 0.988s
    const end = 47856; // 0.997s
    for (let i = start; i < end; i++) power += pcm.readFloatLE(i * 4) ** 2;
    const tailRms = Math.sqrt(power / (end - start));
    console.info("Native AAC endpoint:", JSON.stringify({
      streams: probe.streams, decodedSamples: pcm.length / 4, tailRms,
    }));
    expect(tailRms).toBeGreaterThan(0.004);
  } finally {
    if (logs.length) await test.info().attach("encoder-diagnostics", {
      body: logs.join("\n"), contentType: "text/plain",
    });
    await rm(dir, { recursive: true, force: true });
  }
});
