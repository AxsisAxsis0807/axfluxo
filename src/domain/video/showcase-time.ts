/** Editor-only strings. Persist only validated numeric ranges in export recipes. */
export type ShowcaseTimeDraft = { start: string; end: string };
export const emptyShowcaseTime: Readonly<ShowcaseTimeDraft> = { start: "0:00", end: "" };

export function parseShowcaseTime(value: string): number | undefined {
  const text = value.trim();
  const clock = /^(\d+):([0-5]?\d)(?:[.:](\d{1,3}))?$/.exec(text);
  const seconds = /^\d+(?:\.\d{1,3})?$/.exec(text);
  if (!clock && !seconds) return undefined;
  const result = clock
    ? Number(clock[1]) * 60 + Number(clock[2]) + Number((clock[3] ?? "").padEnd(3, "0")) / 1000
    : Number(text);
  return Number.isFinite(result) && Number.isSafeInteger(Math.round(result * 1000))
    ? result : undefined;
}

export function formatShowcaseTime(seconds: number): string {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const minutes = Math.floor(ms / 60_000);
  const rest = Math.floor(ms / 1000) % 60;
  const fraction = ms % 1000;
  return `${minutes}:${String(rest).padStart(2, "0")}${fraction ? "." + String(fraction).padStart(3, "0") : ""}`;
}

export function resolveShowcaseTime(draft: Readonly<ShowcaseTimeDraft>, duration: number):
  | { status: "blank" | "invalid" }
  | { status: "ready"; start: number; end: number } {
  if (!draft.end.trim()) return { status: "blank" };
  const start = parseShowcaseTime(draft.start);
  const end = parseShowcaseTime(draft.end);
  if (start === undefined || end === undefined || !Number.isFinite(duration) ||
      duration <= 0 || end > duration || end - start < Math.min(1 / 60, duration))
    return { status: "invalid" };
  return { status: "ready", start, end };
}
