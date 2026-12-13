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
