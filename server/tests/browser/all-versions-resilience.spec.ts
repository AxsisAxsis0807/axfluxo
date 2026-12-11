import { test, expect } from "@playwright/test";
import { createCanvas } from "@napi-rs/canvas";
import { build } from "esbuild";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { REFERENCE_BACKGROUND } from "../../../src/domain/video/all-versions-reference";

let bundle: string, media: Buffer;
const owner = "11111111-1111-4111-8111-111111111111",
  asset = "22222222-2222-4222-8222-222222222222",
  version = "33333333-3333-4333-8333-333333333333",
  image = "44444444-4444-4444-8444-444444444444",
  imageVersion = "55555555-5555-4555-8555-555555555555",
  secondImage = "66666666-6666-4666-8666-666666666666",
  secondVersion = "77777777-7777-4777-8777-777777777777",
  hash = "a".repeat(64);

test.beforeAll(async () => {
  const r = await build({
    entryPoints: [
      new URL("all-versions-fixture.tsx", import.meta.url).pathname,
    ],
    bundle: true,
    write: false,
    platform: "browser",
    format: "iife",
    jsx: "automatic",
    define: { "process.env": "{}", "process.env.NODE_ENV": '"test"' },
  });
  bundle = r.outputFiles[0].text;
  const dir = await mkdtemp(join(tmpdir(), "av-resilience-")),
    path = join(dir, "preview.mp4");
  execFileSync("ffmpeg", [
    "-v", "error",
    "-f", "lavfi",
    "-i", "color=black:size=64x36:rate=30:duration=2",
    "-f", "lavfi",
    "-i", "sine=frequency=440:sample_rate=48000:duration=2",
    "-c:v", "libx264",
    "-threads", "1",
    "-c:a", "aac",
    "-y", path,
  ]);
  media = await readFile(path);
});

test("slow cover access and a 390px screen keep the editor error-free and inside the viewport", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  const headers = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers":
      "authorization,content-type,idempotency-key,if-match,x-project-owner",
    "access-control-allow-methods": "GET,POST,OPTIONS",
  };
  let accessDelay = 0;
  await page.route("https://av-api.test/**", async (route) => {
    const req = route.request(),
      path = new URL(req.url()).pathname;
    if (req.method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers });
      return;
    }
    const json = async (body: unknown, status = 200) =>
      route.fulfill({
        status,
        headers,
        contentType: "application/json",
        body: JSON.stringify(body),
      });
    if (path === "/v1/developer/me") {
      await json({ ownerId: owner, membership: "developer" });
      return;
    }
    if (path === "/cloud/folders") {
      await json({ items: [], nextCursor: null });
      return;
    }
    if (path === "/cloud/assets") {
      await json({
        items: [
          {
            id: asset,
            folderId: null,
            name: "song.wav",
            deleted: false,
            versionId: version,
            hash,
            kind: "audio",
            mime: "audio/wav",
            size: 100,
          },
          {
            id: image,
            folderId: null,
            name: "cover.png",
            deleted: false,
            versionId: imageVersion,
            hash,
            kind: "image",
            mime: "image/png",
            size: 100,
          },
          {
            id: secondImage,
            folderId: null,
            name: "cover-blue.png",
            deleted: false,
            versionId: secondVersion,
            hash,
            kind: "image",
            mime: "image/png",
            size: 100,
          },
        ],
        nextCursor: null,
      });
      return;
    }
    if (path.endsWith("/preview")) {
      await json({
        versionId: version,
        assetId: asset,
        hash,
        durationUs: 2000000,
        width: 64,
        height: 36,
        mapping: {
          sourceFirstPtsUs: 0,
          proxyFirstPtsUs: 0,
          sourceTimeBase: "1/48000",
          proxyTimeBase: "1/1000000",
        },
        rate: { numerator: 30, denominator: 1 },
        rotationDegrees: 0,
        proxy: "https://av-media.test/preview.mp4",
        thumbnail: "https://av-media.test/cover.png",
        waveform: "https://av-media.test/wave.json",
        expiresAt: Date.now() + 60000,
      });
      return;
    }
    if (path.endsWith("/access")) {
      if (accessDelay) await new Promise((r) => setTimeout(r, accessDelay));
      await json({
        url: path.includes(secondVersion)
          ? "https://av-media.test/cover-blue.png"
          : "https://av-media.test/cover.png",
        expiresAt: Date.now() + 60000,
      });
      return;
    }
    await json({ error: { code: "NOT_FOUND" } }, 404);
  });
  const canvas = createCanvas(32, 32);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ee321c";
  ctx.fillRect(0, 0, 32, 32);
  const red = await canvas.encode("png");
  ctx.fillStyle = "#1534ec";
  ctx.fillRect(0, 0, 32, 32);
  const blue = await canvas.encode("png");
  await page.route("https://av-media.test/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith(".mp4")) {
      await route.fulfill({
        headers: { ...headers, "accept-ranges": "bytes" },
        contentType: "video/mp4",
        body: media,
      });
    } else if (path.endsWith(".json"))
      await route.fulfill({
        headers,
        contentType: "application/json",
        body: JSON.stringify({
          schemaVersion: 1,
          versionId: version,
          hash,
          originUs: 0,
          sampleRate: 8000,
          levels: [
            {
              stepUs: 100000,
              peaks: Array.from({ length: 60 }, (_, i) => (i % 2 ? 0.5 : -0.5)),
            },
          ],
        }),
      });
    else
      await route.fulfill({
        headers,
        contentType: "image/png",
        body: path.endsWith("/cover-blue.png") ? blue : red,
      });
  });
  await page.route(
    `https://all-versions-resilience.test/${REFERENCE_BACKGROUND}`,
    (route) =>
      route.fulfill({
        path: join("public", REFERENCE_BACKGROUND),
        contentType: "image/webp",
      }),
  );
  await page.route("https://all-versions-resilience.test/", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: '<!doctype html><html lang="ja"><div id="root"></div></html>',
    }),
  );
  for (const font of ["Aleo.ttf", "ReferenceClock.ttf"]) {
    await page.route(
      "https://all-versions-resilience.test/fonts/" + font,
      (route) =>
        route.fulfill({
          path: "public/fonts/" + font,
          contentType: "font/ttf",
        }),
    );
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("https://all-versions-resilience.test/");
  await page.addScriptTag({ content: bundle });
  const noHorizontalOverflow = async (step: string) => {
    const sizes = await page.evaluate(() => ({
      scroll: document.documentElement.scrollWidth,
      client: document.documentElement.clientWidth,
    }));
    expect(sizes.scroll, `step ${step}`).toBeLessThanOrEqual(sizes.client + 1);
  };
  const previewError = page.getByText("previewを準備できませんでした。");

  await page.getByRole("button", { name: "使用：song.wav" }).click();
  await page.getByRole("button", { name: "使用：cover.png" }).click();
  await page.getByRole("button", { name: "2. 音声編集" }).click();
  await expect(
    page.getByLabel("参考レイアウト合成プレビュー"),
  ).toBeVisible();
  await noHorizontalOverflow("trim");

  // The signed URL is still pending when the reference preview mounts.
  // An empty <img src> must not be decoded or reported as a preview failure.
  accessDelay = 1500;
  await page.getByRole("button", { name: "1. 素材" }).click();
  await page.getByRole("button", { name: "使用：cover-blue.png" }).click();
  await page.getByRole("button", { name: "2. 音声編集" }).click();
  await page.waitForTimeout(500);
  await expect(previewError).toHaveCount(0);
  await page.waitForTimeout(1600);
  await expect(previewError).toHaveCount(0);
  const preview = page.getByLabel("参考レイアウト合成プレビュー");
  const warmth = () =>
    preview.evaluate((element: HTMLCanvasElement) => {
      const pixel = element
        .getContext("2d")!
        .getImageData(element.width * 0.84, element.height * 0.4, 1, 1).data;
      return pixel[0] - pixel[2];
    });
  await expect.poll(warmth).toBeLessThan(-50);

  // Long unbroken names and marker rows must not push the phone layout wider.
  const longName =
    "Very long unbroken version name ".repeat(8) + "X".repeat(120);
  await page.getByRole("button", { name: "3. 名前" }).click();
  await page.getByLabel("version名（1行につき1つ）").fill(`${longName}\nSecond`);
  await noHorizontalOverflow("names");
  for (const step of ["2. 音声編集", "4. デザイン", "5. 全長preview", "6. 書き出し"]) {
    await page.getByRole("button", { name: step }).click();
    await noHorizontalOverflow(step);
  }
  await expect(page.getByLabel("検出事項")).toContainText(
    "名前とversionの数が一致しません。",
  );
  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
});

test("the provisional backdrop stays blurred when the canvas filter is ignored, as on iOS Safari", async ({
  page,
}) => {
  const { outputFiles: [bundle] } = await build({
    stdin: {
      resolveDir: process.cwd(),
      contents: `
        import { buildLocalJobs } from './src/services/video/local-project';
        import { canvasFilterSupported } from './src/services/video/all-versions-canvas';
        const created = [];
        const nativeCreate = document.createElement.bind(document);
        document.createElement = (tag, options) => {
          const element = nativeCreate(tag, options);
          if (String(tag).toLowerCase() === 'canvas') created.push(element);
          return element;
        };
        window.inspectBackdrop = async () => {
          const cover = document.createElement('canvas');
          cover.width = cover.height = 32;
          const context = cover.getContext('2d');
          context.fillStyle = '#40b080';
          context.fillRect(0, 0, 32, 32);
          const file = new File([], 'sound.wav');
          const [job] = await buildLocalJobs({
            mode: 'all-versions', layout: 'provisional-v1',
            cover: cover.toDataURL(), names: 'Name',
            sources: [{ id: 'one', file, url: 'unused', start: 0, end: 2, duration: 2, markers: '' }],
            ranges: [],
          });
          const canvas = document.createElement('canvas');
          canvas.width = job.width;
          canvas.height = job.height;
          const ctx = canvas.getContext('2d');
          created.length = 0;
          job.draw(ctx, document.createElement('video'), 1);
          // 12px left of the 600px cover: sharp rendering leaves it black.
          return {
            supported: canvasFilterSupported(),
            edge: ctx.getImageData(648, 430, 1, 1).data[1],
            inside: ctx.getImageData(960, 430, 1, 1).data[1],
            scratch: Boolean(window.__scratch),
          };
        };
      `,
    },
    bundle: true,
    write: false,
    platform: "browser",
    define: { "process.env.NEXT_PUBLIC_BASE_PATH": '""' },
  });
  await page.addInitScript(() => {
    // Safari exposes ctx.filter but ignores it. The probe must detect that.
    Object.defineProperty(CanvasRenderingContext2D.prototype, "filter", {
      configurable: true,
      get: () => "none",
      set: () => {},
    });
    const descriptor = Object.getOwnPropertyDescriptor(
      HTMLCanvasElement.prototype,
      "width",
    )!;
    Object.defineProperty(HTMLCanvasElement.prototype, "width", {
      ...descriptor,
      set(value: number) {
        if (value === 120) (window as unknown as { __scratch: boolean }).__scratch = true;
        descriptor.set!.call(this, value);
      },
    });
  });
  await page.route("https://ax-backdrop.test/", (route) =>
    route.fulfill({ contentType: "text/html", body: "<html></html>" }),
  );
  for (const font of ["Aleo.ttf", "ReferenceClock.ttf"])
    await page.route("https://ax-backdrop.test/fonts/" + font, (route) =>
      route.fulfill({ path: "public/fonts/" + font, contentType: "font/ttf" }),
    );
  await page.route(
    `https://ax-backdrop.test/${REFERENCE_BACKGROUND}`,
    (route) =>
      route.fulfill({
        path: join("public", REFERENCE_BACKGROUND),
        contentType: "image/webp",
      }),
  );
  await page.goto("https://ax-backdrop.test/");
  await page.addScriptTag({ content: bundle.text });
  const result = await page.evaluate(() =>
    (window as unknown as {
      inspectBackdrop: () => Promise<{
        supported: boolean;
        edge: number;
        inside: number;
        scratch: boolean;
      }>;
    }).inspectBackdrop(),
  );
  expect(result.supported).toBe(false);
  expect(result.inside).toBeGreaterThan(150);
  expect(result.edge).toBeGreaterThan(0);
  // The Safari fallback renders through its reduced scratch canvas.
  expect(result.scratch).toBe(true);
});
