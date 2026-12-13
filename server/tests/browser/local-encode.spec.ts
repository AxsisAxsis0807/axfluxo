import { test, expect } from "@playwright/test";
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
async function openFixture(page: import("@playwright/test").Page, hash: string, source: string, honorRange = false) {
  const result = await build({
    entryPoints: [new URL("local-encode-fixture.tsx", import.meta.url).pathname],
    bundle: true, write: false, platform: "browser", format: "iife", jsx: "automatic",
    define: { "process.env.NODE_ENV": '"test"' },
  });
  await page.route("https://encode.test/source.mp4", async route => {
    const body = await readFile(source);
    const range = route.request().headers()["range"];
    if (!honorRange || !range) {
      await route.fulfill({ contentType: "video/mp4", body });
      return;
    }
    const match = /^bytes=(\d+)-(\d*)$/.exec(range);
    const start = match ? Number(match[1]) : -1;
    const end = match && match[2] ? Math.min(Number(match[2]), body.length - 1) : body.length - 1;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start > end || start >= body.length) {
      await route.fulfill({ status: 416, headers: { "content-range": `bytes */${body.length}` } });
      return;
    }
    await route.fulfill({
      status: 206,
      contentType: "video/mp4",
      headers: { "accept-ranges": "bytes", "content-range": `bytes ${start}-${end}/${body.length}`,
        "content-length": String(end - start + 1) },
      body: body.subarray(start, end + 1),
    });
  });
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
// Positive cases must serve a seekable fixture. Retain the original HTTP 200
// cases as explicit interoperability/safety checks: either the browser can
// seek and produce valid output, or it must refuse the unavailable trim.
for (const [gap, honorRange] of [[0, true], [1, true], [0, false], [1, false]] as const) {
  test(`device encoder ${honorRange ? "joins trimmed audio/video" : "never exports an unavailable HTTP 200 trim"} with ${gap}s gap${honorRange ? " (HTTP 206 range fixture)" : ""} or reports an unavailable encoder`, async ({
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
    const diagnostic: { event: string; state: string | number; at: number; media?: Record<string, unknown> }[] = [];
    (window as Window & { axRecorderDiagnostics?: typeof diagnostic }).axRecorderDiagnostics = diagnostic;
    const trace = (event: string, state: string | number, media?: HTMLMediaElement) => {
      if (diagnostic.length < 128) diagnostic.push({ event, state, at: performance.now(),
        ...(media ? { media: { currentTime: media.currentTime, duration: media.duration,
          seeking: media.seeking, paused: media.paused, networkState: media.networkState,
          seekable: Array.from({ length: media.seekable.length }, (_, i) =>
            [media.seekable.start(i), media.seekable.end(i)]) } } : {}),
      });
    };
    for (const event of ["loadedmetadata", "loadeddata", "canplay", "seeking", "seeked", "error", "playing"]) {
      document.addEventListener(event, e => {
        if (e.target instanceof HTMLMediaElement) trace(event, e.target.readyState, e.target);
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
      trace(blocked ? "media.play" : "media.play.denied", this.readyState, this);
      if (!blocked) {
        blocked = true;
        return Promise.reject(
          new DOMException("tap required", "NotAllowedError"),
        );
      }
      return original.call(this);
    };
  });
  await openFixture(page, gap ? "#gap" : "", path, honorRange);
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
  const permission = page.getByRole("button", { name: "再生を許可して書き出しを続ける", exact: true });
  if (!honorRange) {
    await page.getByRole("button", { name: /詳細を開く/ }).click();
    const failure = page.getByRole("article", { name: "encoded.mp4" }).getByRole("alert");
    await expect(permission.or(failure)).toBeVisible({ timeout: 35_000 });
    if (await failure.isVisible()) {
      // Accept only the observed, unseekable-source failure, not an arbitrary
      // encoder error or a missing permission button. Never accept wrong output.
      await expect(failure).toHaveText("素材を読み込めません。接続と形式を確認してください。");
      const evidence = await page.evaluate(() => {
        type Entry = { event: string; media?: { currentTime: number; seekable: number[][] } };
        return (window as Window & { axRecorderDiagnostics?: Entry[] }).axRecorderDiagnostics ?? [];
      });
      const seeks = evidence.filter(e => e.event === "seeked" && e.media);
      expect(seeks.length).toBeGreaterThan(0);
      expect(seeks.every(e => Math.abs(e.media!.currentTime - 0.2) > 1 / 120)).toBe(true);
      expect(seeks.every(e => e.media!.seekable.every(([start, end]) =>
        0.2 < start || 0.2 > end))).toBe(true);
      expect(evidence.some(e => e.event === "recorder.start" || e.event.startsWith("media.play"))).toBe(false);
      await expect(page.getByRole("link", { name: /を保存/ })).toHaveCount(0);
      await expect(page.locator("video")).toHaveCount(0);
      await testInfo.attach("unseekable-http-source", {
        body: JSON.stringify(evidence, null, 2), contentType: "application/json",
      });
      return;
    }
  }
  try {
    await page
      .getByRole("button", { name: "再生を許可して書き出しを続ける", exact: true })
      .click({ timeout: 35_000 });
  } catch (error) {
    // Read the actual queue failure, rather than just the button timeout.
    await page.getByRole("button", { name: /詳細を開く/ }).click({ timeout: 1000 }).catch(() => {});
    await testInfo.attach("recorder-start-diagnostics", {
      body: JSON.stringify(await page.evaluate(() => ({
        events: (window as Window & { axRecorderDiagnostics?: unknown[] }).axRecorderDiagnostics,
        media: Array.from(document.querySelectorAll("video"), m => ({
          readyState: m.readyState, networkState: m.networkState,
          seeking: m.seeking, paused: m.paused, error: m.error?.code,
        })),
        text: document.body.innerText,
        errors: Array.from(document.querySelectorAll('[role="alert"]'), e => e.textContent),
      })), null, 2),
      contentType: "application/json",
    });
    throw error;
  }
  if (honorRange) await page.getByRole("button", { name: /詳細を開く/ }).click();
  await expect(
    page.getByRole("dialog").getByText(/完了・保存できます/),
  ).toBeVisible({ timeout: 20000 });
  // Verify both requested positions were actually reached, including a
  // browser which happens to support the full HTTP 200 response.
  const seeks = await page.evaluate(() => {
    type Entry = { event: string; media?: { currentTime: number } };
    return ((window as Window & { axRecorderDiagnostics?: Entry[] }).axRecorderDiagnostics ?? [])
      .filter(e => e.event === "seeked" && e.media).map(e => e.media!.currentTime);
  });
  for (const expected of [0.2, 0.1])
    expect(seeks.some(time => Math.abs(time - expected) <= 1 / 120)).toBe(true);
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
