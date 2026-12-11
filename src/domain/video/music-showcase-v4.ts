import type { ShowcaseFeatures } from "./music-showcase-analysis";

/** Approved 10-second V4 reference reconstruction. Do not retune without visual approval. */
export const V4 = {
  count: 104, pitch: 7.04, stroke: 1.65, baseline: 528, minHeight: 2, maxHeight: 29, opacity: 0.86,
  lowHz: 350, highHz: 2750, attackMs: 40, releaseMs: 160,
  activityAttackMs: 50, activityReleaseMs: 180,
  darkness: 0.2009919667, gainMax: 1.12, gainK: 0.36641801, gainExponent: 0.88840365,
  glowBase: 0.022, glowDelta: 0.006,
} as const;
const rate = 48000, hop = 800, n = 2048, stride = V4.count + 2;
const clamp = (v: number) => Math.max(0, Math.min(1, v));
const window = Float64Array.from({length:n}, (_,i) => 0.5 - 0.5 * Math.cos(2*Math.PI*i/(n-1)));
const windowGain = window.reduce((a,b)=>a+b,0);
const rev = Uint16Array.from({length:n},(_,i)=>{
  let v=0;
  for(let k=n;k>1;k>>=1,i>>=1) v=(v<<1)|(i&1);
  return v;
});
const cos=Float64Array.from({length:n/2},(_,i)=>Math.cos(-2*Math.PI*i/n));
const sin=Float64Array.from({length:n/2},(_,i)=>Math.sin(-2*Math.PI*i/n));
const bins=Float64Array.from({length:V4.count},(_,i)=>(V4.lowHz+(V4.highHz-V4.lowHz)*i/(V4.count-1))*n/rate);
const coefficient=(ms:number)=>1-Math.exp(-1000/(60*ms));
const barUp=coefficient(V4.attackMs), barDown=coefficient(V4.releaseMs);
const activityUp=coefficient(V4.activityAttackMs),activityDown=coefficient(V4.activityReleaseMs);
export function v4Analyzer(totalSamples:number): {
  add(l:Float32Array,r:Float32Array):void; finish():ShowcaseFeatures;
} {
  const count=Math.ceil(totalSamples/hop);
  if(!Number.isSafeInteger(totalSamples)||totalSamples<1||count*stride>32*1024*1024)
    throw Error("曲紹介の音声解析に必要なメモリを確保できません。範囲を短くしてください。");
  const frames=new Uint8Array(count*stride);
  const left=new Float32Array(n),right=new Float32Array(n);
  const re=new Float64Array(n),im=new Float64Array(n);
  const power=new Float64Array(Math.ceil(bins.at(-1)!)+1);
  const bars=new Float64Array(V4.count);
  let position=0,index=0,activity=0;
  function analyze(){
    for(let i=0;i<n;i++){
      const p=(position+i)%n;
      re[rev[i]]=left[p]*window[i]; im[rev[i]]=right[p]*window[i];
    }
    for(let size=2;size<=n;size*=2){
      const half=size/2,spacing=n/size;
      for(let start=0;start<n;start+=size)for(let j=0;j<half;j++){
        const a=start+j,b=a+half,phase=j*spacing;
        const x=re[b]*cos[phase]-im[b]*sin[phase],y=re[b]*sin[phase]+im[b]*cos[phase];
        re[b]=re[a]-x;im[b]=im[a]-y;re[a]+=x;im[a]+=y;
      }
    }
    for(let k=1;k<power.length;k++){
      const mirror=n-k;
      power[k]=(re[k]**2+im[k]**2+re[mirror]**2+im[mirror]**2)/(windowGain**2);
    }
    const offset=index*stride;
    for(let i=0;i<bars.length;i++){
      const bin=bins[i],lo=Math.floor(bin),fraction=bin-lo;
      const p=power[lo]*(1-fraction)+power[lo+1]*fraction;
      const target=clamp((10*Math.log10(Math.max(1e-12,p))+62)/48)**1.25;
      bars[i]+=(target-bars[i])*(target>bars[i]?barUp:barDown);
      frames[offset+i]=Math.round(bars[i]*255);
    }
    // Non-overlapping 800-sample blocks beginning at the frame PTS, unlike
    // the centered FFT window. The block is already available at analysis time.
    let peak=0,squares=0;
    for(let i=0;i<hop;i++){
      const p=(position+n/2+i)%n;
      const l=left[p],r=right[p];
      peak=Math.max(peak,Math.abs(l),Math.abs(r));squares+=(l*l+r*r)/2;
    }
    const target=0.7*peak+0.3*Math.sqrt(squares/hop);
    activity+=(target-activity)*(target>activity?activityUp:activityDown);
    const normalized=index===0?0:clamp(1-Math.exp(-((activity/V4.gainK)**V4.gainExponent)));
    frames[offset+V4.count]=Math.round(normalized*255);
    frames[offset+V4.count+1]=Math.round(normalized*255);
    index++;
  }
  function push(l:number,r:number){
    left[position%n]=Number.isFinite(l)?l:0;
    right[position%n]=Number.isFinite(r)?r:0;
    position++;
    if(index<count&&position===index*hop+n/2)analyze();
  }
  return {
    add(l,r){
      if(l.length!==r.length||position+l.length>totalSamples)throw Error("音声解析のサンプル範囲が一致しません。");
      for(let i=0;i<l.length;i++)push(l[i],r[i]);
    },
    finish(){
      if(position!==totalSamples)throw Error("音声解析が選択区間の終端に達していません。");
      while(index<count)push(0,0);
      return {frames,sample(seconds){
        const f=Math.max(0,Math.min(count-1,Math.round(seconds*60)))*stride;
        return {bars:frames.subarray(f,f+V4.count),
          exposure:V4.darkness+(V4.gainMax-V4.darkness)*frames[f+V4.count]/255,
          glow:frames[f+V4.count+1]/255};
      }};
    }
  };
}

// Measured V4 end-relative checkpoints, first frame driven by audio only.
// The last displayed frame is black; shortened clips scale the outro.
const tail=[[0,0],[0.5,0.273044],[1,0.770296],[1.4,0.880675],[2,1]] as const;
export function v4Opacity(seconds:number,duration:number){
  // Match the timed encoder: round the audio to whole PCM samples before
  // counting video frames, including any final partial frame.
  const samples = Math.round(duration * rate);
  const last = Math.max(0, (Math.ceil(samples / hop) - 1) / 60);
  const elapsed=Math.max(0,Math.min(last,seconds));
  if(last===0)return {cover:0,title:0,clock:0,spectrum:0};
  const remaining=(last-elapsed)*2/Math.min(2,last);
  const next=tail.findIndex(([t])=>t>remaining);
  const cover=next<0?1:next===0?0:tail[next-1][1]+(tail[next][1]-tail[next-1][1])*(remaining-tail[next-1][0])/(tail[next][0]-tail[next-1][0]);
  const title=clamp(remaining);
  return {cover,title,clock:clamp(elapsed)*title,spectrum:title};
}
