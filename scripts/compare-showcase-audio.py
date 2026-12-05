#!/usr/bin/env python3
"""Check source-relative drift at multiple positions without guessing encoder padding."""
import argparse
import json
from pathlib import Path
import subprocess

import numpy as np


def pcm(path):
    audio = subprocess.check_output(["ffmpeg","-v","error","-xerror","-threads","2","-i",str(path),
                                     "-map","0:a:0","-ar","48000","-ac","2","-f","f32le","-"])
    return np.frombuffer(audio,dtype=np.float32).reshape((-1,2))


def alignment(source, rendered, time, offset=0):
    start = round(time*48000)
    source_start = round((time+offset)*48000)
    a = rendered[start:start+12000]
    limit = 1024
    b = source[source_start-limit:source_start+len(a)+limit]
    if len(a) != 12000 or len(b) != 12000+2*limit or np.std(a) < 1e-5:
        return {"time_s":time,"offset_samples":None,"correlation":None}
    # Separate channels, center each window, and normalize for amplitude.
    # FFT provides linear correlation over the small search range.
    a = a-a.mean(axis=0)
    fft_size = 2**int(np.ceil(np.log2(len(a)+len(b)-1)))
    corr = np.fft.irfft(np.conj(np.fft.rfft(a,n=fft_size,axis=0))*np.fft.rfft(b,n=fft_size,axis=0),n=fft_size,axis=0)
    sums = np.vstack([np.zeros((1,2)),np.cumsum(b,axis=0,dtype=np.float64)])
    squares = np.vstack([np.zeros((1,2)),np.cumsum(b**2,axis=0,dtype=np.float64)])
    energy = squares[len(a):]-squares[:-len(a)]-(sums[len(a):]-sums[:-len(a)])**2/len(a)
    scores = corr[:2*limit+1].sum(axis=1)/np.maximum(1e-12,np.sqrt(energy.sum(axis=1)*np.square(a).sum()))
    i = int(np.argmax(scores))
    return {"time_s":time,"offset_samples":i-limit,"correlation":float(scores[i])}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output",type=Path)
    parser.add_argument("source",type=Path)
    parser.add_argument("videos",nargs="+",type=Path)
    parser.add_argument("--source-offset",type=float,default=0)
    args = parser.parse_args()
    source = pcm(args.source)
    results = {}
    for video in args.videos:
        data = pcm(video)
        duration = min(len(data)/48000,len(source)/48000-args.source_offset)
        positions = [p for p in (1.0,duration*.27,duration*.53,duration*.79,duration-2.6) if p >= .1]
        valid = [alignment(source,data,t,args.source_offset) for t in positions]
        samples = [p["offset_samples"] for p in valid if p["offset_samples"] is not None]
        results[video.name] = {"checks":valid,"offset_range_samples":max(samples)-min(samples) if samples else None,
                               "decoded_frames_per_channel":len(data),"decoded_source_peak":float(np.max(abs(source)))}
    args.output.write_text(json.dumps(results,indent=2)+"\n")


if __name__ == "__main__":
    main()
