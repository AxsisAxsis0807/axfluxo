import { expect, it, vi } from "vitest";
import { ExportQueue, type ExportRunner } from "../../src/services/video/export-queue";
import type { RecoverableLocalJob } from "../../src/services/video/cloud-local-job";

const job = (filename: string): RecoverableLocalJob => ({
  filename, width: 320, height: 180, pieces: [], draw() {},
});
const output = (filename: string) => ({ filename, blob: new Blob(["ok"]) });
const deferred = () => {
  let resolve!: (value: ReturnType<typeof output>) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<ReturnType<typeof output>>((ok, fail) => {
    resolve = ok; reject = fail;
  });
  return { promise, resolve, reject };
};
const entry = (queue: ExportQueue, id: string) =>
  queue.getSnapshot().entries.find(row => row.id === id);
const state = (queue: ExportQueue, id: string, expected: string) =>
  vi.waitFor(() => expect(entry(queue, id)?.state).toBe(expected));

it("restarts an interrupted job before the next job when resume precedes cleanup", async () => {
  const gate = deferred(), calls: string[] = [];
  const queue = new ExportQueue(async j => {
    calls.push(j.filename);
    return calls.length === 1 ? gate.promise : output(j.filename);
  });
  const [a, b] = queue.enqueue([job("A"), job("B")], false);
  queue.pause(true);
  queue.resume();
  expect(calls).toEqual(["A"]);
  gate.reject(Error("interrupted"));
  await state(queue, b, "completed");
  expect(entry(queue, a)?.state).toBe("completed");
  expect(calls).toEqual(["A", "A", "B"]);
});

it("honors a newer pause instead of a pending resume", async () => {
  const gate = deferred(), calls: string[] = [];
  const queue = new ExportQueue(async j => {
    calls.push(j.filename);
    return calls.length === 1 ? gate.promise : output(j.filename);
  });
  const [a, b] = queue.enqueue([job("A"), job("B")], false);
  queue.pause(true);
  queue.resume();
  queue.pause();
  gate.reject(Error("interrupted"));
  await state(queue, a, "failed");
  expect(calls).toEqual(["A"]);
  queue.resume();
  await state(queue, b, "completed");
  expect(calls).toEqual(["A", "A", "B"]);
});

it("does not resurrect an explicitly cancelled job during cleanup", async () => {
  const gate = deferred(), calls: string[] = [];
  const queue = new ExportQueue(async j => {
    calls.push(j.filename);
    return calls.length === 1 ? gate.promise : output(j.filename);
  });
  const [a, b] = queue.enqueue([job("A"), job("B")], false);
  queue.pause(true);
  queue.resume();
  queue.cancel(a);
  expect(calls).toEqual(["A"]);
  gate.resolve(output("A"));
  await state(queue, b, "completed");
  expect(calls).toEqual(["A", "B"]);
  expect(entry(queue, a)?.state).toBe("cancelled");
  expect(entry(queue, a)?.result).toBeUndefined();
});

it("ignores progress from a completed runner", async () => {
  let late!: Parameters<ExportRunner>[3];
  const queue = new ExportQueue(async (j, _signal, _rest, update) => {
    late = update;
    return output(j.filename);
  });
  const [a] = queue.enqueue([job("A")], false);
  await state(queue, a, "completed");
  const before = queue.getSnapshot();
  late(0.5, "stale");
  expect(queue.getSnapshot()).toBe(before);
  expect(entry(queue, a)?.progress).toBe(1);
});

it("ignores progress from a failed attempt even after retry starts", async () => {
  const gate = deferred();
  let late!: Parameters<ExportRunner>[3];
  let calls = 0;
  const queue = new ExportQueue(async (j, _signal, _rest, update) => {
    if (++calls === 1) {
      late = update;
      throw Error("injected");
    }
    return gate.promise;
  });
  const [a] = queue.enqueue([job("A")], false);
  await state(queue, a, "failed");
  late(0.5, "stale");
  expect(entry(queue, a)?.state).toBe("failed");
  queue.retry(a);
  late(0.8, "stale");
  expect(entry(queue, a)?.state).toBe("preparing");
  gate.resolve(output("A"));
  await state(queue, a, "completed");
});
