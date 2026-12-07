"use client";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  initialShortRange,
  validShortRange,
  type ShortRange,
} from "../../services/video/all-versions-short";
import {
  emptyShowcaseTime, formatShowcaseTime, resolveShowcaseTime, type ShowcaseTimeDraft,
} from "../../domain/video/showcase-time";
import LocalCompositionPreview from "./LocalCompositionPreview";
import LocalMediaPreview from "./LocalMediaPreview";
import LocalTimeline from "./LocalTimeline";
import AllVersionsAudioCards from "./AllVersionsAudioCards";
import {
  exportNames,
  reorderAudio,
  updateAudio,
  withAudioOrder,
  type AudioEdit,
} from "./all-versions-edit";
import { LocalExport } from "../video-common/LocalExport";
import { type LocalEncodeJob } from "../../services/video/local-encode";
import { isUnlocked } from "../../services/developer/local-lock";

import {
  buildLocalJobs,
  localProjectIssue,
  type Source,
  type Range,
  type LocalProjectData,
} from "../../services/video/local-project";
import {
  discoverExportRecovery,
  getRecoveryError,
  subscribeRecovery,
} from "../../services/video/local-export-runtime";
export { localIntervals } from "../../services/video/local-project";
// Explicit extensions avoid iOS WebKit treating audio/* like video/* in the Files picker.
const ALL_VERSIONS_MEDIA_ACCEPT =
  ".mp3,.wav,.m4a,.aac,.flac,.ogg,.oga,.aif,.aiff,.opus,.mp4,.mov,.m4v,.webm,.mkv";
const detachedMedia = () => null;

function metadata(file: File, url: string): Promise<Source> {
  return new Promise((resolve, reject) => {
    const media = document.createElement("video");
    media.preload = "metadata";
    media.playsInline = true;
    const cleanup = () => {
      clearTimeout(timer);
      media.removeAttribute("src");
      media.load();
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(Error("素材の読み込みがタイムアウトしました。"));
    }, 30_000);
    media.onloadedmetadata = () => {
      const { duration, videoWidth: width, videoHeight: height } = media;
      media.onloadedmetadata = null;
      media.onerror = null;
      cleanup();
      if (!Number.isFinite(duration) || duration <= 0) {
        reject(Error("この素材の長さを読み取れません。"));
        return;
      }
      resolve({
        id: crypto.randomUUID(),
        file,
        url,
        duration,
        width,
        height,
        start: 0,
        end: duration,
        markers: "",
      });
    };
    media.onerror = () => {
      media.onerror = null;
      cleanup();
      reject(Error("この素材の形式は端末で再生できません。"));
    };
    media.src = url;
  });
}
export default function LocalVideoTool({
  mode,
}: {
  mode: "all-versions" | "fnf-showcase";
  ownerId: string;
}) {
  const fnf = mode === "fnf-showcase";
  const [layout, setLayout] = useState<NonNullable<LocalProjectData["layout"]>>("reference-pasa-v1");
  const [rest, setRest] = useState(true);
  const recoveryError = useSyncExternalStore(subscribeRecovery, getRecoveryError, () => "");
  const [recoveryAttempt, setRecoveryAttempt] = useState(0);
  // A single native decoder at a time is critical for mobile Safari.
  const [activePreviewId, setActivePreviewId] = useState<string | null>(null);
  const activeMedia = useCallback(
    () => document.getElementById(`local-media-${activePreviewId}`) as HTMLMediaElement | null,
    [activePreviewId],
  );
  const [analysisEnabledIds, setAnalysisEnabledIds] = useState<string[]>([]);
  const [projectId] = useState(() => crypto.randomUUID());
  const [coverFile, setCoverFile] = useState<File>();
  const [coverId, setCoverId] = useState("");
  const [previewIndex, setPreviewIndex] = useState(0);
  const [previewJobs, setPreviewJobs] = useState<LocalEncodeJob[]>([]);
  const [audio, setAudio] = useState<AudioEdit>({ sources: [], names: "" });
  const { sources, names } = audio;
  const [cover, setCover] = useState("");
  const [songTitle, setSongTitle] = useState("");
  const [individual, setIndividual] = useState(true);
  const [excludedHorizontal, setExcludedHorizontal] = useState<string[]>([]);
  const [trimScope, setTrimScope] = useState<"all-versions" | "short">("all-versions");
  const [shortTimes, setShortTimes] = useState<Record<string, ShowcaseTimeDraft>>({});
  const shortSelections = sources.map(source => ({
    source, range: resolveShowcaseTime(shortTimes[source.id] ?? emptyShowcaseTime, source.duration),
  }));
  const portraits = shortSelections.flatMap(({ source, range }) =>
    range.status === "ready" ? [{ sourceId: source.id, title: songTitle, start: range.start, end: range.end }] : []);
  const individualSourceIds = individual ? sources.filter(s => !excludedHorizontal.includes(s.id)).map(s => s.id) : [];
  const hasShowcase = !fnf && !!songTitle.trim() && !!cover;
  const invalidPortraits = shortSelections.filter(({ range }) => range.status === "invalid").length;
  const [openTrimId, setOpenTrimId] = useState<string | null>(null);
  const [previewKey, setPreviewKey] = useState("");
  function setNames(value: string) {
    setAudio((old) => ({ ...old, names: value }));
  }
  const [ranges, setRanges] = useState<Range[]>([]),
    [username, setUsername] = useState("@username");
  const [scaleFactor, setScaleFactor] = useState(1);
  const [cropTop, setCropTop] = useState(0),
    [cropBottom, setCropBottom] = useState(0),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(false);
  const key = JSON.stringify([mode, songTitle, names, layout, cover, portraits, individual, individualSourceIds, shortTimes, sources.map(
    ({ id, start, end, markers }) => [id, start, end, markers],
  ), ...(fnf ? [ranges, username, scaleFactor, cropTop, cropBottom] : [])]);
  const currentPreviewKey = useRef(key);
  const previewGeneration = useRef(0);
  const pendingPreview = useRef<AbortController | null>(null);
  const pendingSelection = useRef<{ control: AbortController; recipeIndex: number } | null>(null);
  // This is a mutable request counter, not a DOM ref. Cleanup must invalidate
  // the latest generation, rather than a value captured when mounting.
  const invalidatePreview = useCallback(() => {
    previewGeneration.current++;
    const previous = pendingPreview.current;
    pendingPreview.current = null;
    pendingSelection.current = null;
    previous?.abort();
  }, []);
  // A committed edit invalidates pending requests even if the user later
  // returns to the original settings. Existing FNF display behavior is retained.
  useLayoutEffect(() => {
    if (currentPreviewKey.current !== key) {
      currentPreviewKey.current = key;
      invalidatePreview();
    }
  }, [key, invalidatePreview]);
  const urls = useRef<string[]>([]),
    active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      invalidatePreview();
      urls.current.forEach(URL.revokeObjectURL);
    };
  }, [invalidatePreview]);
  useEffect(() => {
    const releaseOnPageHide = () => {
      invalidatePreview();
      setActivePreviewId(null);
      setPreviewJobs([]);
    };
    const releaseOnBackground = () => {
      if (document.hidden) releaseOnPageHide();
    };
    document.addEventListener("visibilitychange", releaseOnBackground);
    window.addEventListener("pagehide", releaseOnPageHide);
    return () => {
      document.removeEventListener("visibilitychange", releaseOnBackground);
      window.removeEventListener("pagehide", releaseOnPageHide);
    };
  }, [invalidatePreview]);
  const previousSources = useRef<Source[]>([]);
  useEffect(() => {
    for (const source of previousSources.current) {
      if (!sources.some((current) => current.id === source.id)) {
        URL.revokeObjectURL(source.url);
        urls.current = urls.current.filter((url) => url !== source.url);
      }
    }
    previousSources.current = sources;
  }, [sources]);
  function objectUrl(file: File) {
    const url = URL.createObjectURL(file);
    urls.current.push(url);
    return url;
  }
  function chooseFiles(input: HTMLInputElement) {
    const files = Array.from(input.files ?? []);
    void select(files);
  }
  async function select(files: File[]) {
    if (!files.length) return;
    invalidatePreview();
    setLoading(true);
    setError("");
    try {
      const selected: Source[] = [];
      for (const file of fnf ? files.slice(0, 1) : files) {
        if (!active.current) return;
        selected.push(await metadata(file, objectUrl(file)));
      }
      if (!active.current) return;
      if (fnf && (!selected[0].width || !selected[0].height))
        throw Error("FNFには動画を選択してください。");
      const lightweight = selected
        .filter((source) => source.duration <= 60 && source.file.size <= 64 * 1024 * 1024)
        .map((source) => source.id);
      // Only the first short/small source auto-opens, never multiple decoders.
      // Long videos remain opt-in; All Versions uses audio-only playback.
      invalidatePreview();
      setActivePreviewId(lightweight[0] ?? null);
      setPreviewJobs([]);
      setAnalysisEnabledIds((old) => [
        ...(fnf ? [] : old),
        ...lightweight,
      ]);
      setAudio((old) => fnf
        ? { ...old, sources: selected }
        : withAudioOrder(old, [...old.sources, ...selected]));
      setRanges(
        fnf
          ? [
              {
                id: crypto.randomUUID(),
                start: 0,
                end: Math.min(30, selected[0].duration),
                name: "",
              },
            ]
          : [],
      );
    } catch (e) {
      if (active.current)
        setError(e instanceof Error ? e.message : "素材を読み込めません。");
    } finally {
      if (active.current) setLoading(false);
    }
  }
  function template(save: boolean) {
    try {
      const key = `axfluxo.local-video-template.${mode}`;
      if (save)
        localStorage.setItem(
          key,
          JSON.stringify({
            names,
            ...(fnf ? {} : { layout, songTitle }),
            username,
            cropTop,
            cropBottom,
            scaleFactor,
            ranges,
          }),
        );
      else {
        const value = JSON.parse(localStorage.getItem(key) ?? "null");
        if (
          !value ||
          typeof value.names !== "string" ||
          typeof value.username !== "string" ||
          ![value.cropTop, value.cropBottom, value.scaleFactor].every(
            Number.isFinite,
          ) ||
          !Array.isArray(value.ranges) ||
          value.ranges.some(
            (r: Range) =>
              typeof r.name !== "string" ||
              ![r.start, r.end].every(Number.isFinite),
          )
        )
          throw Error();
        setNames(value.names);
        if (!fnf) setSongTitle(typeof value.songTitle === "string" ? value.songTitle : "");
        if (!fnf && (value.layout === "provisional-v1" || value.layout === "reference-pasa-v1"))
          setLayout(value.layout);
        setUsername(value.username);
        setCropTop(value.cropTop);
        setCropBottom(value.cropBottom);
        setScaleFactor(value.scaleFactor);
        setRanges(
          value.ranges.map((r: Range) => ({ ...r, id: crypto.randomUUID() })),
        );
      }
      setError(
        save
          ? "テンプレートをこの端末に保存しました。素材は含まれません。"
          : "テンプレートを読み込みました。素材と区間を確認してください。",
      );
    } catch {
      setError(
        "テンプレートを保存・読み込みできません。保存領域と保存済み設定を確認してください。",
      );
    }
  }
  async function prepare(signal?: AbortSignal): Promise<LocalEncodeJob[]> {
    if (!isUnlocked(sessionStorage))
      throw Error("簡易ロックを解除してください。");
    const snapshot = projectData();
    return buildLocalJobs({
      ...snapshot,
      sources: snapshot.sources.map(({ timeline, ...source }) => {
        void timeline;
        return source;
      }),
    }, signal);
  }
  useEffect(() => {
    const control = new AbortController();
    void discoverExportRecovery(control.signal, recoveryAttempt > 0);
    return () => control.abort();
  }, [recoveryAttempt]);
  function projectData(): LocalProjectData {
    return {
      rest,
      ...(fnf ? {} : { layout }),
      id: projectId,
      mode,
      sources,
      cover,
      coverFile,
      coverId,
      names: fnf ? names : exportNames(songTitle, names),
      ...(hasShowcase ? { musicShowcase: {
        version: 2, title: songTitle, individual,
        portraits, individualSourceIds,
      } } : {}),
      ranges,
      username,
      scaleFactor,
      cropTop,
      cropBottom,
    };
  }
  function patch(id: string, value: Partial<Source>) {
    setAudio((old) => fnf
      ? { ...old, sources: old.sources.map((s) => s.id === id ? { ...s, ...value } : s) }
      : updateAudio(old, id, value));
  }
  function toggleTrim(id: string) {
    const closing = openTrimId === id;
    if (closing || activePreviewId !== id) setActivePreviewId(null);
    setOpenTrimId(closing ? null : id);
  }
  function changeShortTime(id: string, key: keyof ShowcaseTimeDraft, value: string) {
    setShortTimes(old => ({ ...old, [id]: { ...(old[id] ?? emptyShowcaseTime), [key]: value } }));
  }
  function changeShortRange(source: Source, range: ShortRange) {
    const bounded = { start: Math.floor(range.start * 1000) / 1000,
      end: Math.floor(Math.min(range.end, source.duration) * 1000) / 1000 };
    if (!validShortRange(bounded, source.duration)) return;
    setShortTimes(old => ({ ...old, [source.id]: {
      start: formatShowcaseTime(bounded.start), end: formatShowcaseTime(bounded.end),
    } }));
  }
  function renderOutputs(s: Source) {
    const draft = shortTimes[s.id] ?? emptyShowcaseTime;
    const range = resolveShowcaseTime(draft, s.duration);
    return <div className="av-short-trim">
      <strong>縦型動画の使用区間</strong>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 8 }}>
        <label style={{ display: "grid" }}>縦型開始時間
          <input type="text" inputMode="text" value={draft.start}
            placeholder="0:00" onChange={e => changeShortTime(s.id, "start", e.target.value)} />
        </label>
        <label style={{ display: "grid" }}>縦型終了時間
          <input type="text" inputMode="text" value={draft.end}
            placeholder="分:秒" onChange={e => changeShortTime(s.id, "end", e.target.value)} />
        </label>
      </div>
      <p role="status">{range.status === "ready"
        ? `縦型：${formatShowcaseTime(range.end - range.start)} / 音源 ${formatShowcaseTime(s.duration)}`
        : range.status === "blank" ? "終了時間が未入力のため縦型は予約しません。"
        : "時間が無効です。この縦型は予約対象外です。"}</p>
      <label><input type="checkbox" checked={individual && !excludedHorizontal.includes(s.id)}
        disabled={!individual} onChange={e => setExcludedHorizontal(old =>
          e.target.checked ? old.filter(id => id !== s.id) : [...old, s.id])} />この音源の個別横動画を作る</label>
    </div>;
  }
  function renderTrim(s: Source, i: number) {
    const editingShort = !fnf && trimScope === "short";
    const selected = resolveShowcaseTime(shortTimes[s.id] ?? emptyShowcaseTime, s.duration);
    const range = editingShort
      ? selected.status === "ready" ? selected : initialShortRange(s.duration)
      : { start: s.start, end: s.end };
    const editRange = ({ start, end }: ShortRange) => {
      if (editingShort) return changeShortRange(s, { start, end });
      const candidate = { start, end: Math.min(end, s.duration) };
      if (validShortRange(candidate, s.duration) &&
        markers.every(marker => marker > candidate.start && marker < candidate.end))
        patch(s.id, candidate);
    };
    const markers = s.markers.trim() ? s.markers.split(",").map(Number) : [];
    return (
      <div className={fnf ? undefined : "av-short-trim"}>
          {!fnf && (
            <header className="av-short-trim-heading">
              <h3>音声の波形編集</h3>
              <label>
                編集する範囲
                <select value={trimScope} onChange={(event) =>
                  setTrimScope(event.target.value === "short" ? "short" : "all-versions")}>
                  <option value="all-versions">All Versions・個別横動画</option>
                  <option value="short">縦ショート</option>
                </select>
              </label>
              {editingShort && selected.status !== "ready" && (
                <p>波形で区間を編集すると縦型の開始・終了時間が入力されます。</p>
              )}
            </header>
          )}
          {activePreviewId === s.id ? (
            <>
              <button onClick={() => setActivePreviewId(null)}>
                素材 {i + 1} のプレビューを閉じる
              </button>
              <LocalMediaPreview
                id={s.id}
                url={s.url}
                audioOnly={!fnf}
                warmMetadata={s.duration <= 60 && s.file.size <= 64 * 1024 * 1024}
                onError={() => {
                  setActivePreviewId(null);
                  setError("この端末では素材プレビューを再生できません。元の素材と編集内容は保持されています。");
                }}
              />
            </>
          ) : (
            <button
              onClick={() => {
                invalidatePreview();
                setPreviewJobs([]);
                setActivePreviewId(s.id);
              }}
            >
              素材 {i + 1} のプレビューを読み込む
            </button>
          )}
          {!analysisEnabledIds.includes(s.id) && (
            <button
              onClick={() => setAnalysisEnabledIds((ids) => [...ids, s.id])}
            >
              素材 {i + 1} の波形を解析する
            </button>
          )}
          <LocalTimeline
            key={`${s.id}:${editingShort}`}
            analysisEnabled={analysisEnabledIds.includes(s.id)}
            file={s.file}
            timeline={editingShort ? undefined : s.timeline}
            onTimelineState={editingShort ? undefined : (state) => {
              if (JSON.stringify(s.timeline) !== JSON.stringify(state))
                patch(s.id, { timeline: state });
            }}
            duration={s.duration}
            media={activePreviewId === s.id ? activeMedia : detachedMedia}
            fnf={fnf}
            short={editingShort}
            items={
              fnf
                ? ranges.map((r) => ({
                    id: r.id,
                    startUs: Math.round(r.start * 1e6),
                    endUs: Math.round(r.end * 1e6),
                    label: r.name || "range",
                  }))
                : [{
                    id: s.id,
                    startUs: Math.round(range.start * 1e6),
                    endUs: Math.round(range.end * 1e6),
                    label: s.file.name,
                  }]
            }
            markers={fnf ? [] : markers.filter(Number.isFinite).map((value) => value * 1e6)}
            onMarkerAdd={fnf ? undefined : (us) => {
              if (markers.some((value) => !Number.isFinite(value)) ||
                us <= s.start * 1e6 || us >= s.end * 1e6) return;
              patch(s.id, {
                markers: [...new Set([...markers, us / 1e6])].sort((a, b) => a - b).join(","),
              });
            }}
            onMarkerDelete={fnf ? undefined : (index) =>
              patch(s.id, { markers: markers.filter((_, i) => i !== index).join(",") })
            }
            onMarkerEdit={fnf ? undefined : (index, us) => {
              if (markers.some((value) => !Number.isFinite(value)) ||
                us <= s.start * 1e6 || us >= s.end * 1e6) return;
              patch(s.id, { markers: markers.map((value, i) => i === index ? us / 1e6 : value).join(",") });
            }}
            onEdit={(id, start, end) =>
              fnf
                ? setRanges((old) => old.map((r) => r.id === id ? { ...r, start, end } : r))
                : editRange({ start, end })
            }
          />
          {!fnf && (
            <>
              {!editingShort && <>
                <label>
                  開始秒
                  <input type="number" min={0} step="0.01" value={range.start}
                    onChange={e => editRange({ ...range, start: Number(e.target.value) })} />
                </label>
                <label>
                  終了秒
                  <input type="number" min={0} step="0.01" value={range.end}
                    onChange={e => editRange({ ...range, end: Number(e.target.value) })} />
                </label>
              </>}
              <label>
                version境界（素材内の秒、カンマ区切り）
                <input
                  value={s.markers}
                  onChange={(e) => patch(s.id, { markers: e.target.value })}
                />
              </label>
              <button
                onClick={() => {
                  setActivePreviewId(null);
                  setOpenTrimId(null);
                  setExcludedHorizontal(ids => ids.filter(id => id !== s.id));
                  setShortTimes(({ [s.id]: removed, ...remaining }) => {
                    void removed;
                    return remaining;
                  });
                  setAnalysisEnabledIds((ids) => ids.filter((id) => id !== s.id));
                  setAudio((old) => withAudioOrder(old, old.sources.filter((item) => item.id !== s.id)));
                }}
              >
                素材を外す
              </button>
            </>
          )}
      </div>
    );
  }
  return (
    <main
      className="local-video-tool"
      style={{ maxWidth: 1000, margin: "auto", padding: 16 }}
    >
      <h1>{fnf ? "FNF Showcase Maker" : "All Versions Video Maker"}</h1>
      {!fnf && (
        <label>
          レイアウト
          <select value={layout} onChange={(event) => {
            invalidatePreview();
            setLayout(event.target.value === "provisional-v1" ? "provisional-v1" : "reference-pasa-v1");
            setPreviewJobs([]);
          }}>
            <option value="reference-pasa-v1">参考動画再現（中央文字＋経過時間）</option>
            <option value="provisional-v1">従来レイアウト</option>
          </select>
        </label>
      )}
      <p>
        端末の素材を選択して制作します。素材・動画のアップロードは行いません。端末内機能はログイン・動画APIなしで利用できます。
      </p>
      {recoveryError && (
        <section aria-label="書き出しデータの復旧">
          <p role="alert">{recoveryError}</p>
          <button onClick={() => setRecoveryAttempt((attempt) => attempt + 1)}>
            書き出しデータの復旧を再試行
          </button>
        </section>
      )}
      <button onClick={() => template(true)}>テンプレートを端末に保存</button>
      <button onClick={() => template(false)}>
        端末のテンプレートを読み込む
      </button>
      <label>
        端末の素材
        <input
          aria-label="端末の素材"
          type="file"
          accept={fnf ? "video/*" : ALL_VERSIONS_MEDIA_ACCEPT}
          multiple={!fnf}
          disabled={loading}
          onChange={(e) => chooseFiles(e.currentTarget)}
        />
      </label>
      {!fnf && (
        <label>
          MP3などが表示されない場合（ファイル形式の制限なし）
          <input
            aria-label="形式の制限なしで素材を選択"
            type="file"
            multiple
            disabled={loading}
            onChange={(e) => chooseFiles(e.currentTarget)}
          />
        </label>
      )}
      {loading && <p role="status">素材を読み込んでいます…</p>}
      {error && <p role="alert">{error}</p>}
      {!fnf && (
        <p>All Versionsの素材プレビューは音声のみ再生します。元動画の高解像度映像を読み込まず、iPhoneの負荷を抑えます。</p>
      )}
      {fnf ? sources.map((s, i) => (
        <fieldset key={s.id}>
          <legend>
            素材 {i + 1}：{s.file.name}（{s.duration.toFixed(2)}秒）
          </legend>
          {renderTrim(s, i)}
        </fieldset>
      )) : (
        <AllVersionsAudioCards
          edit={audio}
          songTitle={songTitle}
          onTitle={setSongTitle}
          onNames={setNames}
          openId={openTrimId}
          onToggle={toggleTrim}
          onMove={(id, direction) => setAudio((old) => reorderAudio(old, id, direction))}
          renderOutputs={(index) => renderOutputs(sources[index])}
          renderTrim={(index) => renderTrim(sources[index], index)}
        />
      )}
      {fnf ? (
        <>
          <label>
            映像スケール
            <input
              type="number"
              min="0.1"
              max="2"
              step="0.1"
              value={scaleFactor}
              onChange={(e) => setScaleFactor(Number(e.target.value))}
            />
          </label>
          <label>
            @ユーザー名
            <input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
            />
          </label>
          <label>
            上crop(px)
            <input
              type="number"
              min={0}
              value={cropTop}
              onChange={(e) => setCropTop(Number(e.target.value))}
            />
          </label>
          <label>
            下crop(px)
            <input
              type="number"
              min={0}
              value={cropBottom}
              onChange={(e) => setCropBottom(Number(e.target.value))}
            />
          </label>
          {ranges.map((r, i) => (
            <fieldset key={r.id}>
              <legend>range {i + 1}</legend>
              {(["start", "end", "name"] as const).map((k) => (
                <label key={k}>
                  {k === "name"
                    ? "譜面名"
                    : k === "start"
                      ? "開始秒"
                      : "終了秒"}
                  <input
                    type={k === "name" ? "text" : "number"}
                    step={k === "name" ? undefined : "0.01"}
                    value={r[k]}
                    onChange={(e) => {
                      // Snapshot the DOM value during the event. React may
                      // evaluate/replay the updater after the controlled input
                      // has been restored or another edit has changed its value.
                      const value = e.currentTarget.value;
                      const nextValue = k === "name" ? value : Number(value);
                      setRanges((old) =>
                        old.map((v) =>
                          v.id === r.id ? { ...v, [k]: nextValue } : v,
                        ),
                      );
                    }}
                  />
                </label>
              ))}
              <button
                onClick={() =>
                  setRanges((old) => old.filter((v) => v.id !== r.id))
                }
              >
                rangeを削除
              </button>
            </fieldset>
          ))}
          <button
            disabled={!sources.length}
            onClick={() =>
              setRanges((old) => [
                ...old,
                {
                  id: crypto.randomUUID(),
                  start: 0,
                  end: Math.min(30, sources[0].duration),
                  name: "",
                },
              ])
            }
          >
            rangeを追加
          </button>
        </>
      ) : (
        <>
          <label>
            カバー画像
            <input
              type="file"
              accept="image/*"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) {
                  setCover(objectUrl(f));
                  setCoverFile(f);
                  setCoverId(crypto.randomUUID());
                }
              }}
            />
          </label>
        </>
      )}
      {!fnf && (
        <>
          <p>曲名・カバー画像と各音源の時間指定からAll Versions、縦型、個別横型を一括予約します。</p>
          <p>縦型の予約対象：{hasShowcase ? portraits.length : 0}本。終了時間が空欄または無効な縦型は除外します。
            {invalidPortraits > 0 && ` 入力エラー：${invalidPortraits}件。`}
            {!hasShowcase && " 曲名とカバー画像を設定してください。"}</p>
          <label>
            <input type="checkbox" checked={individual} onChange={event => setIndividual(event.target.checked)} />
            バージョン別の横動画も作る
          </label>
        </>
      )}
      <button
        disabled={loading || !sources.length}
        onClick={() => {
          invalidatePreview();
          const control = new AbortController();
          pendingPreview.current = control;
          const generation = previewGeneration.current;
          const isCurrent = () => active.current && !control.signal.aborted &&
            previewGeneration.current === generation && currentPreviewKey.current === key;
          setActivePreviewId(null);
          void prepare(control.signal)
            .then((jobs) => {
              if (!isCurrent()) return;
              setPreviewKey(key);
              if (!fnf) {
                // The committed settings key and generation fence guarantee
                // the same ordered recipe. Filenames are not unique across
                // portrait and landscape jobs. Use the immutable recipe index.
                const selection = pendingSelection.current;
                const selected = selection?.control === control
                  ? jobs.findIndex(job => job.recovery?.index === selection.recipeIndex)
                  : -1;
                setPreviewIndex(selected >= 0 ? selected : hasShowcase && portraits.length ? 1 : 0);
              }
              setPreviewJobs(jobs);
            })
            .catch((e: unknown) => {
              if (!isCurrent()) return;
              setError(e instanceof Error ? e.message : "プレビューを準備できません。");
            }).finally(() => {
              if (pendingPreview.current === control) {
                pendingPreview.current = null;
                pendingSelection.current = null;
              }
            });
        }}
      >
        合成プレビューを更新
      </button>
      {previewJobs.length > 0 && (fnf || previewKey === key) && (
        <>
          <label>
            プレビューする出力
            <select
              value={Math.min(previewIndex, previewJobs.length - 1)}
              onChange={(e) => {
                const index = Number(e.target.value);
                const control = pendingPreview.current;
                const selected = previewJobs[index];
                if (control && selected?.recovery && !fnf && previewKey === key)
                  pendingSelection.current = { control, recipeIndex: selected.recovery.index };
                setPreviewIndex(index);
              }}
            >
              {previewJobs.map((job, i) => (
                <option key={i} value={i}>
                  {job.filename}
                </option>
              ))}
            </select>
          </label>
          <LocalCompositionPreview
            key={Math.min(previewIndex, previewJobs.length - 1)}
            job={previewJobs[Math.min(previewIndex, previewJobs.length - 1)]}
            audioOnly={!fnf}
          />
        </>
      )}
      <p role="status">{localProjectIssue(projectData())}</p>
      <LocalExport
        prepare={() => prepare()}
        disabled={loading}
        rest={rest}
        onRestChange={setRest}
      />
      <style>{`.av-short-trim{background:#151922;border:1px solid #353d4f;border-radius:14px;padding:12px;margin-top:12px}.av-short-trim-heading{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}.av-short-trim-heading h3{font-size:1rem;margin:0}.av-short-trim-heading button[aria-pressed=true]{background:#264d48;color:#d2fff2}.av-short-trim input[type=number]{width:8ch}.local-video-tool button,.local-video-tool input,.local-video-tool a{min-height:44px}.local-video-tool label{display:flex;gap:8px;flex-wrap:wrap;margin:12px 0}.local-video-tool input,.local-video-tool textarea{max-width:100%;font-size:16px}.local-video-tool fieldset{min-width:0;margin:16px 0}.local-video-tool textarea{width:100%}.local-video-tool{overflow-wrap:anywhere}`}</style>
    </main>
  );
}
