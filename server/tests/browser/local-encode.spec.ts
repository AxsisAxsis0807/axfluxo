import { test, expect } from "@playwright/test";
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
async function openFixture(page: import("@playwright/test").Page, hash: string, source: string) {
  const result = await build({
    entryPoints: [new URL("local-encode-fixture.tsx", import.meta.url).pathname],
    bundle: true, write: false, platform: "browser", format: "iife", jsx: "automatic",
    define: { "process.env.NODE_ENV": '"test"' },
  });
  await page.route("https://encode.test/source.mp4", async r => r.fulfill({ contentType: "video/mp4", body: await readFile(source) }));
  await page.route("https://encode.test/", r => r.fulfill({ contentType: "text/html", body: `<html><div id="root"></div><script src="/bundle.js"></script></html>` }));
  await page.route("https://encode.test/bundle.js", r => r.fulfill({ contentType: "application/javascript", body: result.outputFiles[0].text }));
  await page.goto("https://encode.test/" + hash);
}
test("durable reservation rejects a raw job without recovery metadata", async ({ page }) => {
  await openFixture(page, "#reject", "unused");
  await page.getByRole("button", { name: "復旧設定なしの予約を検査" }).click();
  await expect(page.getByRole("status")).toContainText("復旧に必要な設定が不足しています。予約していません。");
  await expect(page.getByRole("complementary", { name: "エクスポートミニバー" })).toHaveCount(0);
  const count = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("axfluxo.local-video-recovery");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try { return await new Promise<number>((resolve, reject) => {
      const request = db.transaction("jobs").objectStore("jobs").count();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    }); } finally { db.close(); }
  });
  expect(count).toBe(0);
});
for (const gap of [0, 1]) {
  test(`device encoder joins trimmed audio/video with ${gap}s gap or reports an unavailable encoder`, async ({
  page,
}, testInfo) => {
  // Allow the product's 30s transition deadline to report its failure first.
  // Output, permission and duration assertions are unchanged.
  test.setTimeout(65_000);
  const dir = await mkdtemp(join(tmpdir(), "local-encode-")),
    path = join(dir, "source.mp4");
  execFileSync("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=blue:size=320x180:rate=60:duration=1",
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
    path,
  ]);
  await page.addInitScript(() => {
    const original = HTMLMediaElement.prototype.play;
    const diagnostic: { event: string; state: string | number; at: number }[] = [];
    (window as Window & { axRecorderDiagnostics?: typeof diagnostic }).axRecorderDiagnostics = diagnostic;
    const trace = (event: string, state: string | number) => {
      if (diagnostic.length < 128) diagnostic.push({ event, state, at: performance.now() });
    };
    for (const event of ["loadedmetadata", "loadeddata", "canplay", "seeking", "seeked", "error", "playing"]) {
      document.addEventListener(event, e => {
        if (e.target instanceof HTMLMediaElement) trace(event, e.target.readyState);
      }, true);
    }
    if (typeof MediaRecorder !== "undefined") {
      const nativeStart = MediaRecorder.prototype.start;
      MediaRecorder.prototype.start = function(timeslice?: number) {
        trace("recorder.start", this.state);
        for (const event of ["start", "pause", "resume", "stop", "error"]) {
          this.addEventListener(event, () => trace("recorder." + event, this.state));
        }
        nativeStart.call(this, timeslice);
      };
    }
    let blocked = false;
    HTMLMediaElement.prototype.play = function () {
      trace(blocked ? "media.play" : "media.play.denied", this.readyState);
      if (!blocked) {
        blocked = true;
        return Promise.reject(
          new DOMException("tap required", "NotAllowedError"),
        );
      }
      return original.call(this);
    };
  });
  await openFixture(page, gap ? "#gap" : "", path);
  await expect(page.getByRole("checkbox")).toBeChecked();
  const available = await page.evaluate(
    () =>
      typeof MediaRecorder !== "undefined" &&
      [
        "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
        "video/mp4",
        "video/webm;codecs=vp8,opus",
      ].some((type) => MediaRecorder.isTypeSupported(type)),
  );
  await page.getByRole("button", { name: "端末内で書き出す" }).click();
  if (!available) {
    // Linux WebKit may expose no encoder; native Safari has its own codec stack.
    await expect(page.getByRole("status")).toContainText(
      "このブラウザーは端末内エンコードに対応していません。",
    );
    await expect(page.getByRole("link", { name: /を保存/ })).toHaveCount(0);
    return;
  }
  await expect(page.getByRole("status")).toContainText("低レベルエンコーダー検査を開始");
  // This button is generated by playForEncode itself, not ExportDock.
  try {
    await page
      .getByRole("button", { name: "再生を許可して書き出しを続ける", exact: true })
      .click({ timeout: 35_000 });
  } catch (error) {
    await testInfo.attach("recorder-start-diagnostics", {
      body: JSON.stringify(await page.evaluate(() => ({
        events: (window as Window & { axRecorderDiagnostics?: unknown[] }).axRecorderDiagnostics,
        media: Array.from(document.querySelectorAll("video"), m => ({
          readyState: m.readyState, networkState: m.networkState,
          seeking: m.seeking, paused: m.paused, error: m.error?.code,
        })),
        text: document.body.innerText,
      })), null, 2),
      contentType: "application/json",
    });
    throw error;
  }
  await page.getByRole("button", { name: /詳細を開く/ }).click();
  await expect(
    page.getByRole("dialog").getByText(/完了・保存できます/),
  ).toBeVisible({ timeout: 20000 });
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("link", { name: /を保存/ }).click();
  const download = await downloadPromise;
  const output = join(dir, download.suggestedFilename());
  await download.saveAs(output);
  const info = JSON.parse(
    execFileSync(
      "ffprobe",
      ["-v", "error", "-show_streams", "-show_format", "-of", "json", output],
      { encoding: "utf8" },
    ),
  );
  expect(
    info.streams.map((s: { codec_type: string }) => s.codec_type).sort(),
  ).toEqual(["audio", "video"]);
  // A declared audio stream is insufficient: the old muted source encoded silence.
  const pcm = execFileSync("ffmpeg", [
    "-v",
    "error",
    "-i",
    output,
    "-vn",
    "-f",
    "f32le",
    "-ac",
    "1",
    "-ar",
    "8000",
    "pipe:1",
  ]);
  let energy = 0;
  for (let i = 0; i + 4 <= pcm.length; i += 4)
    energy += pcm.readFloatLE(i) ** 2;
  expect(Math.sqrt(energy / (pcm.length / 4))).toBeGreaterThan(0.005);
  expect(Number(info.format.duration)).toBeGreaterThan(0.8 + gap);
  expect(Number(info.format.duration)).toBeLessThan(2 + gap);
  if (gap) {
    const rms = (start: number, end: number) => {
      let sum = 0, count = 0;
      for (let i = Math.round(start * 8000) * 4; i < Math.min(pcm.length, Math.round(end * 8000) * 4); i += 4) {
        sum += pcm.readFloatLE(i) ** 2;
        count++;
      }
      expect(count).toBeGreaterThan(0);
      return Math.sqrt(sum / count);
    };
    expect(rms(0.1, 0.4)).toBeGreaterThan(0.005);
    expect(rms(0.75, 1.25)).toBeLessThan(0.003);
    expect(rms(1.55, 1.8)).toBeGreaterThan(0.005);
  }
});
}
