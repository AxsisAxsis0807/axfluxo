#!/usr/bin/env python3
"""Measure native-frame MP4 timing, cover response and spectrum on a 512px square."""
import argparse
import hashlib
import json
import re
from fractions import Fraction
from pathlib import Path
import subprocess
import tempfile

import matplotlib.pyplot as plt
import numpy as np
from PIL import Image, ImageFilter

from showcase_spectrum_measurement import TOP, BOTTOM, LEFT, RIGHT, spectral_geometry, bar_extents

LUMA = np.array([.2126, .7152, .0722], dtype=np.float32)
BANDS = [20, 80, 160, 320, 1000, 4000, 10000]
AUDIO_LABELS = ["rms", "peak", "band_flux"] + [f"band_{a}_{b}" for a, b in zip(BANDS[:-1], BANDS[1:])]


def command(*args):
    return subprocess.check_output(args)


def read_frames(path, filters, pixel_format, frame_bytes):
    args = ["ffmpeg", "-v", "error", "-xerror", "-threads", "2", "-i", str(path),
            "-map", "0:v:0", "-an", "-filter_threads", "1", "-vf", filters,
            "-fps_mode", "passthrough", "-pix_fmt", pixel_format, "-threads", "1", "-f", "rawvideo", "-"]
    with subprocess.Popen(args, stdout=subprocess.PIPE) as decoder:
        try:
            while buf := decoder.stdout.read(frame_bytes):
                if len(buf) != frame_bytes:
                    raise ValueError("incomplete decoded frame")
                yield buf
        finally:
            if decoder.poll() is None and not decoder.stdout.closed:
                decoder.stdout.close()
        if decoder.wait():
            raise ValueError("video decode failed")


def cover_model(path, mask):
    image = Image.open(path).convert("RGB")
    size = min(image.size)
    x, y = ((edge-size)//2 for edge in image.size)
    square = image.crop((x, y, x+size, y+size)).resize((512,512), Image.Resampling.LANCZOS)
    source = np.asarray(square, dtype=np.float32) @ LUMA
    smooth = np.asarray(Image.fromarray(np.uint8(source)).filter(ImageFilter.GaussianBlur(5)))
    near = (smooth > 125) & (smooth-source > 8) & mask
    far = (smooth < 80) & mask
    fit_mask = mask & (source > 6) & (source < 230)
    fit_mask &= ~((smooth > 125) & (abs(smooth-source) > 4))
    sample = fit_mask[::4,::4]
    if sample.sum() < 200 or np.std(source[::4,::4][sample]) < 8:
        return None
    normalized = source/255
    design = np.stack([np.ones_like(source), normalized, normalized**2], axis=-1)
    a = design[::4,::4][sample].astype(np.float64)

    def measure(frame):
        target = frame[::4,::4][sample]
        weights = np.ones(len(target))
        for _ in range(3):
            coeff = np.linalg.lstsq(a*weights[:, None], target*weights, rcond=None)[0]
            residual = target-a@coeff
            scale = max(1, 1.4826*np.median(abs(residual-np.median(residual))))
            weights = np.sqrt(np.minimum(1, 2.5*scale/np.maximum(.1, abs(residual))))
        residual = frame-np.clip(design@coeff,0,255)
        return [float((coeff[1]+coeff[2])/255), float(coeff[0]),
                float(np.mean(residual[near])) if near.sum() >= 40 else np.nan,
                float(np.mean(residual[far])) if far.sum() >= 40 else np.nan]
    return measure


def audio_features(stereo, times, audio_start):
    padded = np.pad(stereo, ((1024,1024),(0,0)))
    hann = np.hanning(2048)
    edges = np.array(BANDS)*4096/48000
    lower = np.arange(2049)
    weights = np.maximum(0, np.minimum(edges[1:,None], lower+1)-np.maximum(edges[:-1,None],lower))
    previous = np.zeros(len(BANDS)-1)
    rows = []
    for t in times:
        index = round((t-audio_start)*48000)
        left, right = max(0,index), min(len(padded),index+2048)
        window = np.zeros((2048,2))
        if right > left:
            window[left-index:right-index] = padded[left:right]
        power = np.mean(abs(np.fft.rfft(window*hann[:, None], 4096, axis=0))**2, axis=1) * 2/hann.sum()**2
        bands = np.sqrt(weights@power)
        flux = np.maximum(0,bands-previous).sum()
        previous = bands
        rows.append([np.sqrt(np.mean(window**2)), np.abs(window).max(), flux, *bands])
    return np.array(rows)


def association(t, exposure, audio):
    if len(t) < 10 or np.std(exposure) < 1e-9:
        return None
    derivative = np.diff(exposure)/np.diff(t)
    # Native samples test local change. PSD uses interpolation at the native
    # median cadence and explicitly records that derived grid.
    step = np.median(np.diff(t))
    grid = np.arange(t[0],t[-1],step)
    signal = np.interp(grid,t,exposure)
    psd = abs(np.fft.rfft((signal-signal.mean())*np.hanning(len(signal))))**2
    high = np.fft.rfftfreq(len(signal),step) >= 4
    matches = {}
    for values, label in zip(audio.T, AUDIO_LABELS):
        rows = []
        for lag in np.arange(-1,1.001,step):
            positions = t-lag
            valid = (positions >= t[0]) & (positions <= t[-1])
            x = exposure[valid]
            y = np.interp(positions[valid],t,values)
            if len(x) > 9 and np.std(x) > 1e-9 and np.std(y) > 1e-9:
                rows.append((float(np.corrcoef(x,y)[0,1]),float(lag)))
        matches[label] = max(rows,key=lambda row:abs(row[0]),default=None)
    return {"derivative_rms_per_s": float(np.sqrt(np.mean(derivative**2))),
            "energy_fraction_above_4hz": float(psd[high].sum()/max(1e-12,psd.sum())),
            "interpolation_step_s": float(step),
            "peak_cross_correlations_r_lag_seconds": matches}


def inspect(label, path, output, cover=None):
    probe = json.loads(command("ffprobe","-v","error","-show_streams","-show_format","-of","json",str(path)))
    video = next(s for s in probe["streams"] if s["codec_type"] == "video")
    audio = next(s for s in probe["streams"] if s["codec_type"] == "audio")
    packets = json.loads(command("ffprobe","-v","error","-select_streams","v:0","-show_packets",
                                 "-show_entries","packet=pts_time,dts_time,duration_time,flags","-of","json",str(path)))["packets"]
    pts = json.loads(command("ffprobe","-v","error","-select_streams","v:0","-show_frames",
                             "-show_entries","frame=best_effort_timestamp_time,pkt_dts_time,duration_time","-of","json",str(path)))["frames"]
    times = np.array([float(f["best_effort_timestamp_time"]) for f in pts])
    duration = float(video.get("duration",probe["format"]["duration"]))
    elapsed = times-times[0]
    steady = (elapsed >= 3) & (elapsed < duration-2)
    if not steady.any():
        steady = np.ones(len(times),dtype=bool)
    w,h = video["width"], video["height"]
    size = min(w,h)
    filters = f"crop={size}:{size}:{(w-size)//2}:{(h-size)//2},scale=512:512:flags=lanczos"
    mask = np.ones((512,512),dtype=bool)
    for lo,hi in [(224,276),(306,349),(418,449) if h>w else (442,488)]:
        mask[lo:hi] = False
    mask[:18] = mask[-18:] = False
    mask[:,:18] = mask[:,-18:] = False
    model = cover_model(cover,mask) if cover else None
    visual = np.empty((len(times),9))
    previous = None
    duplicate = 0
    with tempfile.TemporaryFile(dir=output) as scratch:
        stripes = np.memmap(scratch, mode="w+", shape=(len(times),BOTTOM-TOP,RIGHT-LEFT), dtype=np.uint8)
        count = 0
        for i, buf in enumerate(read_frames(path,filters,"rgb24",512*512*3)):
            rgb = np.frombuffer(buf,dtype=np.uint8).reshape(512,512,3)
            frame = rgb@LUMA
            stripes[i] = np.rint(frame[TOP:BOTTOM,LEFT:RIGHT]).astype(np.uint8)
            duplicate += int(buf==previous)
            previous = buf
            values = frame[mask]
            # Broad brightness proxy for continuity only. Bloom is the
            # separate residual after the robust whole-image fit.
            blur = np.asarray(Image.fromarray(np.rint(frame).astype(np.uint8)).filter(ImageFilter.GaussianBlur(6)))
            visual[i] = [float(frame.mean()),float(values.mean()),float(np.quantile(blur[mask],.99)),
                         float(np.mean(rgb.max(axis=2)[mask]-rgb.min(axis=2)[mask])),
                         float((values>=254).mean()),*(model(frame) if model else [np.nan]*4)]
            count += 1
        if count != len(times):
            raise ValueError("native frame count does not match decoded timestamps")
        active = np.flatnonzero(steady)
        spectrum = spectral_geometry(stripes[active[0]:active[-1]+1])
        extents = bar_extents(stripes,spectrum["geometry"])
        del stripes
    audio_start = float(audio.get("start_time", 0))
    raw = command("ffmpeg","-v","error","-xerror","-threads","2","-i",str(path),"-map","0:a:0","-ac","2","-ar","48000","-f","f32le","-")
    stereo = np.frombuffer(raw,dtype=np.float32).reshape((-1,2))
    features = audio_features(stereo,times,audio_start)
    with (output/f"{label}.decode.log").open("wb") as log:
        subprocess.run(["ffmpeg","-nostdin","-hide_banner","-nostats","-xerror","-threads","2","-i",str(path),
                        "-map","0:a:0","-af","ebur128=peak=true:framelog=verbose,silencedetect=n=-60dB:d=0.15",
                        "-f","null","-"],stderr=log,check=True)
    dts = np.array([float(p["dts_time"]) for p in packets if "dts_time" in p])
    steps = np.diff(times)
    fps = float(Fraction(video["r_frame_rate"]))
    dims = ["whole_luma","masked_luma","blur_p99_proxy","rgb_chroma_span","near_white_fraction",
            "global_gain","global_offset","near_highlight_residual","dark_control_residual"]
    extent_headers = ["visible_extent_median_px","visible_extent_p95_px","visible_extent_max_px","detected_bars_in_frame"]
    with path.open("rb") as stream:
        sha = hashlib.file_digest(stream,"sha256").hexdigest()
    end_video = float(video.get("start_time",0))+duration
    end_audio = audio_start+float(audio["duration"]) if "duration" in audio else None
    core_light = visual[steady,5 if model else 1]
    reference_level = float(np.median(core_light))
    med = np.isfinite(extents[steady,0])
    text = (output/f"{label}.decode.log").read_text()
    integrated = re.findall(r"I:\s+([-\d.]+) LUFS",text)
    peak = re.findall(r"Peak:\s+([-\d.]+) dBFS",text)
    stats = {
        "measurement_version":2,"filename":path.name,"sha256":sha,"bytes":path.stat().st_size,"ffprobe":probe,
        "spectrum":spectrum, "spectrum_count_status":"observed periodic centers only; silent endpoints may be absent",
        "bar_height_status":"visible changing extent only; total height and stroke unresolved without isolated layer",
        "visible_extent_median_px":float(np.median(extents[steady,0][med])) if med.any() else None,
        "visible_extent_p95_of_frame_p95_px":float(np.quantile(extents[steady,1][med],.95)) if med.any() else None,
        "visible_extent_max_px":float(np.max(extents[steady,2][med])) if med.any() else None,
        "visible_extent_frame_yield":float(med.mean()),"reference_cover_used":str(cover.name) if model else None,
        "cover_response":association(times[steady],core_light/max(reference_level,1e-8),features[steady]),
        "cover_gain_status":"original-cover robust quadratic fit" if model else "masked luminance only; glow unseparated",
        "decoded_video_frames":count,"native_pts_increasing":bool(np.all(steps>0)),
        "presentation_steps_seconds":[float(steps.min()),float(steps.max())] if len(steps) else None,
        "frames_with_pts_step_over_1_5_nominal":int(np.count_nonzero(steps>1.5/fps)) if fps else None,
        "packet_dts_nondecreasing":bool(np.all(np.diff(dts)>=0)) if len(dts)>1 else None,
        "consecutive_identical_normalized_crops":duplicate,
        "video_start_seconds":float(times[0]),"video_end_seconds":end_video,
        "audio_start_seconds":audio_start,"audio_end_seconds":end_audio,
        "frame_windowed_extent_note":"p95 of per-frame detected-bar p95; requires valid observations",
        "video_minus_audio_start_seconds":float(times[0]-audio_start),
        "video_minus_audio_end_seconds":end_video-end_audio if end_audio is not None else None,
        "decoded_audio_samples_48k":len(stereo),"decoded_sample_peak":float(abs(stereo).max()),
        "decoded_samples_above_full_scale":int(np.count_nonzero(np.abs(stereo)>1)),
        "decoded_audio_rms":float(np.sqrt(np.mean(stereo**2))),
        "integrated_lufs":float(integrated[-1]) if integrated else None,
        "true_peak_dbtp":float(peak[-1]) if peak else None,
        "silence_events":[line.strip() for line in text.splitlines() if "silence_" in line],
        "decode_errors":0,
    }
    (output/f"{label}.ffprobe.json").write_text(json.dumps(stats,indent=2,allow_nan=False)+"\n")
    (output/f"{label}.timing.json").write_text(json.dumps({"frames":pts,"packets":packets},separators=(",",":"))+"\n")
    np.savetxt(output/f"{label}.csv",np.column_stack([elapsed,visual,extents,features]),delimiter=",",
               header=",".join(["seconds",*dims,*extent_headers,*AUDIO_LABELS]),comments="")
    print(label,count,spectrum["geometry"],flush=True)
    return elapsed,visual,extents,duration


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output",type=Path)
    parser.add_argument("files",nargs="+",help="LABEL=video.mp4")
    parser.add_argument("--cover",action="append",default=[],help="LABEL=original image")
    args = parser.parse_args()
    args.output.mkdir(parents=True,exist_ok=True)
    covers = {label:Path(path) for label,path in (value.split("=",1) for value in args.cover)}
    fig, plots = plt.subplots(5,1,figsize=(12,14),layout="constrained")
    for value in args.files:
        label,path = value.split("=",1)
        if not re.fullmatch(r"[A-Za-z0-9_-]+",label):
            parser.error("labels may contain letters, digits, hyphens and underscores")
        t,visual,extents,duration = inspect(label,Path(path),args.output,covers.get(label))
        base = visual[(t>=3)&(t<duration-2),1]
        relative = visual[:,1]/max(1e-6,np.median(base if len(base) else visual[:,1]))
        for ax,x,y in zip(plots,(t,t,t,t-duration,t),(relative,visual[:,2],relative,relative,extents[:,0])):
            ax.plot(x,y,label=label,linewidth=1)
    for ax,title in zip(plots,("Relative masked luminance","Blurred p99 brightness (glow proxy only)",
                             "Intro","Outro","Visible modulation extent (not total bar height)")):
        ax.set_title(title)
        ax.set_xlabel("Seconds")
        ax.grid(alpha=.2)
        ax.legend()
    plots[2].set_xlim(0,3.5)
    plots[3].set_xlim(-2,0)
    fig.savefig(args.output/"showcase-comparison.png",dpi=130)


if __name__ == "__main__":
    main()
