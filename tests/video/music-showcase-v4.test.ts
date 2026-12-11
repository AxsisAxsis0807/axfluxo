import { expect, it } from "vitest";
import { V4, v4Analyzer, v4Opacity } from "../../src/domain/video/music-showcase-v4";
const rate=48000;
function tone(hz:number,seconds=1){return Float32Array.from({length:rate*seconds},(_,i)=>.6*Math.sin(2*Math.PI*hz*i/rate));}
function analyze(l:Float32Array,r=l){const a=v4Analyzer(l.length);a.add(l,r);return a.finish();}
it.each([350,800,1600,2750])("maps %s Hz to the linear stereo spectrum",hz=>{
  const l=tone(hz),s=analyze(l,l.map(v=>-v)).sample(.8);
  const index=s.bars.reduce((best,v,i)=>v>s.bars[best]?i:best,0);
  expect(Math.abs(V4.lowHz+(V4.highHz-V4.lowHz)*index/(V4.count-1)-hz)).toBeLessThan(120);
  expect(s.bars.length).toBe(104);
  expect(Math.max(...s.bars)).toBeGreaterThan(180);
});
it("has a fixed darkness floor and an audio-only brightness envelope",()=>{
  const l=tone(800,3);l.fill(0,0,rate);l.fill(0,2*rate);
  const a=analyze(l);
  expect(a.sample(0).exposure).toBe(V4.darkness);
  expect(a.sample(.5).exposure).toBe(V4.darkness);
  expect(a.sample(.5).bars.every(v=>v===0)).toBe(true);
  expect(a.sample(1.2).exposure).toBeGreaterThan(.6);
  expect(a.sample(2.9).exposure).toBeLessThan(.3);
  expect(a.sample(1.2).exposure).toBeLessThanOrEqual(V4.gainMax);
  const b=v4Analyzer(l.length);
  for(let i=0;i<l.length;i+=1439)b.add(l.subarray(i,i+1439),l.subarray(i,i+1439));
  expect(b.finish().frames).toEqual(a.frames);
});
it("keeps cover free of a timed intro and makes the final frame black",()=>{
  expect(v4Opacity(0,10)).toEqual({cover:1,title:1,clock:0,spectrum:1});
  expect(v4Opacity(3,10)).toEqual({cover:1,title:1,clock:1,spectrum:1});
  expect(v4Opacity(599/60,10)).toEqual({cover:0,title:0,clock:0,spectrum:0});
  expect(v4Opacity(0.1,0.2).cover).toBeGreaterThan(0);
});
it("rejects truncated or excessive input",()=>{
  expect(()=>v4Analyzer(48000).finish()).toThrow("終端");
  expect(()=>v4Analyzer(2**31)).toThrow("メモリ");
});

it("ends on the last frame actually emitted after PCM rounding", () => {
  const black = { cover: 0, title: 0, clock: 0, spectrum: 0 };
  // Less than half a sample beyond exactly 600 frames.
  expect(v4Opacity(599 / 60, 10.0000001)).toEqual(black);
  // One extra PCM sample produces a final partial frame instead.
  const partial = 10 + 1 / rate;
  expect(v4Opacity(599 / 60, partial).cover).toBeGreaterThan(0);
  expect(v4Opacity(10, partial)).toEqual(black);
});

it("agrees with a direct stereo DFT at all bar centers and across PCM partitions", () => {
  const size = 2048;
  const hop = 800;
  const length = 6081;
  const left = new Float32Array(length);
  const right = new Float32Array(length);
  let noise = 123;
  for (let i = 0; i < length; i++) {
    noise = (Math.imul(noise, 1664525) + 1013904223) >>> 0;
    const chirp = 0.13 * Math.sin(2 * Math.PI * (350 * i / rate + 9000 * (i / rate) ** 2));
    left[i] = i < 800 ? 0 : chirp + 0.025 * (noise / 2 ** 32 - 0.5);
    right[i] = i < 800 ? 0 : -chirp * 0.4;
  }
  left[800] = 0.95;
  right[length - 1] = -0.95;

  const hann = Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (size - 1)));
  const coherentGain = hann.reduce((sum, weight) => sum + weight, 0);
  const binCount = Math.ceil(2750 * size / rate) + 1;
  const previous = new Float64Array(104);
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  const features = analyze(left, right);
  for (let frame = 0; frame < Math.ceil(length / hop); frame++) {
    const powers = new Float64Array(binCount);
    for (let k = 1; k < powers.length; k++) {
      let lr = 0, li = 0, rr = 0, ri = 0;
      for (let j = 0; j < size; j++) {
        const sample = frame * hop - size / 2 + j;
        const phase = 2 * Math.PI * k * j / size;
        const l = (left[sample] ?? 0) * hann[j];
        const r = (right[sample] ?? 0) * hann[j];
        lr += l * Math.cos(phase);
        li += l * Math.sin(phase);
        rr += r * Math.cos(phase);
        ri += r * Math.sin(phase);
      }
      powers[k] = 2 * (lr * lr + li * li + rr * rr + ri * ri) / coherentGain ** 2;
    }
    const sample = features.sample(frame / 60);
    for (let bar = 0; bar < 104; bar++) {
      const frequency = 350 + (2750 - 350) * bar / 103;
      const bin = frequency * size / rate;
      const lower = Math.floor(bin);
      const power = powers[lower] + (bin - lower) * (powers[lower + 1] - powers[lower]);
      const target = clamp((10 * Math.log10(Math.max(1e-12, power)) + 62) / 48) ** 1.25;
      const tau = target > previous[bar] ? 0.040 : 0.160;
      previous[bar] = target + (previous[bar] - target) * Math.exp(-1 / (60 * tau));
      expect(sample.bars[bar]).toBe(Math.round(previous[bar] * 255));
    }
  }
  const partitioned = v4Analyzer(length);
  for (let i = 0; i < length; i += 127) {
    partitioned.add(left.subarray(i, i + 127), right.subarray(i, i + 127));
  }
  expect(partitioned.finish().frames).toEqual(features.frames);
  expect(analyze(right, left).frames).toEqual(features.frames);
  expect(analyze(left, right.map((value) => -value)).frames).toEqual(features.frames);
});
