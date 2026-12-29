"use client";
import { useEffect, useState, useSyncExternalStore } from "react";
import {
  getEncodeReport,
  subscribeEncodeReport,
} from "../../services/video/local-encode-diagnostics";
import {
  getRecoveryError,
  getRestoredOutputCount,
  localExportQueue,
  subscribeRecovery,
} from "../../services/video/local-export-runtime";
import { recorderType } from "../../services/video/local-encode";

function browserDescription() {
  // Keep browser family and major version only. Never include full UA or URLs.
  const ua = navigator.userAgent;
  const match =
    /(?:CriOS|Chrome)\/(\d+)/.exec(ua) ??
    /(?:FxiOS|Firefox)\/(\d+)/.exec(ua) ??
    /Version\/(\d+).*Safari/.exec(ua);
  if (!match) return "その他";
  const family = match[0].split("/")[0];
  return `${family === "Version" ? "Safari" : family} ${match[1]}`;
}
export default function IPhonePreviewDiagnostics() {
  const attempt = useSyncExternalStore(
    subscribeEncodeReport,
    getEncodeReport,
    () => null,
  );
  const [open, setOpen] = useState(false);
  const [copyStatus, setCopyStatus] = useState("");
  const [capabilities, setCapabilities] = useState<object | null>(null);
  const { entries } = useSyncExternalStore(
    localExportQueue.subscribe,
    localExportQueue.getSnapshot,
    localExportQueue.getSnapshot,
  );
  const recoveryError = useSyncExternalStore(
    subscribeRecovery,
    getRecoveryError,
  getRestoredOutputCount,
    () => "",
  );
  useEffect(() => {
    if (!open) return;
    let active = true;
    void (async () => {
      const { probeTimedCodecPair } =
        await import("../../services/video/local-timed-encode");
      const profiles = await Promise.all(
        [
          [1920, 1080],
          [1080, 1920],
        ].map(async ([width, height]) => ({
          width,
          height,
          fps: 60,
          videoBitrate: 8000000,
          audioRate: 48000,
          channels: 2,
          audioBitrate: 320000,
          avcAac: await probeTimedCodecPair(width, height, "avc", "aac"),
          vp9Opus: await probeTimedCodecPair(width, height, "vp9", "opus"),
        })),
      );
      const opfsRoot =
        (await navigator.storage?.getDirectory?.().then(
          () => true,
          () => false,
        )) ?? false;
      if (active) setCapabilities({ profiles, opfsRoot });
    })().catch(() => {
      if (active) setCapabilities({ probeFailed: true });
    });
    return () => {
      active = false;
    };
  }, [open]);
  const info = open
    ? JSON.stringify(
        {
          browser: browserDescription(),
          secureContext: window.isSecureContext,
          videoEncoder: typeof VideoEncoder !== "undefined",
          audioEncoder: typeof AudioEncoder !== "undefined",
          videoDecoder: typeof VideoDecoder !== "undefined",
          videoFrame: typeof VideoFrame !== "undefined",
          writableFileStream:
            typeof FileSystemFileHandle !== "undefined" &&
            !!FileSystemFileHandle.prototype.createWritable,
          webLocks: !!navigator.locks?.request,
          indexedDb: typeof indexedDB !== "undefined",
          capabilities,
          queue: {
            completed: entries.filter((entry) => entry.state === "completed")
              .length,
            opfs: entries.filter((entry) => entry.result?.opfs).length,
            restoredOnStartup: getRestoredOutputCount(),
            recoveryError: Boolean(recoveryError),
          },
          audioDecoder: typeof AudioDecoder !== "undefined",
          offlineAudioContext: typeof OfflineAudioContext !== "undefined",
          mediaRecorder: recorderType(),
          canvasCapture:
            typeof HTMLCanvasElement.prototype.captureStream === "function",
          attempt,
        },
        null,
        2,
      )
    : "";
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary style={{ minHeight: 44 }}>書き出し診断</summary>
      {open && (
        <>
          <textarea
            aria-label="診断情報"
            readOnly
            value={info}
            rows={12}
            style={{ width: "100%", fontSize: 16, boxSizing: "border-box" }}
          />
          <button
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(info);
                setCopyStatus("コピーしました。");
              } catch {
                setCopyStatus("診断情報を選択してコピーしてください。");
              }
            }}
          >
            診断をコピー
          </button>
          <span role="status">{copyStatus}</span>
        </>
      )}
    </details>
  );
}
