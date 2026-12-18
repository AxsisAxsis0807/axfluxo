import { chromium } from "@playwright/test";
import { build } from "esbuild";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

const seconds = Number(process.env.AX_BENCHMARK_SECONDS || 30);
if (!Number.isInteger(seconds) || seconds < 1 || seconds > 300)
  throw Error("AX_BENCHMARK_SECONDS must be a whole number from 1 to 300");
const versionCount = Number(process.env.AX_BENCHMARK_VERSIONS || 3);
if (!Number.isInteger(versionCount) || versionCount < 1 || versionCount > 24)
  throw Error("AX_BENCHMARK_VERSIONS must be a whole number from 1 to 24");
// Even Version boundaries across the source, so each job renders this many versions.
const markers = Array.from({ length: versionCount - 1 },
  (_, index) => ((index + 1) * seconds / versionCount).toFixed(2)).join(",");
const names = Array.from({ length: versionCount },
  (_, index) => "Version " + (index + 1)).join("\n");

const bundle = await build({
  stdin: {
    resolveDir: resolve("."),
    contents: `
      import { buildLocalJobs } from "./src/services/video/local-project";
      import { encodeLocal } from "./src/services/video/local-encode";
      import { ExportQueue } from "./src/services/video/export-queue";
      window.runBenchmark = async (reservations) => {
        const rate = 48000, seconds = ${seconds}, count = rate * seconds;
        const wav = new ArrayBuffer(44 + count * 2), view = new DataView(wav);
        const ascii = (at, value) => { for (let i = 0; i < value.length; i++) view.setUint8(at + i, value.charCodeAt(i)); };
        ascii(0, "RIFF"); view.setUint32(4, wav.byteLength - 8, true);
        ascii(8, "WAVE"); ascii(12, "fmt "); view.setUint32(16, 16, true);
        view.setUint16(20, 1, true); view.setUint16(22, 1, true);
        view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true);
        view.setUint16(32, 2, true); view.setUint16(34, 16, true);
        ascii(36, "data"); view.setUint32(40, count * 2, true);
        for (let i = 0; i < count; i++) view.setInt16(44 + i * 2,
          Math.round(18000 * Math.sin(2 * Math.PI * 440 * i / rate)), true);
        const file = new File([wav], "long-tone.wav", { type: "audio/wav" });
        const cover = document.createElement("canvas"); cover.width = cover.height = 64;
        const context = cover.getContext("2d");
        context.fillStyle = "#603080"; context.fillRect(0, 0, 64, 64);
        context.fillStyle = "#f0c050"; context.fillRect(12, 12, 40, 40);
        const [original] = await buildLocalJobs({
          id: "benchmark", mode: "all-versions", layout: "provisional-v1",
          cover: cover.toDataURL(), coverId: "benchmark-cover", names: ${JSON.stringify(names)},
          ranges: [], username: "@benchmark", scaleFactor: 1, cropTop: 0, cropBottom: 0,
          sources: [{ id: "tone", file, url: "", duration: seconds, width: 0, height: 0,
            start: 0, end: seconds, markers: ${JSON.stringify(markers)} }],
        });
        if (!original.timestamped) throw Error("Timed encoding was not selected");
        const job = original;
        const durationsMs = [];
        let peakJsHeap = 0;
        const sample = setInterval(() => {
          peakJsHeap = Math.max(peakJsHeap, performance.memory?.usedJSHeapSize ?? 0);
        }, 100);
        const queue = new ExportQueue(async (input, signal, rest, update) => {
          const started = performance.now();
          const result = await encodeLocal(input, undefined, signal, rest,
            { processing: 0 }, () => {}, (fraction) => update(fraction, "rendering"));
          durationsMs.push(performance.now() - started);
          return result;
        });
        const started = performance.now();
        try {
          await new Promise((resolve, reject) => {
            const stop = queue.subscribe(() => {
              const entries = queue.getSnapshot().entries;
              if (entries.some((entry) => entry.state === "failed")) {
                stop(); reject(Error(entries.find((entry) => entry.state === "failed").error));
              } else if (entries.length === reservations && entries.every((entry) => entry.state === "completed")) {
                stop(); resolve();
              }
            });
            queue.enqueue(Array.from({ length: reservations }, (_, index) => ({
              ...job, filename: index ? "All Versions " + (index + 1) + ".mp4" : job.filename,
            })), false);
          });
          window.benchmarkBlobs = queue.getSnapshot().entries.map((entry) => entry.result.blob);
          return { durationSeconds: seconds, versions: ${versionCount}, reservations,
            width: job.width, height: job.height, totalMs: performance.now() - started,
            durationsMs, peakJsHeapBytes: peakJsHeap,
            bytes: queue.getSnapshot().entries.map((entry) => entry.result.blob.size) };
        } finally { clearInterval(sample); }
      };
    `,
  },
  bundle: true,
  write: false,
  platform: "browser",
  define: { "process.env.NEXT_PUBLIC_BASE_PATH": '""' },
});

const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  args: ["--no-sandbox", "--disable-dev-shm-usage"],
});
const page = await browser.newPage();
const reservationCount = Number(process.env.AX_BENCHMARK_RESERVATIONS || 2);
if (!Number.isInteger(reservationCount) || reservationCount < 1 || reservationCount > 3)
  throw Error("AX_BENCHMARK_RESERVATIONS must be 1, 2 or 3");
let peakRssKiB = 0;
let sampling = false;
let busy = false;
const cdp = await browser.newBrowserCDPSession();
const sampleRss = async () => {
  if (busy) return;
  busy = true;
  try {
    const { processInfo } = await cdp.send("SystemInfo.getProcessInfo");
    let sum = 0;
    for (const process of processInfo) {
      try {
        const status = await readFile(`/proc/${process.id}/status`, "utf8");
        sum += Number(/VmRSS:\s+(\d+) kB/.exec(status)?.[1] ?? 0);
      } catch { /* A short-lived renderer may have exited. */ }
    }
    peakRssKiB = Math.max(peakRssKiB, sum);
  } finally { busy = false; }
};
try {
  await page.route("https://all-versions-benchmark.test/", (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html><body></body>" }),
  );
  await page.goto("https://all-versions-benchmark.test/");
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  sampling = true;
  const timer = setInterval(() => { if (sampling) void sampleRss(); }, 250);
  let result;
  try { result = await page.evaluate((count) => window.runBenchmark(count), reservationCount); }
  finally { sampling = false; clearInterval(timer); await sampleRss(); }
  const outputs = [];
  for (let index = 0; index < reservationCount; index++) {
    const base64 = await page.evaluate(async (number) => {
      const blob = window.benchmarkBlobs[number];
      return await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(reader.error);
        reader.onload = () => resolve(String(reader.result).split(",")[1]);
        reader.readAsDataURL(blob);
      });
    }, index);
    const path = `/tmp/axfluxo-benchmark-${index + 1}.mp4`;
    await writeFile(path, Buffer.from(base64, "base64"));
    const { streams } = JSON.parse(execFileSync("ffprobe", [
      "-v", "error", "-show_streams", "-count_frames", "-of", "json", path,
    ], { encoding: "utf8" }));
    const video = streams.find((track) => track.codec_type === "video");
    const audio = streams.find((track) => track.codec_type === "audio");
    if (Math.abs(Number(video?.duration) - seconds) > 0.001 ||
        Math.abs(Number(audio?.duration) - seconds) > 0.001 ||
        Number(video?.nb_read_frames) !== seconds * 60)
      throw Error(`Long output ${index + 1} has an invalid duration or frame count`);
    execFileSync("ffmpeg", ["-v", "error", "-xerror", "-i", path,
      "-map", "0:v:0", "-map", "0:a:0", "-f", "null", "-"]);
    const tailPcm = execFileSync("ffmpeg", ["-v", "error", "-xerror", "-ss", String(seconds - 0.03),
      "-i", path, "-vn", "-t", "0.02", "-ac", "1", "-ar", "48000", "-f", "f32le", "pipe:1"]);
    if (tailPcm.byteLength < 480 * 4) throw Error(`Long output ${index + 1} has a short audio tail`);
    let power = 0;
    for (let offset = 0; offset + 4 <= tailPcm.byteLength; offset += 4)
      power += tailPcm.readFloatLE(offset) ** 2;
    const tailRms = Math.sqrt(power / (tailPcm.byteLength / 4));
    if (tailRms <= 0.02) throw Error(`Long output ${index + 1} has a silent audio tail`);
    outputs.push({ videoSeconds: Number(video.duration), audioSeconds: Number(audio.duration),
      videoFrames: Number(video.nb_read_frames), audioCodec: audio.codec_name, tailRms });
  }
  const report = { ...result, peakBrowserProcessRssSumMiB: peakRssKiB / 1024,
    outputs, measuredAt: new Date().toISOString(), browser: browser.version() };
  await mkdir("artifacts", { recursive: true });
  await writeFile(`artifacts/all-versions-benchmark-${seconds}s-${versionCount}v-${reservationCount}.json`, JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify(report));
} finally {
  await browser.close();
}
