#!/usr/bin/env python3
"""Verify that diagnostic readings distinguish channel phase, gain and local glow."""
import importlib.util
import json
from pathlib import Path
import sys
import tempfile

import numpy as np
from PIL import Image, ImageFilter

module_path = Path(__file__).with_name("audit-music-showcase.py")
spec = importlib.util.spec_from_file_location("showcase_audit", module_path)
audit = importlib.util.module_from_spec(spec)
spec.loader.exec_module(audit)


def main(output):
    t = np.arange(48000)/48000
    wave = .3*np.sin(2*np.pi*500*t)
    opposite = audit.audio_features(np.column_stack([wave,-wave]),[.5],0)[0]
    same = audit.audio_features(np.column_stack([wave,wave]),[.5],0)[0]
    assert np.allclose(opposite,same) and opposite[6] > .1
    y,x = np.mgrid[:512,:512]
    image = np.clip(22+x/3+75*np.sin(y/60)**8, 0, 230)
    image[110:360, 190:210] = 240
    image = image.astype(np.uint8)
    mask = np.ones(image.shape,dtype=bool)
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp)/"cover.png"
        Image.fromarray(image).save(path)
        measure = audit.cover_model(path,mask)
        flat = image.astype(np.float32)*.92+4
        halo = np.asarray(Image.fromarray(np.uint8((image>=230)*255)).filter(ImageFilter.GaussianBlur(5)))
        with_glow = np.clip(flat+halo.astype(float)*.13,0,255)
        direct = measure(flat)
        glow = measure(with_glow)
    assert abs(direct[0]-.92) < .002 and abs(direct[1]-4) < .1, direct
    assert abs(direct[2]) < .01 and abs(direct[3]) < .01, direct
    assert glow[2]-direct[2] > 2 and abs(glow[3]-direct[3]) < .5, glow
    assert abs(glow[0]-direct[0]) < .025, glow
    result = {"stereo_in_phase":same.tolist(),"stereo_antiphase":opposite.tolist(),
              "known_gain":.92,"known_offset":4,
              "measured":[direct,glow],"columns":["gain","offset","highlight_residual","dark_control_residual"]}
    Path(output).write_text(json.dumps(result,indent=2)+"\n")


if __name__ == "__main__":
    main(sys.argv[1])
