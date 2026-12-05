"use client";
import { useEffect, useRef, useState } from "react";
import { audioFadeGain, type LocalEncodeJob } from "../../services/video/local-encode";
export default function LocalCompositionPreview({
  job,
  audioOnly = false,
}: {
  job: LocalEncodeJob;
  audioOnly?: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null),
    video = useRef<HTMLVideoElement>(null),
    audio = useRef<HTMLAudioElement>(null),
    // The All Versions drawing function never uses its video argument.
    // A detached element satisfies the drawing signature without decoding frames.
    unusedVideo = useRef<HTMLVideoElement | null>(null);
  const [index, setIndex] = useState(0),
    [source, setSource] = useState<{ job: LocalEncodeJob; index: number; url: string }>(),
    [message, setMessage] = useState("");
  const [prepared, setPrepared] = useState<{ job: LocalEncodeJob; draw: LocalEncodeJob["draw"] }>();
  const drawVideo = job.prepareVideo ? (prepared?.job === job ? prepared.draw : undefined) : job.draw;
  useEffect(() => {
    if (!job.prepareVideo) return;
    const controller = new AbortController();
    setMessage("曲紹介用の周波数と明暗を解析中…");
    void job.prepareVideo(controller.signal).then(draw => {
      if (controller.signal.aborted) return;
      setPrepared({ job, draw });
      setMessage("");
    }).catch((error: unknown) => {
      if (!controller.signal.aborted)
        setMessage(error instanceof Error ? error.message : "曲紹介の音声を解析できません。");
    });
    return () => controller.abort();
  }, [job]);
  const selectedIndex = Math.min(index, job.pieces.length - 1);
  const url = source?.job === job && source.index === selectedIndex ? source.url : "";
  const activeUrl = drawVideo ? url : "";
  useEffect(() => {
    let live = true;
    void job.pieces[selectedIndex].url().then(
      (value) => {
        if (live) setSource({ job, index: selectedIndex, url: value });
      },
      () => {
        if (live) setMessage("素材を開けません。");
      },
    );
    return () => {
      live = false;
    };
  }, [job, selectedIndex]);
  useEffect(() => {
    const media = audioOnly ? audio.current : video.current;
    if (!media) return;
    let frame = 0;
    const total = job.pieces.reduce((sum, piece) => sum + piece.end - piece.start, 0) +
      (job.pieces.length - 1) * (job.gapBetweenPiecesSeconds ?? 0);
    const draw = () => {
      if (document.hidden) return;
      const ctx = canvas.current?.getContext("2d");
      const drawingMedia = audioOnly
        ? (unusedVideo.current ??= document.createElement("video"))
        : video.current;
      if (ctx && drawingMedia && (audioOnly || media.readyState >= 2)) {
        const piece = job.pieces[selectedIndex],
          offset = job.pieces
            .slice(0, selectedIndex)
            .reduce((sum, p) => sum + p.end - p.start, 0) +
          selectedIndex * (job.gapBetweenPiecesSeconds ?? 0);
        const time = offset + Math.max(0, media.currentTime - piece.start);
        if (job.audioFadeOutSeconds)
          media.volume = audioFadeGain(total - time, job.audioFadeOutSeconds);
        drawVideo?.(ctx, drawingMedia, time);
        if (media.currentTime >= piece.end && !media.paused) {
          media.pause();
          setMessage("区間の再生が完了しました。次の素材を選択できます。");
        }
      }
      // No constant canvas work while paused or on a background tab.
      if (!media.paused && !document.hidden) frame = requestAnimationFrame(draw);
    };
    const once = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(draw);
    };
    const stop = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      if (!document.hidden) once();
    };
    const hidden = () => {
      if (document.hidden) {
        cancelAnimationFrame(frame);
        media.pause();
      }
    };
    media.addEventListener("play", once);
    media.addEventListener("pause", stop);
    media.addEventListener("loadeddata", once);
    media.addEventListener("seeked", once);
    document.addEventListener("visibilitychange", hidden);
    once();
    return () => {
      cancelAnimationFrame(frame);
      media.removeEventListener("play", once);
      media.removeEventListener("pause", stop);
      media.removeEventListener("loadeddata", once);
      media.removeEventListener("seeked", once);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [job, selectedIndex, activeUrl, audioOnly, drawVideo]);
  const mediaKey = `${selectedIndex}:${activeUrl}:${job.pieces[selectedIndex].start}:${job.pieces[selectedIndex].end}`;
  // The effect owns both attaching and detaching the source. React may reuse
  // the same node and URL on refresh; cleanup must never erase a declarative
  // src that React considers unchanged. Only the current job's URL is used.
  useEffect(() => {
    const media = audioOnly ? audio.current : video.current;
    if (!media || !activeUrl) return;
    media.src = activeUrl;
    return () => {
      media.pause();
      media.removeAttribute("src");
      media.load();
    };
  }, [job, selectedIndex, audioOnly, activeUrl, mediaKey]);
  const onMetadata = (media: HTMLMediaElement) => {
    media.currentTime = job.pieces[selectedIndex].start;
  };
  const onMediaError = () => {
    setMessage("プレビューを再生できません。素材形式を確認してください。");
  };
  return (
    <section aria-label="合成プレビュー">
      <h2>合成プレビュー</h2>
      <canvas
        ref={canvas}
        width={job.width}
        height={job.height}
        style={{
          width: "100%",
          maxHeight: 480,
          objectFit: "contain",
          background: "black",
        }}
      />
      {audioOnly ? (
        <audio
          key={mediaKey}
          ref={audio}
          controls
          preload="none"
          onLoadedMetadata={(e) => onMetadata(e.currentTarget)}
          onError={onMediaError}
          style={{ width: "100%" }}
        />
      ) : (
        <video
          key={mediaKey}
          ref={video}
          controls
          playsInline
          preload="none"
          onLoadedMetadata={(e) => onMetadata(e.currentTarget)}
          onError={onMediaError}
          style={{ width: "100%", maxHeight: 120 }}
        />
      )}
      <p>
        音声・再生操作は上のコントロールを使用します。合成結果はキャンバスに表示されます。{audioOnly && " All Versionsは元動画の映像をデコードせず音声のみ再生します。"}
      </p>
      <label>
        プレビューする素材
        <select
          value={selectedIndex}
          onChange={(e) => setIndex(Number(e.target.value))}
        >
          {job.pieces.map((_, i) => (
            <option key={i} value={i}>
              素材 {i + 1}
            </option>
          ))}
        </select>
      </label>
      <p role="status">{message}</p>
    </section>
  );
}
