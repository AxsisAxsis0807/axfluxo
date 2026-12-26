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
      names(): Promise<string[]>;
    };
  }
}

test("keeps OPFS exports readable across tabs and reloads, then collects only unreferenced files", async ({
  context,
  page,
}) => {
  test.setTimeout(60_000);
  const bundle = await build({
    stdin: {
      resolveDir: resolve("."),
      contents: `
        import { EncodedAudioPacketSource, EncodedPacket, Mp4OutputFormat, Output } from "mediabunny";
        import { createOpfsOutput, readOpfsOutput } from "./src/services/video/opfs-output";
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
  await other.close();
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
  expect(await collector.evaluate(() => window.opfsFixture.names())).toEqual(
    [],
  );
});
