import { execFileSync } from "node:child_process";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, expect } from "@playwright/test";
import { build } from "esbuild";
test.setTimeout(60_000);
let bundle: string;
test.beforeAll(async () => {
  const result = await build({
    entryPoints: [
      new URL("developer-entry-fixture.tsx", import.meta.url).pathname,
    ],
    bundle: true,
    write: false,
    platform: "browser",
    format: "iife",
    jsx: "automatic",
    define: {
      "process.env": "{}",
      "process.env.NODE_ENV": '"test"',
      "process.env.NEXT_PUBLIC_BASE_PATH": '""',
    },
    plugins: [
      {
        name: "session",
        setup(b) {
          b.onLoad({ filter: /\/services\/auth\.ts$/ }, () => ({
            loader: "ts",
            contents: `
      const auth = { getSession: async () => ({ data: {session: {access_token: "test", expires_at: 9999999999, user_metadata: {role:"developer"}, user: {id: "11111111-1111-4111-8111-111111111111"}}},error: null}), onAuthStateChange: () => ({data: {subscription: {unsubscribe(){}}}}) };
      export const authClient = () => ({auth, rpc: async () => { const r=await fetch("https://entry-api.test/access",{method:"POST"}); return {data:await r.json(),error: r.ok ? null : {code:"RPC_FAILED"}}; }}); export const authError = () => "error"; export const authRedirect = () => "/";`,
          }));
        },
      },
    ],
  });
  bundle = result.outputFiles[0].text;
});
for (const scenario of [
  "all-versions",
  "fnf-showcase",
  "failed-waveform",
] as const)
  test(`local ${scenario} accepts device files and exports without video API`, async ({
    page,
  }) => {
    const mode = scenario === "failed-waveform" ? "fnf-showcase" : scenario;
    const dir = await mkdtemp(join(tmpdir(), "local-tool-")),
      file = join(dir, "source.mp4"),
      cover = join(dir, "cover.png");
    execFileSync("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=blue:size=160x90:rate=30:duration=1",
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
      file,
    ]);
    execFileSync("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=red:size=16x16",
      "-frames:v",
      "1",
      "-threads",
      "1",
      "-y",
      cover,
    ]);
    const unexpected: string[] = [],
      errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("request", (r) => {
      if (
        !r.url().startsWith("https://entry.test/") &&
        !r.url().startsWith("blob:") &&
        !r.url().startsWith("https://entry-api.test/access")
      )
        unexpected.push(r.url());
    });
    await page.route("https://entry-api.test/access", (r) =>
      r.fulfill({
        headers: { "access-control-allow-origin": "*" },
        contentType: "application/json",
        body: JSON.stringify({
          ownerId: "11111111-1111-4111-8111-111111111111",
          membership: "developer",
          validUntil: new Date(Date.now() + 60000).toISOString(),
        }),
      }),
    );
    await page.route("https://entry.test/**", (r) =>
      r.fulfill(
        new URL(r.request().url()).pathname === "/bundle.js"
          ? { contentType: "application/javascript", body: bundle }
          : {
              contentType: "text/html",
              body: '<html><div id="root"></div><script src="/bundle.js"></script></html>',
            },
      ),
    );
    for (const font of ["Aleo.ttf", "ReferenceClock.ttf"]) {
      await page.route("https://entry.test/fonts/" + font, (route) =>
        route.fulfill({
          path: "public/fonts/" + font,
          contentType: "font/ttf",
        }),
      );
    }
    await page.goto(`https://entry.test/developer/${mode}/`);
    await page
      .getByLabel("パスコード", { exact: true })
      .fill("test-only-passcode");
    await page
      .getByLabel("パスコードの確認", { exact: true })
      .fill("test-only-passcode");
    await page.getByRole("button", { name: "設定してロック解除" }).click();
    await expect(
      page.getByRole("heading", { name: "Developer Studio", exact: true }),
    ).toBeVisible();
    await page.goto(`https://entry.test/developer/${mode}/`);
    const files = [
      {
        name: "source.mp4",
        mimeType: "video/mp4",
        buffer: await readFile(file),
      },
    ];
    if (mode === "all-versions") {
      const audioInputs = [
        ["mp3", "audio/mpeg", ["-vn", "-c:a", "libmp3lame"]],
        ["wav", "audio/wav", ["-vn", "-c:a", "pcm_s16le"]],
      ] as const;
      const videoInputs = [
        ["m4a", "audio/mp4", ["-vn", "-c:a", "aac"]],
        ["mov", "video/quicktime", ["-c", "copy"]],
      ] as const;
      // The mobile workflow selects audio files. Keep the desktop mixed-source
      // coverage separately without relying on the Linux AAC-in-video demux path.
      const chromium = test.info().project.name === "chromium";
      if (!chromium) files.length = 0;
      for (const [extension, mimeType, options] of [
        ...audioInputs,
        ...(chromium ? videoInputs : []),
      ]) {
        const path = join(dir, `source.${extension}`);
        execFileSync("ffmpeg", [
          "-v",
          "error",
          "-i",
          file,
          ...options,
          "-y",
          path,
        ]);
        files.push({
          name: `source.${extension}`,
          mimeType,
          buffer: await readFile(path),
        });
      }
    }
    if (scenario === "failed-waveform")
      await page.evaluate(() => {
        AudioContext.prototype.decodeAudioData = async () => {
          throw Error("test waveform failure");
        };
      });
    await page.getByLabel("端末の素材", { exact: true }).setInputFiles(files);
    await expect(
      page.getByRole("button", { name: "端末内で書き出す" }),
    ).toBeEnabled();
    if (mode === "all-versions") {
      await page.getByLabel("カバー画像").setInputFiles({
        name: "cover.png",
        mimeType: "image/png",
        buffer: await readFile(cover),
      });
      await page
        .getByLabel("バージョン名（改行区切り）")
        .fill(files.map((_, i) => `local version ${i + 1}`).join("\n"));
      // Keep the imported default end on every browser. Full MP3/WAV
      // decoding must succeed without the old manual 0.9-second trim.
    } else {
      await page.getByLabel("譜面名", { exact: true }).fill("local chart");
      await page
        .getByRole("button", { name: "rangeを追加", exact: true })
        .click();
      await page
        .getByLabel("譜面名", { exact: true })
        .nth(1)
        .fill("second chart");
    }
    await page
      .getByRole("button", { name: "テンプレートを端末に保存" })
      .click();
    await page
      .getByRole("button", { name: "端末のテンプレートを読み込む" })
      .click();
    if (mode === "all-versions")
      await page.getByRole("article", { name: "音源 1", exact: true }).getByRole("button", { name: "切り取り", exact: true }).click();
    if (scenario === "failed-waveform")
      await expect(
        page.getByText(/この素材の音声形式を端末で解析できません/),
      ).toBeVisible();
    else
      await expect(
        page.getByText("音声波形の解析完了", { exact: true }).first(),
      ).toBeVisible();
    await page.getByRole("button", { name: "合成プレビューを更新" }).click();
    await expect(
      page.getByRole("region", { name: "合成プレビュー" }).locator("canvas"),
    ).toBeVisible();
    // Refresh the exact same settings repeatedly and prove the actual media
    // can play, not merely that a canvas or a media element exists.
    const preview = page.getByRole("region", { name: "合成プレビュー" });
    const media = preview.locator(mode === "all-versions" ? "audio" : "video");
    for (let refresh = 0; refresh < 3; refresh++) {
      if (refresh > 0) {
        const previous = await media.elementHandle();
        if (!previous) throw Error("Missing previous preview media");
        await page.getByRole("button", { name: "合成プレビューを更新" }).click();
        // Do not accidentally test playback of the previous job while the
        // asynchronous preparation of the replacement job is still pending.
        await expect.poll(() => previous.evaluate(el => el.isConnected)).toBe(false);
        await previous.dispose();
      }
      await expect(media).toHaveAttribute("src", /^blob:/);
      // In the mobile WebKit trace, the video controls were below the viewport.
      // Reproduce a user actually scrolling to the controls before playback.
      await media.scrollIntoViewIfNeeded();
      await expect(media).toBeInViewport();
      const observed = await media.evaluateHandle((el: HTMLMediaElement) => {
        const events: object[] = [];
        const names = ["loadstart","loadedmetadata","loadeddata","canplay","play","playing","pause","seeking","seeked","waiting","stalled","suspend","timeupdate","error","emptied","ended"];
        const record = (e: Event) => events.push({
          event:e.type, time:el.currentTime, ready:el.readyState,
          paused:el.paused, seeking:el.seeking, at:performance.now(),
        });
        for (const name of names) el.addEventListener(name,record);
        return {events, stop:()=>{for(const name of names)el.removeEventListener(name,record);}};
      });
      try {
        await media.evaluate(async (el: HTMLMediaElement) => {
          el.muted = true;
          await el.play();
        });
        await expect.poll(() => media.evaluate((el: HTMLMediaElement) => el.currentTime)).toBeGreaterThan(0.05);
      } catch (error) {
        const state = await media.evaluate((el: HTMLMediaElement) => ({
          currentTime: el.currentTime, duration: el.duration,
          paused: el.paused, seeking: el.seeking, ended: el.ended,
          readyState: el.readyState, networkState: el.networkState,
          error: el.error?.message, hasSrc: !!el.getAttribute("src"),
          visibility: document.visibilityState,
          rect: el.getBoundingClientRect().toJSON(), viewportHeight: innerHeight,
        }));
        console.log("Preview playback failure", mode, refresh, JSON.stringify(state));
        console.log("Preview playback events", JSON.stringify(await observed.evaluate(probe=>probe.events)));
        // Diagnostic control only: use the identical Blob URL in a plain
        // video element, without AxFluxo drawing or metadata handlers.
        // Never replace or suppress the original failed product assertion.
        if (mode === "fnf-showcase") {
          try {
            const comparison = await media.evaluate(async (el: HTMLMediaElement) => {
              const url = el.getAttribute("src")!;
              el.pause();
              const probe = document.createElement("video");
              probe.muted = true; probe.playsInline = true; probe.controls = true;
              probe.style.cssText = "position:fixed;top:0;left:0;width:160px;height:90px;z-index:99999";
              document.body.append(probe);
              const events: string[] = [];
              for(const name of ["loadedmetadata","loadeddata","playing","pause","seeking","seeked","waiting","stalled","error","timeupdate"])
                probe.addEventListener(name,()=>events.push(name+":"+probe.currentTime));
              const sleep = (ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms));
              const result = [];
              try {
                for(const seekZero of [false,true]) {
                  probe.pause();probe.removeAttribute("src");probe.load();
                  const start = events.length;
                  probe.onloadedmetadata = seekZero ? ()=>{probe.currentTime=0;} : null;
                  probe.src = url;
                  const play = probe.play().then(()=>"resolved",e=>String(e));
                  const outcome = await Promise.race([play,sleep(2000).then(()=>"timeout")]);
                  const deadline=performance.now()+2000;
                  while(probe.currentTime<=0.05 && performance.now()<deadline) await sleep(50);
                  result.push({seekZero,outcome,time:probe.currentTime,ready:probe.readyState,paused:probe.paused,seeking:probe.seeking,error:probe.error?.message,events:events.slice(start)});
                }
                return result;
              } finally {
                probe.pause();probe.removeAttribute("src");probe.load();probe.remove();
              }
            });
            console.log("Native same-blob playback controls", JSON.stringify(comparison));
          } catch (diagnosticError) {
            console.log("Native playback diagnostic failed", String(diagnosticError));
          }
        }
        throw error;
      } finally {
        await observed.evaluate(probe=>probe.stop());
        await observed.dispose();
        await media.evaluate((el: HTMLMediaElement) => el.pause());
      }
    }
    if (mode === "all-versions") {
      // PR59-01: delay the first real cover decode callback, allow the
      // later refresh to finish, and only then deliver the older result.
      // Also cover rejection and pagehide, neither of which may resurrect
      // a superseded preview. All actual drawing and playback remain real.
      const refresh = page.getByRole("button", {name:"合成プレビューを更新"});
      for (const outcome of ["success", "error", "pagehide"] as const) {
        const gate = await page.evaluateHandle(() => {
          const descriptor = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype,"src")!;
          let captured = false, ready = false;
          const held: HTMLImageElement[] = [];
          let release: ((fail:boolean)=>void) | undefined;
          Object.defineProperty(HTMLImageElement.prototype,"src",{
            ...descriptor,
            set(this: HTMLImageElement,value:string) {
              if (!captured && value.startsWith("blob:") && !this.isConnected && this.onload) {
                captured = true;
                held.push(this);
                const onload = this.onload, onerror = this.onerror;
                this.onload = event => {
                  ready = true;
                  release = fail => {
                    if (fail) onerror?.call(this,new Event("error"));
                    else onload.call(this,event);
                  };
                };
              }
              descriptor.set!.call(this,value);
            },
          });
          return {
            ready:()=>ready,
            cleaned:()=>held.length === 1 && !held[0].hasAttribute("src") && held[0].onload === null && held[0].onerror === null,
            release:(fail:boolean)=>{if(!release)throw Error("Cover gate not ready");release(fail);},
            restore:()=>Object.defineProperty(HTMLImageElement.prototype,"src",descriptor),
          };
        });
        try {
          await refresh.click();
          await expect.poll(()=>gate.evaluate(x=>x.ready())).toBe(true);
          if (outcome === "pagehide") {
            await page.evaluate(()=>window.dispatchEvent(new Event("pagehide")));
            await expect(preview).toHaveCount(0);
            await expect.poll(()=>gate.evaluate(x=>x.cleaned())).toBe(true);
            await gate.evaluate(x=>x.release(false));
            await page.waitForTimeout(350);
            await expect(preview).toHaveCount(0);
            await refresh.click();
            await expect(media).toHaveAttribute("src",/^blob:/);
          } else {
            const before = await media.elementHandle();
            if (!before) throw Error("No previous preview");
            await refresh.click();
            await expect.poll(()=>gate.evaluate(x=>x.cleaned())).toBe(true);
            await expect.poll(()=>before.evaluate(el=>el.isConnected)).toBe(false);
            await before.dispose();
            await expect(media).toHaveAttribute("src",/^blob:/);
            await media.scrollIntoViewIfNeeded();
            const newest = await media.elementHandle();
            if (!newest) throw Error("No newest preview");
            try {
              await media.evaluate(async (el:HTMLMediaElement)=>{
                el.muted=true;
                el.playbackRate=0.5;
                await el.play();
              });
              await expect.poll(()=>media.evaluate((el:HTMLMediaElement)=>el.currentTime)).toBeGreaterThan(0.05);
              await gate.evaluate((x,fail)=>x.release(fail),outcome==="error");
              // Let the actual image callback and asynchronous job build
              // settle, while the later preview continues playing.
              await page.waitForTimeout(350);
              expect(await newest.evaluate(el=>({connected:el.isConnected,paused:(el as HTMLMediaElement).paused,time:(el as HTMLMediaElement).currentTime}))).toMatchObject({connected:true,paused:false});
              expect(await newest.evaluate(el=>(el as HTMLMediaElement).currentTime)).toBeGreaterThan(0.1);
              await expect(page.getByText("画像を読み込めません。",{exact:true})).toHaveCount(0);
            } finally {
              await newest.dispose();
              await media.evaluate((el:HTMLMediaElement)=>el.pause());
            }
          }
        } finally {
          await gate.evaluate(x=>x.restore());
          await gate.dispose();
        }
      }
      // A burst of updates must leave at most one active private cover image
      // immediately, without waiting for the 30-second image timeout or GC.
      const previous = await media.elementHandle();
      if (!previous) throw Error("No previous preview for burst");
      const burst = await refresh.evaluate((button: HTMLButtonElement) => {
        const descriptor = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src")!;
        const images: HTMLImageElement[] = [];
        Object.defineProperty(HTMLImageElement.prototype, "src", {
          ...descriptor,
          set(this: HTMLImageElement, value: string) {
            if (value.startsWith("blob:") && !this.isConnected && this.onload) images.push(this);
            descriptor.set!.call(this, value);
          },
        });
        try {
          for (let i=0; i<100; i++) button.click();
          return {
            total: images.length,
            cleaned: images.slice(0,-1).filter(image => !image.hasAttribute("src") && image.onload === null && image.onerror === null).length,
            latestActive: !!images.at(-1)?.getAttribute("src") && !!images.at(-1)?.onload,
          };
        } finally {
          Object.defineProperty(HTMLImageElement.prototype, "src", descriptor);
        }
      });
      expect(burst).toEqual({total:100, cleaned:99, latestActive:true});
      await expect.poll(()=>previous.evaluate(el=>el.isConnected)).toBe(false);
      await previous.dispose();
      await expect(media).toHaveAttribute("src", /^blob:/);
      await media.scrollIntoViewIfNeeded();
      await media.evaluate(async (el:HTMLMediaElement)=>{el.muted=true;await el.play();});
      await expect.poll(()=>media.evaluate((el:HTMLMediaElement)=>el.currentTime)).toBeGreaterThan(0.05);
      await media.evaluate((el:HTMLMediaElement)=>el.pause());
      console.log("Preview image burst: 99 of 100 obsolete images detached synchronously; latest played");
    }
    const available = await page.evaluate(
      (toolMode) =>
        (toolMode === "all-versions" &&
          typeof VideoEncoder !== "undefined" &&
          typeof AudioEncoder !== "undefined" &&
          typeof AudioDecoder !== "undefined" &&
          typeof OfflineAudioContext !== "undefined") ||
        (typeof MediaRecorder !== "undefined" &&
          [
            "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
            "video/mp4",
            "video/webm;codecs=vp8,opus",
          ].some((t) => MediaRecorder.isTypeSupported(t))),
      mode,
    );
    await page.getByRole("button", { name: "端末内で書き出す" }).click();
    if (available) {
      await page.getByRole("button", { name: /詳細を開く/ }).click();
      await expect(
        page
          .getByRole("dialog", { name: "エクスポート管理" })
          .getByText("完了・保存できます", { exact: false }),
      ).toHaveCount(mode === "fnf-showcase" ? 2 : 1, { timeout: 20000 });
      const save = page.getByRole("link", { name: /を保存/ });
      await expect(save).toHaveCount(mode === "fnf-showcase" ? 2 : 1);
      const downloadPromise = page.waitForEvent("download");
      await save.first().click();
      const downloaded = await downloadPromise;
      const saved = join(dir, downloaded.suggestedFilename());
      await downloaded.saveAs(saved);
      const probe = JSON.parse(
        execFileSync(
          "ffprobe",
          ["-v", "error", "-show_streams", "-of", "json", saved],
          { encoding: "utf8" },
        ),
      );
      expect(
        probe.streams.some(
          (s: { codec_type: string }) => s.codec_type === "audio",
        ),
      ).toBe(true);
      expect(
        probe.streams.some(
          (s: { codec_type: string }) => s.codec_type === "video",
        ),
      ).toBe(true);
      if (mode === "all-versions") {
        const opfsFiles = () => page.evaluate(async () => {
          try {
            const root = await navigator.storage?.getDirectory?.();
            const folder = await root?.getDirectoryHandle("axfluxo-video-outputs-v1");
            if (!folder) return [];
            const names: string[] = [];
            for await (const file of (folder as FileSystemDirectoryHandle & {
              values(): AsyncIterable<FileSystemHandle>;
            }).values()) names.push(file.name);
            return names;
          } catch (error) {
            if (error instanceof DOMException &&
                ["UnknownError", "NotFoundError", "NotAllowedError", "SecurityError", "NotSupportedError"].includes(error.name))
              return [];
            throw error;
          }
        });
        const before = await opfsFiles();
        if (test.info().project.name === "chromium") expect(before).toHaveLength(1);
        page.once("dialog", dialog => dialog.accept());
        await page.getByRole("button", { name: "保存できました（一時データを削除）" }).click();
        await expect(save).toHaveCount(0);
        await expect.poll(opfsFiles).toEqual([]);
      }
    } else
      await expect(
        page
          .getByRole("region", { name: "端末内書き出し", exact: true })
          .getByRole("status"),
      ).toContainText("対応していません");
    expect(unexpected).toEqual([]);
    expect(errors).toEqual([]);
  });
