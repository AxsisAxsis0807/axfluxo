#!/usr/bin/env python3
"""Ground-truth geometry from analytic pixel coverage and FFmpeg fixtures."""
import argparse
import json
from pathlib import Path
import subprocess

import numpy as np
from PIL import Image, ImageFilter

from showcase_spectrum_measurement import TOP, BOTTOM, LEFT, RIGHT, spectral_geometry, bar_extents


def render(case, negative=False):
    size = case["resolution"]
    scale = size/512
    x = (np.arange(size)+.5)/scale
    rng = np.random.default_rng(304)
    texture = rng.normal(0, 3, (size, size)) + 5*np.sin(x/22)
    texture = np.asarray(Image.fromarray(np.uint8(np.clip(texture+128, 0, 255))).filter(ImageFilter.GaussianBlur(size/512*.6)), dtype=float)-128
    bg = case["background"]+texture
    centers = 256+(np.arange(case["count"])-(case["count"]-1)/2)*case["pitch"]+case["offset"]
    dist = np.min(abs(x[:, None]-centers), axis=1)
    def coverage(distance, width):
        return np.clip((width/2 + .5/scale-distance)*scale, 0, min(1, width*scale))
    horizontal = coverage(dist, case["stroke"])
    chunks = []
    clip = np.linspace(.12, 1, 30) if case["fade"] else np.ones(30)
    for index, fade in enumerate(clip):
        height = case["height"] * (.5 if index % 4 == 0 else 1)
        if negative:
            # Contrast gradient, broad halo, exposure change, and noise.
            alpha = np.zeros((size,size))
        else:
            alpha = coverage(abs(x-case["baseline"]), height)[:, None]*horizontal
        halo = np.asarray(Image.fromarray(np.uint8(255*alpha)).filter(ImageFilter.GaussianBlur(4*scale)), dtype=float)/255
        gain = .92 + .08*np.sin(index*.52)
        image = (bg*gain + case["glow"]*halo*60)*(1-alpha*fade*case["opacity"])
        image += 255*alpha*fade*case["opacity"] + rng.normal(0,.15,image.shape)
        chunks.append(np.uint8(np.clip(image,0,255)))
    if case["compressed"]:
        raw = b"".join(frame.tobytes() for frame in chunks)
        inp = ["-f","rawvideo","-pix_fmt","gray","-s",f"{size}x{size}","-r","30","-i","pipe:0"]
        codec = ["-c:v","libx264","-threads","1","-crf","27","-pix_fmt","yuv420p","-f","matroska","pipe:1"]
        stream = subprocess.check_output(["ffmpeg","-v","error",*inp,*codec],input=raw)
        decoded = subprocess.check_output(["ffmpeg","-v","error","-threads","1","-i","pipe:0","-pix_fmt","gray","-threads","1","-f","rawvideo","pipe:1"],input=stream)
        chunks = np.frombuffer(decoded,dtype=np.uint8).reshape(-1,size,size)
    def crop(frame):
        return np.asarray(Image.fromarray(frame).resize((512,512), Image.Resampling.LANCZOS))[TOP:BOTTOM,LEFT:RIGHT]
    return np.stack([crop(f) for f in chunks]), crop(np.uint8(np.clip(bg,0,255)))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    output = parser.parse_args().output
    common = dict(height=11, stroke=.85, count=104, pitch=3.335, baseline=250.4,
                  opacity=.8, background=35, glow=.3, offset=.2, compressed=False, fade=False, resolution=512)
    variations = {
        "standard":{}, "phase":{"offset":1.24}, "low_contrast":{"opacity":.35,"background":118},
        "bright_halo":{"background":145,"glow":1}, "scaled":{"resolution":1080,"stroke":.58,"height":14,"count":100},
        "high":{"height":20,"baseline":252.1,"pitch":3.52,"count":102,"stroke":1.35},
        "short":{"height":5,"baseline":248.65,"pitch":3.28,"count":106},
        "coded":{"compressed":True,"offset":.81,"height":8,"fade":True,"background":52},
        "weak_coded":{"compressed":True,"opacity":.13,"background":221,"fade":True,"stroke":.43},
        "null":{}, "null_coded":{"compressed":True,"background":80},
    }
    rows = {}
    for label, adjust in variations.items():
        settings = common | adjust
        frames, artwork = render(settings, label.startswith("null"))
        model = spectral_geometry(frames)
        geometry = model["geometry"]
        values = bar_extents(frames, geometry, artwork)
        middle = np.arange(len(frames)) % 4 != 0
        heights = values[middle, 0]
        known = not label.startswith("null")
        extent = float(np.nanmedian(heights)) if np.isfinite(heights).any() else None
        height_error = abs(extent-settings["height"]) if extent is not None else None
        width_error = (abs(geometry["center_span_px"]-(settings["count"]-1)*settings["pitch"])
                       if geometry and known else None)
        rows[label] = {"truth":settings if known else None,"measurement":model, "height_px":extent,
                       "height_error_px":height_error,"span_error_px":width_error,
                       "yield_fraction":float(np.isfinite(heights).mean())}
        if label.startswith("null"):
            assert geometry is None, label
        elif label != "weak_coded":
            assert geometry and abs(geometry["period_px"]-settings["pitch"]) < .07, (label, geometry)
            assert abs(geometry["baseline_px"]-settings["baseline"]) < 1, (label,geometry)
            assert width_error <= 4 and extent is not None and height_error < max(1.3, settings["height"]*.15), (label,rows[label])
    output.parent.mkdir(parents=True,exist_ok=True)
    output.write_text(json.dumps(rows,indent=2)+"\n")


if __name__ == "__main__":
    main()
