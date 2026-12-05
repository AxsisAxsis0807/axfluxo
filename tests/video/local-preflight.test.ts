import { afterEach, expect, it, vi } from "vitest";
import {
  ALL_VERSIONS_FILE_GAP_SECONDS,
  localIntervals,
  localProjectIssue,
  type LocalProjectData,
} from "../../src/services/video/local-project";
import { recorderType } from "../../src/services/video/local-encode";
const p = (): LocalProjectData => ({
  id: "p",
  mode: "all-versions",
  names: "A\nB",
  ranges: [],
  username: "@test",
  scaleFactor: 1,
  cropTop: 0,
  cropBottom: 0,
  cover: "blob:cover",
  coverId: "cover",
  sources: [
    {
      id: "s",
      file: new File(["input"], "a.wav"),
      url: "blob:input",
      start: 0,
      end: 10,
      duration: 10,
      width: 0,
      height: 0,
      markers: "",
    },
  ],
});
afterEach(() => vi.unstubAllGlobals());
it("explains that multiple Version names require boundaries without throwing during rendering", () => {
  const project = p();
  expect(localProjectIssue(project)).toContain("Version境界");
  project.sources[0].markers = "5";
  expect(localProjectIssue(project)).toBe("");
  project.cover = "";
  expect(localProjectIssue(project)).toBe("");
  project.layout = "provisional-v1";
  expect(localProjectIssue(project)).toContain("カバー画像");
  project.sources[0].markers = "5,5";
  expect(() => localProjectIssue(project)).not.toThrow();
  expect(localProjectIssue(project)).toContain("昇順");
});
it("rejects incomplete numeric values and invalid range settings", () => {
  const project = p();
  project.sources[0].end = NaN;
  expect(localProjectIssue(project)).toContain("開始・終了");
  project.mode = "fnf-showcase";
  project.sources[0].height = 100;
  project.scaleFactor = NaN;
  expect(localProjectIssue(project)).toContain("映像スケール");
});
it("detects MIME support through the actual API and never calls WebM MP4", () => {
  vi.stubGlobal("MediaRecorder", undefined);
  expect(recorderType()).toBeNull();
  vi.stubGlobal("MediaRecorder", {
    isTypeSupported: (type: string) => type.startsWith("video/webm"),
  });
  expect(recorderType()).toBe("video/webm;codecs=vp8,opus");
  vi.stubGlobal("MediaRecorder", { isTypeSupported: () => false });
  expect(recorderType()).toBeNull();
});

it("joins trimmed source files and internal version boundaries without gaps", () => {
  const first = { start: 1, end: 5, duration: 6, markers: "3" };
  const second = { start: 2, end: 5, duration: 7, markers: "" };
  const third = { start: 0, end: 2, duration: 2, markers: "" };
  const fourth = { start: 1, end: 3, duration: 3, markers: "" };
  const gap = ALL_VERSIONS_FILE_GAP_SECONDS;
  expect(gap).toBe(0);
  expect(localIntervals([first], gap)).toEqual([
    { start: 0, end: 2 }, { start: 2, end: 4 },
  ]);
  expect(localIntervals([first, second, third, fourth], gap)).toEqual([
    { start: 0, end: 2 }, { start: 2, end: 4 },
    { start: 4, end: 7 }, { start: 7, end: 9 },
    { start: 9, end: 11 },
  ]);
  expect(localIntervals([second, first], gap)).toEqual([
    { start: 0, end: 3 }, { start: 3, end: 5 },
    { start: 5, end: 7 },
  ]);
  expect(localIntervals([first, second]).at(-1)?.end).toBe(7);
});

it("validates the short against its selected source without changing the landscape cut", () => {
  const project = p();
  project.sources[0].markers = "5";
  project.short = { sourceId: "s", start: 2, end: 8, title: "KALYPSO" };
  expect(localProjectIssue(project)).toBe("");
  expect(localIntervals(project.sources)).toEqual([{ start: 0, end: 5 }, { start: 5, end: 10 }]);
  project.short.end = 11;
  expect(localProjectIssue(project)).toContain("ショート動画の開始・終了");
  project.short.end = 8;
  project.short.sourceId = "removed";
  expect(localProjectIssue(project)).toContain("ショート動画の開始・終了");
});

it("validates independent portrait reservations and selected horizontal sources", () => {
  const project = p();
  project.sources[0].markers = "5";
  project.musicShowcase = { version: 1, title: "Mix", individual: true,
    portraits: [{sourceId:"s", title:"Mix",start:0,end:3}], individualSourceIds:["s"] };
  expect(localProjectIssue(project)).toBe("");
  project.musicShowcase.portraits!.push({...project.musicShowcase.portraits![0]});
  expect(localProjectIssue(project)).toContain("重複");
  project.musicShowcase.portraits!.pop();
  project.musicShowcase.portraits![0].end = 11;
  expect(localProjectIssue(project)).toContain("縦型動画の開始");
  project.musicShowcase.portraits![0].end = 3;
  project.musicShowcase.individualSourceIds = ["missing"];
  expect(localProjectIssue(project)).toContain("個別横動画");
});
