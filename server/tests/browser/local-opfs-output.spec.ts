import { expect, test } from "@playwright/test";
import { build } from "esbuild";
import { resolve } from "node:path";

declare global {
  interface Window {
    opfsFixture: {
      supported(): Promise<boolean>;
      create(): Promise<{ name: string; size: number } | null>;
      read(reference: { name: string; size: number }): Promise<number>;
      restore(): Promise<{ name: string; size: number }>;
      collect(): Promise<void>;
      removeJob(): Promise<void>;
      large(): Promise<{
        sizes: number[];
        peak: number;
        elapsedMs: number;
        reclaimed: boolean;
      }>;
      names(): Promise<string[]>;
    };
  }
}

test("keeps OPFS exports readable across tabs and reloads, then collects only unreferenced files", async ({
  context,
  page,
}) => {
  test.setTimeout(120_000);
  const bundle = await build({
    stdin: {
      resolveDir: resolve("."),
      contents: `
        import { EncodedAudioPacketSource, EncodedPacket, Mp4OutputFormat, Output } from "mediabunny";
        import { createOpfsOutput, readOpfsOutput, releaseSavedOpfsOutput, retainOpfsOutputUrl } from "./src/services/video/opfs-output";
        import {
          acquireStartupRecoveryLease, collectOrphanedExportOutputs,
          loadExportEntries, saveExportEntries,
        } from "./src/services/video/recovery-store";
        const signal = new AbortController().signal;
        window.opfsFixture = {
          async supported() {
            if (!navigator.storage?.getDirectory || !navigator.locks?.request ||
                !globalThis.FileSystemFileHandle?.prototype.createWritable) return false;
            try {
              await navigator.storage.getDirectory();
              return true;
            } catch (error) {
              if (["UnknownError", "NotAllowedError", "SecurityError", "NotSupportedError"].includes(error.name))
                return false;
              throw error;
            }
          },
          async create() {
            const storage = await createOpfsOutput(signal, 1024 * 1024);
            if (!storage) return null;
            const output = new Output({ format: new Mp4OutputFormat({ fastStart: false }), target: storage.target });
            const audio = new EncodedAudioPacketSource("aac");
            output.addAudioTrack(audio);
            await output.start();
            await audio.add(new EncodedPacket(new Uint8Array([1, 2, 3, 4]), "key", 0, 1024 / 48000), {
              decoderConfig: { codec: "mp4a.40.2", numberOfChannels: 2, sampleRate: 48000,
                description: new Uint8Array([0x11, 0x90]) },
            });
            await output.finalize();
            const result = await storage.finish();
            await saveExportEntries([{
              id: "job", filename: "All Versions.mp4", state: "completed",
              progress: 1, message: "", rest: false,
              result: { ...result, filename: "All Versions.mp4" },
            }]);
            return result.opfs;
          },
          async large() {
            await acquireStartupRecoveryLease(signal, () => {});
            const started = performance.now();
            const MiB = 1024 * 1024;
            const block = new Uint8Array(MiB);
            const entries = [];
            let peak = 0;
            for (const [index, size] of [255, 257].entries()) {
              const storage = await createOpfsOutput(signal, (index ? 257 : 512) * MiB);
              // Drive the pinned Mediabunny 1.65.1 target exactly as a muxer
              // does. This fixture tests storage with synthetic bytes.
              const target = storage.target;
              target._start();
              for (let chunk = 0; chunk < size; chunk++) {
                block.fill(chunk % 251);
                target._write(block, chunk * MiB);
                await target._flush();
              }
              target._write(new Uint8Array([255, 254]), 8);
              await target._flush();
              await target._finalize();
              const result = await storage.finish();
              if (result.blob.size !== size * MiB) throw Error("Incorrect OPFS size");
              for (let chunk = 0; chunk < size; chunk++) {
                const start = chunk * MiB + MiB - 1;
                const byte = new Uint8Array(await result.blob.slice(start, start + 1).arrayBuffer())[0];
                if (byte !== chunk % 251) throw Error("Incorrect OPFS block order");
              }
              const header = new Uint8Array(await result.blob.slice(8, 10).arrayBuffer());
              if (header[0] !== 255 || header[1] !== 254) throw Error("Missing position rewrite");
              peak = Math.max(peak, storage.peakPendingBytes);
              entries.push({ id: "large-" + index, filename: "large.mp4", state: "completed",
                progress: 1, message: "", rest: false, result: { ...result, filename: "large.mp4" } });
            }
            await saveExportEntries(entries);
            const restored = await loadExportEntries();
            const sizes = restored.map(entry => entry.result.blob.size);
            const restoredFile = restored[1].result.blob;
            const releaseUrl = retainOpfsOutputUrl(restoredFile);
            const url = URL.createObjectURL(restoredFile);
            await saveExportEntries([]);
            await Promise.all(entries.map(e => releaseSavedOpfsOutput(e.result.blob)));
            let released = false;
            const retired = releaseSavedOpfsOutput(restoredFile).then(() => { released = true; });
            await collectOrphanedExportOutputs();
            if (released) throw Error("Released a live download URL");
            const probe = await fetch(url, { headers: { Range: "bytes=8-9" } });
            if (probe.status !== 206) {
              await probe.body?.cancel();
              throw Error("Range request not supported");
            }
            const bytes = new Uint8Array(await probe.arrayBuffer());
            if (bytes[0] !== 255 || bytes[1] !== 254) throw Error("URL lost its shared pin");
            URL.revokeObjectURL(url);
            releaseUrl();
            await retired;
            await releaseSavedOpfsOutput(restored[0].result.blob);
            await collectOrphanedExportOutputs();
            return { sizes, peak, elapsedMs: performance.now() - started,
              reclaimed: (await this.names()).length === 0 };
          },
          async restore() {
            await acquireStartupRecoveryLease(signal, () => {});
            const [entry] = await loadExportEntries();
            const url = URL.createObjectURL(entry.result.blob);
            try {
              return { name: entry.filename, size: (await (await fetch(url)).blob()).size };
            } finally { URL.revokeObjectURL(url); }
          },
          collect: collectOrphanedExportOutputs,
          read: async reference => (await readOpfsOutput(reference)).size,
          removeJob: async () => saveExportEntries([]),
          async names() {
            const root = await navigator.storage.getDirectory();
            const dir = await root.getDirectoryHandle("axfluxo-video-outputs-v1");
            const names = [];
            for await (const entry of dir.values()) names.push(entry.name);
            return names;
          },
        };
      `,
    },
    bundle: true,
    write: false,
    platform: "browser",
    define: { "process.env.NEXT_PUBLIC_BASE_PATH": '""' },
  });
  const url = "https://opfs-video-test.local/";
  await context.route(url, (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html>" }),
  );
  const open = async (tab: typeof page) => {
    await tab.goto(url);
    await tab.addScriptTag({ content: bundle.outputFiles[0].text });
  };
  await open(page);
  const supported = await page.evaluate(() => window.opfsFixture.supported());
  const reference = await page.evaluate(() => window.opfsFixture.create());
  if (!supported) {
    expect(reference).toBeNull();
    return;
  }
  expect(reference?.size).toBeGreaterThan(0);
  const other = await context.newPage();
  await open(other);
  await other.evaluate(() => window.opfsFixture.collect());
  expect(
    await other.evaluate((ref) => window.opfsFixture.read(ref!), reference),
  ).toBe(reference!.size);
  await page.reload();
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  const restored = await page.evaluate(() => window.opfsFixture.restore());
  expect(restored).toEqual({ name: "All Versions.mp4", size: reference!.size });
  await page.evaluate(() => window.opfsFixture.removeJob());
  await page.evaluate(() => window.opfsFixture.collect());
  expect(await page.evaluate(() => window.opfsFixture.names())).toEqual([
    reference!.name,
  ]);
  await page.close();
  const collector = await context.newPage();
  await open(collector);
  await collector.evaluate(() => window.opfsFixture.collect());
  expect(await collector.evaluate(() => window.opfsFixture.names())).toEqual([
    reference!.name,
  ]);
  await other.close();
  // Page.close may resolve before Chromium releases the closed tab's locks.
  // A sweep intentionally leaves locked files alone, so retry the sweep.
  await expect.poll(() => collector.evaluate(async () => {
    await window.opfsFixture.collect();
    return window.opfsFixture.names();
  })).toEqual([]);
  const large = await collector.evaluate(() => window.opfsFixture.large());
  expect(large.sizes).toEqual([255 * 1024 * 1024, 257 * 1024 * 1024]);
  expect(large.peak).toBe(1024 * 1024);
  expect(large.reclaimed).toBe(true);
  console.log("OPFS_LARGE", JSON.stringify(large));
});
