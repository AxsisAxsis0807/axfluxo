import { expect, test } from "@playwright/test";
import { build } from "esbuild";
import { resolve } from "node:path";

let bundle: string;
test.beforeAll(async () => {
  bundle = (await build({
    stdin: {
      resolveDir: resolve("."),
      contents: `
        import { encodeLocal, recorderType } from "./src/services/video/local-encode";
        window.runRecorder = async mode => {
          if (!recorderType() || !HTMLCanvasElement.prototype.captureStream) return { unsupported: true };
          const audio = new AudioContext();
          await audio.resume();
          const events = [], tracks = [];
          const Native = MediaRecorder;
          const NativeVideoEncoder = window.VideoEncoder;
          if (mode === "timed-first-frame") window.VideoEncoder = undefined;
          const nativeFillRect = CanvasRenderingContext2D.prototype.fillRect;
          let startingRecorder, heldStart, postStartFrame = false;
          const waitForFirstFrame = mode === "first-frame" || mode === "timed-first-frame";
          if (waitForFirstFrame) {
            CanvasRenderingContext2D.prototype.fillRect = function(...args) {
              const result = nativeFillRect.apply(this, args);
              if (startingRecorder?.state === "recording") {
                postStartFrame = true;
                if (heldStart) {
                  const recorder = heldStart;
                  heldStart = undefined;
                  recorder.dispatchEvent(new Event("start"));
                }
              }
              return result;
            };
          }
          window.MediaRecorder = class extends Native {
            start(...args) {
              if (waitForFirstFrame) startingRecorder = this;
              super.start(...args);
            }
            constructor(stream, options) {
              super(stream, options);
              tracks.push(...stream.getTracks());
              if (waitForFirstFrame) this.addEventListener("start", event => {
                if (!event.isTrusted || postStartFrame) return;
                event.stopImmediatePropagation();
                heldStart = this;
              }, true);
              if (mode === "start") this.addEventListener("start", event => {
                if (!event.isTrusted) return;
                event.stopImmediatePropagation();
                setTimeout(() => this.dispatchEvent(new Event("start")), 100);
              }, true);
              for (const event of ["start", "pause", "resume", "stop"]) {
                this.addEventListener(event, e => {
                  events.push(event + ":" + this.state);
                  if (mode === "stop" && event === "stop") e.stopImmediatePropagation();
                });
              }
            }
          };
          const hideLoadedData = event => event.stopImmediatePropagation();
          const createElement = document.createElement;
          if (mode === "loadeddata") {
            document.createElement = function (tag, options) {
              const element = createElement.call(this, tag, options);
              if (tag === "video") element.addEventListener("loadeddata", hideLoadedData, true);
              return element;
            };
          }
          const samples = 48000;
          const bytes = new ArrayBuffer(44 + samples * 2);
          const view = new DataView(bytes);
          const tag = (offset, str) => Array.from(str).forEach((c, i) => view.setUint8(offset+i, c.charCodeAt(0)));
          tag(0, "RIFF"); view.setUint32(4, bytes.byteLength - 8, true);
          tag(8, "WAVE"); tag(12, "fmt "); view.setUint32(16, 16, true);
          view.setUint16(20, 1, true); view.setUint16(22, 1, true);
          view.setUint32(24, 48000, true); view.setUint32(28, 96000, true);
          view.setUint16(32, 2, true); view.setUint16(34, 16, true);
          tag(36, "data"); view.setUint32(40, samples * 2, true);
          for (let i = 0; i < samples; i++)
            view.setInt16(44+i*2, Math.sin(i * 2 * Math.PI * 440 / 48000) * 16000, true);
          const url = URL.createObjectURL(new Blob([bytes], {type:"audio/wav"}));
          try {
            const result = await Promise.race([
              encodeLocal({
                filename: "fixture.mp4", width: 320, height: 180,
                timestamped: mode === "timed-first-frame",
                pieces: [{url: async () => url, start: 0, end: 0.5}],
                draw(ctx, _, seconds) {
                  ctx.fillStyle = "#4050b0"; ctx.fillRect(0,0,320,180);
                  ctx.fillStyle = "white"; ctx.fillRect(seconds*100,20,24,24);
                },
              }, audio, AbortSignal.timeout(2500), false, {processing:0}, () => {})
                .then(result => ({ bytes:result.blob.size }), error => ({ error: error.name, message: error.message })),
              new Promise(resolve => setTimeout(() => resolve({ blocked: true }), 3300)),
            ]);
            return { ...result, events, postStartFrame, released: tracks.length > 0 && tracks.every(track => track.readyState === "ended") };
          } finally {
            document.createElement = createElement;
            window.MediaRecorder = Native;
            window.VideoEncoder = NativeVideoEncoder;
            CanvasRenderingContext2D.prototype.fillRect = nativeFillRect;
            URL.revokeObjectURL(url);
            await audio.close();
          }
        };
      `,
    },
    bundle: true,
    write: false,
    platform: "browser",
  })).outputFiles[0].text;
});

for (const mode of ["loadeddata", "start", "stop", "first-frame", "timed-first-frame"] as const) {
  test(`MediaRecorder preserves transition order and cleanup when ${mode} is delayed or missing`, async ({ page }) => {
    await page.route("https://recorder-resilience.test/", route => route.fulfill({
      body: "<button>Run</button>", contentType: "text/html",
    }));
    await page.goto("https://recorder-resilience.test/");
    await page.addScriptTag({ content: bundle });
    const resultPromise = page.evaluate(mode => new Promise<Record<string, unknown>>((resolve, reject) => {
      document.querySelector("button")!.addEventListener("click", () => {
        const fixture = window as unknown as { runRecorder(mode: string): Promise<Record<string, unknown>> };
        void fixture.runRecorder(mode).then(resolve, reject);
      }, { once: true });
    }), mode);
    await page.getByRole("button", { name: "Run" }).click();
    const result = await resultPromise;
    test.skip(result.unsupported === true, "Browser cannot record this local media route");
    const detail = JSON.stringify(result);
    if (mode === "timed-first-frame") {
      // A real recorder can still produce timestamps outside the existing
      // legal bounds. In that case the completed-file gate must reject it.
      expect(result.postStartFrame, detail).toBe(true);
      if (result.error)
        expect(result.message, detail).toMatch(/完成動画の|音声時刻の不連続|書き出しは保存されませんでした/);
      else expect(result.bytes, detail).toBeGreaterThan(0);
      expect(result.released, detail).toBe(true);
      expect(result.events, detail).toEqual(["start:recording", "pause:paused", "stop:inactive"]);
      return;
    }
    if (mode === "stop") expect(result.error, detail).toBe("TimeoutError");
    else expect(result.bytes, detail).toBeGreaterThan(0);
    expect(result.released).toBe(true);
    expect(result.events).toEqual([
      "start:recording", "pause:paused", "resume:recording", "pause:paused", "stop:inactive",
    ]);
  });
}
