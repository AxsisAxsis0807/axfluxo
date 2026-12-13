import type { EncodedPacket } from "mediabunny";
import { opusPacketSamples, opusPreSkip } from "./local-timed-opus";

/** Validate actual encoded packets before exposing or persisting a completed file.
 * A MIME support claim or nonempty Blob alone does not prove a playable video. */
export async function validateLocalOutput(
  blob: Blob,
  signal: AbortSignal,
  timing?: { duration: number; legacyRecorder?: boolean; videoFrameRate?: number },
) {
  signal.throwIfAborted();
  const { Input, BlobSource, ALL_FORMATS, EncodedPacketSink } =
    await import("mediabunny");
  const input = new Input({
    source: new BlobSource(blob, {
      maxCacheSize: 2 * 1024 * 1024,
      useStreamReader: false,
    }),
    formats: ALL_FORMATS,
  });
  try {
    const format = await input.getFormat();
    const declared = blob.type.split(";")[0];
    if (declared && format.mimeType !== declared)
      throw Error(
        "生成された動画形式が要求した形式と一致しません。別の対応形式で再試行してください。",
      );
    const video = await input.getPrimaryVideoTrack();
    const audio = await input.getPrimaryAudioTrack();
    if (
      !video ||
      !audio ||
      !(await new EncodedPacketSink(video).getFirstPacket()) ||
      !(await new EncodedPacketSink(audio).getFirstPacket())
    )
      throw Error(
        "完成動画の映像または音声を生成できませんでした。端末を前面に保ち、負荷を減らして再試行してください。",
      );
    if (timing) {
      const durations = await Promise.all([
        video.computeDuration(),
        audio.computeDuration(),
      ]);
      // Regular MP4 timestamps use different track timescales. Allow only
      // one millisecond of rounding on the explicit-timestamp path.
      const tolerance = timing.legacyRecorder ? 0.05 : 0.001;
      if (
        durations.some(
          (duration) =>
            !Number.isFinite(duration) ||
            Math.abs(duration - timing.duration) > tolerance,
        )
      )
        throw Error(
          `完成動画の音声・映像時間が指定区間に一致しません（映像 ${durations[0].toFixed(6)}秒、音声 ${durations[1].toFixed(6)}秒、指定 ${timing.duration.toFixed(6)}秒）。`,
        );

      const videoPackets = new EncodedPacketSink(video).packets(undefined, undefined, {
        metadataOnly: true,
      });
      if (timing.videoFrameRate !== undefined)
        await validateFrameGrid(videoPackets, timing.duration, timing.videoFrameRate, signal);
      else if (timing.legacyRecorder)
        await validateRecorderFrames(videoPackets, signal);

      let expectedEnd: number | undefined;
      const checkOpusSamples = timing.legacyRecorder && await audio.getCodec() === "opus";
      let encodedOpusSamples = 0;
      const packets = new EncodedPacketSink(audio);
      for await (const packet of packets.packets(undefined, undefined, {
        metadataOnly: !checkOpusSamples,
      })) {
        signal.throwIfAborted();
        // Native AAC/Opus may include leading priming before presentation time zero.
        const offset = packet.timestamp - (expectedEnd ?? 0);
        const maxLeading =
          !timing.legacyRecorder && expectedEnd === undefined
            ? 0.15
            : tolerance;
        if (
          !Number.isFinite(offset) ||
          !Number.isFinite(packet.duration) ||
          packet.duration <= 0 ||
          offset < -maxLeading ||
          offset > tolerance
        )
          throw Error(
            `音声時刻の不連続を検出しました。書き出しは保存されませんでした（時刻 ${packet.timestamp.toFixed(6)}秒、予想 ${(expectedEnd ?? 0).toFixed(6)}秒、パケット長 ${packet.duration.toFixed(6)}秒）。`,
          );
        expectedEnd = packet.timestamp + packet.duration;
        if (checkOpusSamples) encodedOpusSamples += opusPacketSamples(packet.data);
      }
      // Recorder timestamps can claim more audio than the packets can decode.
      if (checkOpusSamples) {
        // A decoder discards pre-skip even when the muxed timeline starts at 0.
        const preSkip = opusPreSkip((await audio.getDecoderConfig())?.description);
        if ((encodedOpusSamples - preSkip) / 48000 < timing.duration - tolerance)
          throw Error("完成動画のOpus音声サンプルが指定区間より不足しています。");
      }
      if (
        expectedEnd === undefined ||
        Math.abs(expectedEnd - timing.duration) > tolerance
      )
        throw Error("完成動画の音声時間が指定区間に一致しません。");
    }
    signal.throwIfAborted();
  } finally {
    input.dispose();
  }
}


const invalidVideoTiming = () =>
  Error("完成動画のフレーム時刻に欠落または重複があります。");

async function validateFrameGrid(
  packets: AsyncIterable<EncodedPacket>,
  duration: number,
  fps: number,
  signal: AbortSignal,
) {
  // The PCM-derived duration can end partway through its last frame.
  const frameCount = Math.ceil(duration * fps - 1e-8);
  const seen = new Uint8Array(Math.ceil(frameCount / 8));
  let count = 0;
  for await (const packet of packets) {
    signal.throwIfAborted();
    const index = Math.round(packet.timestamp * fps);
    if (!Number.isSafeInteger(index) || index < 0 || index >= frameCount ||
        Math.abs(packet.timestamp - index / fps) > 0.001)
      throw invalidVideoTiming();
    const byte = index >>> 3;
    const mask = 1 << (index & 7);
    if (seen[byte] & mask) throw invalidVideoTiming();
    seen[byte] |= mask;
    count++;
  }
  if (count !== frameCount) throw invalidVideoTiming();
}

async function validateRecorderFrames(
  packets: AsyncIterable<EncodedPacket>,
  signal: AbortSignal,
) {
  // MediaRecorder has variable cadence. Allow reordered video packets and
  // ordinary frame-rate jitter, and reject duplicate times and visible stalls.
  const pending: number[] = [];
  let previous = -Infinity;
  const present = (timestamp: number) => {
    if (timestamp <= previous ||
        (Number.isFinite(previous) && timestamp - previous > 1.25))
      throw invalidVideoTiming();
    previous = timestamp;
  };
  for await (const packet of packets) {
    signal.throwIfAborted();
    if (!Number.isFinite(packet.timestamp)) throw invalidVideoTiming();
    const index = pending.findIndex(value => value > packet.timestamp);
    pending.splice(index === -1 ? pending.length : index, 0, packet.timestamp);
    if (pending.length > 16) present(pending.shift()!);
  }
  for (const timestamp of pending) present(timestamp);
}
