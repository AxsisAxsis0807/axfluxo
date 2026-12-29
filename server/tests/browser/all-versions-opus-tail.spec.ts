import { expect, test } from "@playwright/test";
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { opusPacketSamples } from "../../../src/services/video/local-timed-opus";

for (const [duration, forceOpus] of [[0.5, false], [1, false], [1.5, false], [3, false], [10, false], [30, false], [1, true]] as const) {
test(`${duration}s timed export keeps the first and last audio samples (${forceOpus ? "forced VP9/Opus fallback" : "default codec selection"})`, async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  const { outputFiles: [bundle] } = await build({
    stdin: {
      resolveDir: resolve("."),
      contents: `
        import { encodeLocal, usesTimedLocalEncoding } from "./src/services/video/local-encode";
        import { canEncodeAudio, canEncodeVideo } from "mediabunny";
        window.exportOneSecond = async (forceOpus, abortAt) => {
          const rate = 48000, seconds = ${duration}, samples = Math.round(seconds * rate), bytes = new ArrayBuffer(44 + samples * 4);
          const view = new DataView(bytes);
          const ascii = (at, value) => { for (let i = 0; i < value.length; i++) view.setUint8(at + i, value.charCodeAt(i)); };
          ascii(0, "RIFF"); view.setUint32(4, bytes.byteLength - 8, true);
          ascii(8, "WAVE"); ascii(12, "fmt "); view.setUint32(16, 16, true);
          view.setUint16(20, 1, true); view.setUint16(22, 2, true);
          view.setUint32(24, rate, true); view.setUint32(28, rate * 4, true);
          view.setUint16(32, 4, true); view.setUint16(34, 16, true);
          ascii(36, "data"); view.setUint32(40, samples * 4, true);
          for (let i = 0; i < samples; i++) {
            view.setInt16(44 + i * 4, Math.round(20000 * Math.sin(2 * Math.PI * (i < 4800 ? 880 : 660) * i / rate)), true);
            view.setInt16(46 + i * 4, Math.round(20000 * Math.sin(2 * Math.PI * (i < 4800 ? 1100 : 440) * i / rate)), true);
          }
          const file = new File([bytes], "tone.wav", { type: "audio/wav" });
          const job = {
            filename: "one-second.mp4", timestamped: true, requireTimedMp4: true,
            width: 320, height: 180,
            pieces: [{ file, start: 0, end: seconds, sourceDuration: seconds, url: async () => "" }],
            draw(ctx) { ctx.fillStyle = "#206080"; ctx.fillRect(0, 0, 320, 180); },
          };
          if (!usesTimedLocalEncoding(job)) return false;
          if (abortAt) {
            const controller = new AbortController();
            const reason = Error("cancel-" + abortAt);
            const countFiles = async () => {
              try {
                const root = await navigator.storage.getDirectory();
                const dir = await root.getDirectoryHandle("axfluxo-video-outputs-v1");
                let count = 0;
                for await (const file of dir.values()) if (file.kind === "file") count++;
                return count;
              } catch (error) {
                if (error.name === "NotFoundError") return 0;
                if (["UnknownError", "NotAllowedError", "SecurityError", "NotSupportedError"].includes(error.name)) return null;
                throw error;
              }
            };
            const before = navigator.storage?.getDirectory ? await countFiles() : null;
            if (abortAt === "video") job.draw = () => controller.abort(reason);
            try {
              await encodeLocal(job, undefined, controller.signal, false, { processing: 0 }, status => {
                if ((abortAt === "audio" && status.startsWith("音声・映像の書き出し開始")) ||
                    (abortAt === "mux" && status === "MP4を確定中…"))
                  controller.abort(reason);
              }, undefined, 64 * 1024 * 1024);
              throw Error("Unexpected completed output");
            } catch (error) {
              if (error !== reason) throw error;
              return { before, after: before === null ? null : await countFiles() };
            }
          }

          if (forceOpus) {
            const native = AudioEncoder.isConfigSupported;
            // Change only the test's AAC capability report, not the encoder
            // implementation. The production fallback must select Opus.
            AudioEncoder.isConfigSupported = async config =>
              config.codec.startsWith("mp4a") ? { supported: false, config } : native.call(AudioEncoder, config);
            try {
              if (!(await canEncodeAudio("opus", { sampleRate: 48000, numberOfChannels: 2, bitrate: 320000 })) ||
                  !(await canEncodeVideo("vp9", { width: 320, height: 180, frameRate: 60, bitrate: 8000000, latencyMode: "quality" }))) return false;
              const result = await encodeLocal(job, undefined, new AbortController().signal,
                false, { processing: 0 }, () => {}, undefined, 64 * 1024 * 1024);
              document.querySelector("a").href = URL.createObjectURL(result.blob);
              return true;
            } finally {
              AudioEncoder.isConfigSupported = native;
            }
          }
          const result = await encodeLocal(job, undefined, new AbortController().signal,
            false, { processing: 0 }, () => {}, undefined, 64 * 1024 * 1024);
          document.querySelector("a").href = URL.createObjectURL(result.blob);
          return true;
        };
      `,
    },
    bundle: true,
    write: false,
    platform: "browser",
  });
  await page.route("https://opus-tail.test/", (route) =>
    route.fulfill({ contentType: "text/html", body: '<a download="one-second.mp4">Save</a>' }),
  );
  await page.goto("https://opus-tail.test/");
  await page.addScriptTag({ content: bundle.text });
  const supported = await page.evaluate(force =>
    (window as unknown as { exportOneSecond: (force: boolean) => Promise<boolean> }).exportOneSecond(force),
    forceOpus,
  );
  test.skip(!supported, forceOpus ? "Native VP9/Opus or required WebCodecs APIs unavailable." : "This browser lacks timed WebCodecs encoding.");
  if (duration === 0.5) {
    for (const stage of ["audio", "video", "mux"]) {
      const counts = await page.evaluate(abortAt => (window as unknown as {
        exportOneSecond(force: boolean, stage: string): Promise<{ before: number | null; after: number | null }>;
      }).exportOneSecond(false, abortAt), stage);
      expect(counts.after, stage).toBe(counts.before);
    }
  }
  const directory = await mkdtemp(join(tmpdir(), "ax-opus-tail-"));
  try {
    const path = join(directory, "one-second.mp4");
    const bytes = await page.evaluate(async () => {
      const url = (document.querySelector("a") as HTMLAnchorElement).href;
      return [...new Uint8Array(await (await fetch(url)).arrayBuffer())];
    });
    await writeFile(path, Buffer.from(bytes));
    const probe = JSON.parse(execFileSync("ffprobe", [
      "-v", "error", "-show_streams", "-count_frames", "-of", "json", path,
    ], { encoding: "utf8" })) as {
      streams: { codec_type: string; codec_name: string; duration: string; nb_read_frames?: string; channels?: number; sample_rate?: string }[];
    };
    const video = probe.streams.find((stream) => stream.codec_type === "video");
    const audio = probe.streams.find((stream) => stream.codec_type === "audio");
    const pair = [video?.codec_name, audio?.codec_name].join("/");
    if (forceOpus) expect(pair).toBe("vp9/opus");
    else expect(["h264/aac", "vp9/opus"]).toContain(pair);
    expect(Number(video?.duration)).toBeCloseTo(duration, 4);
    expect(Number(video?.nb_read_frames)).toBe(Math.ceil(duration * 60));
    expect(Number(audio?.duration)).toBeCloseTo(duration, 4);
    const pcm = execFileSync("ffmpeg", [
      "-v", "error", "-xerror", "-i", path, "-map", "0:a:0",
      "-f", "f32le", "pipe:1",
    ], { maxBuffer: 16 * 1024 * 1024 });
    expect(audio?.channels).toBe(2);
    expect(audio?.sample_rate).toBe("48000");
    const samples = Math.round(duration * 48000);
    expect(pcm.byteLength / 8).toBeGreaterThanOrEqual(samples);
    function magnitude(channel: number, first: number, frequency: number) {
      let cos = 0, sin = 0;
      for (let index = 0; index < 960; index++) {
        const value = pcm.readFloatLE((first + index) * 8 + channel * 4);
        const phase = 2 * Math.PI * frequency * index / 48000;
        cos += value * Math.cos(phase);
        sin += value * Math.sin(phase);
      }
      return Math.hypot(cos, sin) / 960;
    }
    function rms(first: number, end: number) {
      let power = 0;
      for (let index = first; index < end; index++) {
        power += pcm.readFloatLE(index * 8) ** 2;
      }
      return Math.sqrt(power / (end - first));
    }
    expect(rms(0, 960)).toBeGreaterThan(0.05);
    expect(rms(samples - 960, samples)).toBeGreaterThan(0.05);
    expect(rms(samples - 576, samples - 144)).toBeGreaterThan(0.05);
    const packets = JSON.parse(execFileSync("ffprobe", [
      "-v", "error", "-select_streams", "a:0", "-show_packets",
      "-show_entries", "packet=pts,duration,pos,size,side_data_list", "-of", "json", path,
    ], { encoding: "utf8" })).packets;
    const mp4 = Buffer.from(bytes);
    const firstPacket = packets[0], lastPacket = packets.at(-1);
    const opusTocSamples = (packet: {pos: string; size: string}) =>
      opusPacketSamples(mp4.subarray(Number(packet.pos), Number(packet.pos) + Number(packet.size)));
    const toc = pair.endsWith("/opus") ? {
      first: opusTocSamples(firstPacket),
      last: opusTocSamples(lastPacket),
      total: packets.reduce((sum: number, packet: {pos: string; size: string}) => sum + opusTocSamples(packet), 0),
    } : undefined;
    const dOps = mp4.indexOf("dOps");
    const editLists = [];
    for (let offset = mp4.indexOf("elst"); offset >= 4; offset = mp4.indexOf("elst", offset + 4)) {
      const length = mp4.readUInt32BE(offset - 4);
      if (length >= 28 && offset - 4 + length <= mp4.length)
        editLists.push(mp4.subarray(offset + 4, offset - 4 + length).toString("hex"));
    }
    const playback = await page.evaluate(async () => {
      const media = document.createElement("video");
      media.muted = true;
      media.playsInline = true;
      document.body.append(media);
      const wait = (event: string) => new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => { cleanup(); reject(Error(event)); }, 5000);
        const cleanup = () => {
          clearTimeout(timer);
          media.removeEventListener(event, complete);
          media.removeEventListener("error", fail);
        };
        const complete = () => { cleanup(); resolve(); };
        const fail = () => { cleanup(); reject(Error(event)); };
        media.addEventListener(event, complete);
        media.addEventListener("error", fail);
      });
      try {
        const ready = wait("loadedmetadata");
        media.src = (document.querySelector("a") as HTMLAnchorElement).href;
        await ready;
        const duration = media.duration;
        const seek = wait("seeked");
        media.currentTime = Math.max(0, duration - .15);
        await seek;
        await media.play();
        if (!media.ended) await wait("ended");
        return { duration, endedAt: media.currentTime };
      } catch (error) {
        return { unavailable: error instanceof Error ? error.message : "playback" };
      } finally {
        media.pause();
        media.removeAttribute("src");
        media.load();
        media.remove();
      }
    });
    if ("duration" in playback) {
      expect(playback.duration).toBeCloseTo(duration, 4);
      expect(playback.endedAt).toBeCloseTo(duration, 4);
    }
    const evidence = { pair, streams: probe.streams, decodedSamples: pcm.byteLength / 8,
      firstPacket, lastPacket, packetCount: packets.length, toc,
      opusDOpsPreSkip: dOps >= 0 ? mp4.readUInt16BE(dOps + 6) : undefined, editLists, playback,
      onset: [magnitude(0, 0, 880), magnitude(1, 0, 1100)],
      late: [magnitude(0, samples - 1152, 660), magnitude(1, samples - 1152, 440)] };
    // Print the same values that are attached, so a list-reporter log keeps them.
    console.log(`OPUS_TAIL_EVIDENCE ${JSON.stringify(evidence)}`);
    await testInfo.attach("codec-and-tail-evidence", {
      body: JSON.stringify(evidence, null, 2),
      contentType: "application/json",
    });
    for (const value of [...evidence.onset, ...evidence.late])
      expect(value).toBeGreaterThan(0.1);
    expect(evidence.onset[0]).toBeGreaterThan(3 * magnitude(0, 0, 1100));
    expect(evidence.onset[1]).toBeGreaterThan(3 * magnitude(1, 0, 880));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
}
