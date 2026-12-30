/** Opus packet duration from the TOC byte (RFC 6716, sections 3.1 and 3.2).
 * WebKit can report the duration of its first encoded chunk as the whole input
 * and repeat later timestamps, so the encoded bitstream is the reliable clock. */
export function opusPacketSamples(data: Uint8Array): number {
  if (!data.length) throw Error("Opusパケットが空です。");
  const config = data[0] >> 3;
  const code = data[0] & 3;
  if (code === 3 && data.length < 2)
    throw Error("Opusパケットのフレーム数を確認できません。");
  const frames = code === 0 ? 1 : code === 3 ? data[1] & 63 : 2;
  const perFrame = config < 12
    ? [480, 960, 1920, 2880][config % 4]
    : config < 16
      ? [480, 960][config % 2]
      : [120, 240, 480, 960][config % 4];
  const samples = perFrame * frames;
  if (!frames || samples > 5760)
    throw Error("Opusパケットの長さが不正です。");
  return samples;
}

/** OpusHead pre-skip in 48 kHz samples, including when sourced from MP4 dOps. */
export function opusPreSkip(description: AudioDecoderConfig["description"]): number {
  if (!description) throw Error("Opus音声の初期化情報を確認できません。");
  const header = ArrayBuffer.isView(description)
    ? new DataView(description.buffer, description.byteOffset, description.byteLength)
    : new DataView(description);
  if (header.byteLength < 19 ||
      header.getUint32(0) !== 0x4f707573 || header.getUint32(4) !== 0x48656164)
    throw Error("Opus音声の初期化情報を確認できません。");
  return header.getUint16(10, true);
}
