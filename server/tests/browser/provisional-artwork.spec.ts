import { expect, test } from "@playwright/test";
import { build } from "esbuild";
import { resolve } from "node:path";

test("provisional export flattens its cover once and preserves the background pixels", async ({ page }) => {
  const bundle = await build({
    stdin: {
      resolveDir: resolve("."),
      contents: `
        import { buildLocalJobs } from "./src/services/video/local-project";
        import { drawAllVersionsCover, drawBlurredCover } from "./src/services/video/all-versions-canvas";
        import { imageForEncode } from "./src/services/video/local-encode";
        window.compare = async () => {
          const cover = document.createElement("canvas");
          cover.width = cover.height = 32;
          const brush = cover.getContext("2d");
          brush.fillStyle = "#fb0030"; brush.fillRect(0, 0, 15, 32);
          brush.fillStyle = "#1250a0"; brush.fillRect(15, 12, 17, 20);
          const url = cover.toDataURL();
          const file = new File(["fixture"], "audio.wav");
          const [job] = await buildLocalJobs({
            id:"fixture", mode:"all-versions", layout:"provisional-v1",
            cover:url, coverId:"cover", names:"Normal", ranges:[],
            sources:[{id:"a",file,url:"",start:0,end:2,duration:2,markers:""}],
          });
          const makeCanvas = () => {
            const canvas = document.createElement("canvas");
            canvas.width = job.width; canvas.height = job.height;
            return canvas.getContext("2d", {alpha:false});
          };
          const expected = makeCanvas();
          expected.fillStyle = "black";
          expected.fillRect(0, 0, 1920, 1080);
          const image = await imageForEncode(url);
          drawBlurredCover(expected, image, 1920, 1080, 2080, 1200, 0.65);
          drawAllVersionsCover(expected, image, 660, 130, 600);
          const actual = makeCanvas();
          let imageDraws = 0;
          const drawImage = actual.drawImage;
          actual.drawImage = function (source, ...args) {
            if (source instanceof HTMLImageElement) imageDraws++;
            drawImage.call(this, source, ...args);
          };
          for (let i=0;i<3;i++) job.draw(actual, document.createElement("video"), 0);
          const pixels = ctx => ctx.getImageData(0,0,job.width,job.height).data;
          const a = pixels(actual), b = pixels(expected);
          let diff = 0;
          for (let i=0;i<a.length;i++) if (a[i] !== b[i]) diff++;
          return { diff, imageDraws };
        };
      `,
    },
    bundle: true, platform: "browser", write: false,
  });
  await page.route("https://provisional-artwork.test/", route => route.fulfill({
    contentType: "text/html", body: "<!doctype html>",
  }));
  await page.goto("https://provisional-artwork.test/");
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  const result = await page.evaluate(() =>
    (window as unknown as { compare(): Promise<unknown> }).compare());
  expect(result).toEqual({ diff: 0, imageDraws: 0 });
});
