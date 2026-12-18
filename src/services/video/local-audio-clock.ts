/** Check the PCM clock before handing samples to the native encoder. */
export function advancePcmClock(
  previousEnd: number,
  limit: number,
  timestamp: number,
  frames: number,
  sampleRate: number,
) {
  const start = Math.round(timestamp * sampleRate);
  const end = start + frames;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(frames) ||
      frames <= 0 || start !== previousEnd || !Number.isSafeInteger(end) ||
      end > limit) {
    throw Error(`音声時刻の不連続または範囲超過（開始 ${start}、予想 ${previousEnd}、終了 ${end}、上限 ${limit} samples）。`);
  }
  return end;
}

/** Constant-size diagnostics: retain no encoded bytes or per-packet arrays. */
export function createAudioPacketTrace() {
  let count = 0;
  let first: number | null = null;
  let lastEnd: number | null = null;
  let maxEnd: number | null = null;
  return {
    record(timestamp: number, duration: number) {
      const end = timestamp + duration;
      if (count === 0) first = timestamp;
      count++;
      lastEnd = end;
      maxEnd = maxEnd === null ? end : Math.max(maxEnd, end);
    },
    snapshot() { return { count, first, lastEnd, maxEnd }; },
  };
}
