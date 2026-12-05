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
