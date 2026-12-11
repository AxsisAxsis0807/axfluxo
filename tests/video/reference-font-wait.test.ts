import { afterEach, beforeEach, expect, it, vi } from "vitest";

class TestFontFace {
  constructor(public family: string, public bytes: ArrayBuffer) {}
  async load() { return this; }
}
beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.stubGlobal("FontFace", TestFontFace);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("times out a stalled shared fetch, aborts its requests and rejects stale registration after retry", async () => {
  const pending: { signal?: AbortSignal | null; complete: (response: Response) => void }[] = [];
  const fetchFont = vi.fn((_url: string, options?: RequestInit) =>
    new Promise<Response>(complete => { pending.push({ signal: options?.signal, complete }); }));
  const add = vi.fn();
  vi.stubGlobal("fetch", fetchFont);
  vi.stubGlobal("document", { fonts: { add, load: vi.fn(async () => []) } });
  const { loadReferenceFonts } = await import("../../src/services/video/all-versions-canvas");
  const first = loadReferenceFonts(["A"]);
  const timeout = expect(first).rejects.toThrow("タイムアウト");
  for (let i=0; i<100; i++) {
    const control = new AbortController();
    const cancelled = expect(loadReferenceFonts(["A"], control.signal)).rejects.toMatchObject({name:"AbortError"});
    control.abort();
    await cancelled;
    expect(vi.getTimerCount()).toBe(1);
  }
  expect(fetchFont).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(15_000);
  await timeout;
  expect(pending.slice(0,2).every(request => request.signal?.aborted)).toBe(true);
  const retry = loadReferenceFonts(["A"]);
  expect(fetchFont).toHaveBeenCalledTimes(4);
  for (const request of pending.slice(2)) request.complete(new Response(new Uint8Array([1])));
  await retry;
  for (const request of pending.slice(0,2)) request.complete(new Response(new Uint8Array([1])));
  await vi.advanceTimersByTimeAsync(0);
  expect(add.mock.calls.map(([font]) => font.family)).toEqual(["AxFluxoAleo","AxFluxoClock"]);
  await loadReferenceFonts(["A"]);
  expect(fetchFont).toHaveBeenCalledTimes(4);
  expect(vi.getTimerCount()).toBe(0);
});

it("deduplicates Japanese native loads, detaches cancelled waiters and bounds unsettled character sets", async () => {
  const native: (() => void)[] = [];
  const load = vi.fn((font: string, text: string) => new Promise<void>(resolve => {
    expect(font).toBe('400 16px "Ax Noto"');
    expect(text).not.toBe("");
    native.push(resolve);
  }));
  vi.stubGlobal("fetch", vi.fn(async () => new Response(new Uint8Array([1]))));
  vi.stubGlobal("document", { fonts: { add: vi.fn(), load } });
  const { loadReferenceFonts } = await import("../../src/services/video/all-versions-canvas");
  await loadReferenceFonts(["A"]);
  const control = new AbortController();
  const cancelled = expect(loadReferenceFonts(["東京"], control.signal)).rejects.toMatchObject({name:"AbortError"});
  const others = ["京東", "大阪", "岡山", "京都"].map(text => loadReferenceFonts([text]));
  const failures = others.map(promise => expect(promise).rejects.toThrow("タイムアウト"));
  await vi.advanceTimersByTimeAsync(0);
  expect(load).toHaveBeenCalledTimes(4);
  control.abort();
  await cancelled;
  await expect(loadReferenceFonts(["北海道"])).rejects.toThrow("日本語フォント");
  await vi.advanceTimersByTimeAsync(15_000);
  await Promise.all(failures);
  await expect(loadReferenceFonts(["東京"])).rejects.toThrow("タイムアウト");
  expect(load).toHaveBeenCalledTimes(4);
  native.forEach(resolve => resolve());
  await vi.advanceTimersByTimeAsync(0);
  const retry = loadReferenceFonts(["東京"]);
  await vi.advanceTimersByTimeAsync(0);
  expect(load).toHaveBeenCalledTimes(5);
  native[4]();
  await retry;
  expect(vi.getTimerCount()).toBe(0);
});
