import { test, expect } from "@playwright/test";
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

for (const duration of [0.5, 1, 1.5, 3, 10, 30]) {
  test(`timestamped native recorder preserves ${duration}s source`, async ({ page }, info) => {
    test.setTimeout(100_000);
    const bundle = await build({
      stdin: { resolveDir: resolve("."), contents: `
        import { encodeLocal, recorderType } from "./src/services/video/local-encode";
        const duration = ${duration};
        const rate = 48000;
        const count = Math.round(duration * rate);
        const wav = new ArrayBuffer(44 + count * 4);
        const v = new DataView(wav);
        const str = (offset, value) => [...value].forEach((c,i) => v.setUint8(offset+i,c.charCodeAt(0)));
        str(0,"RIFF"); v.setUint32(4,wav.byteLength-8,true); str(8,"WAVE"); str(12,"fmt ");
        v.setUint32(16,16,true); v.setUint16(20,1,true); v.setUint16(22,2,true);
        v.setUint32(24,rate,true); v.setUint32(28,rate*4,true); v.setUint16(32,4,true);
        v.setUint16(34,16,true); str(36,"data"); v.setUint32(40,count*4,true);
        for(let i=0;i<count;i++) {
          const value=Math.round(20000*Math.sin(2*Math.PI*(i<4800?880:440)*i/rate));
          v.setInt16(44+i*4,value,true); v.setInt16(46+i*4,value,true);
        }
        window.VideoEncoder=undefined;
        const events=[], rawChunks=[];
        const play=HTMLMediaElement.prototype.play;
        HTMLMediaElement.prototype.play=function(...args) {
          events.push({event:"play-call",at:performance.now(),time:this.currentTime});
          return play.apply(this,args).then(value=>{
            events.push({event:"play-resolved",at:performance.now(),time:this.currentTime});
            return value;
          });
        };
        for(const event of ["playing","pause","seeking","seeked"]) document.addEventListener(event,e=>{
          if(e.target instanceof HTMLMediaElement) events.push({event,at:performance.now(),time:e.target.currentTime});
        },true);
        if(typeof MediaRecorder!=="undefined"){
          const start=MediaRecorder.prototype.start;
          MediaRecorder.prototype.start=function(...args){
            events.push({event:"start-call",at:performance.now()});
            this.addEventListener("dataavailable",e=>{if(e.data.size) rawChunks.push(e.data);});
            for(const event of ["start","pause","resume","stop","error"]) this.addEventListener(event,()=>events.push({event:"recorder-"+event,at:performance.now()}));
            return start.apply(this,args);
          };
        }
        window.supported=!!recorderType() && typeof HTMLCanvasElement.prototype.captureStream==="function";
        document.querySelector("button").onclick=async()=>{
          const audio=new AudioContext();
          const url=URL.createObjectURL(new Blob([wav],{type:"audio/wav"}));
          try {
            await audio.resume();
            const result=await encodeLocal({timestamped:true,filename:"native.mp4",width:320,height:180,
              pieces:[{url:async()=>url,start:0,end:duration}],
              draw:(ctx,media,time)=>{ctx.fillStyle="#405080";ctx.fillRect(0,0,320,180);ctx.fillStyle="white";ctx.fillRect(0,0,Math.max(1,time*10),10);}
            },audio,AbortSignal.timeout(70000),false,{processing:0},()=>{});
            window.outcome={ok:true,bytes:[...new Uint8Array(await result.blob.arrayBuffer())],events};
          } catch(error){
            window.rawRecording = new Blob(rawChunks);
            window.outcome={ok:false,error:String(error),events};
          }
          finally{URL.revokeObjectURL(url);await audio.close();}
        };
      ` }, bundle: true, write: false, platform: "browser",
    });
    await page.route("https://native-recorder.test/", route => route.fulfill({contentType:"text/html",body:"<button>Start</button>"}));
    await page.goto("https://native-recorder.test/");
    await page.addScriptTag({content:bundle.outputFiles[0].text});
    test.skip(!(await page.evaluate(() => (window as unknown as {supported:boolean}).supported)), "Native recorder unavailable");
    await page.getByRole("button",{name:"Start"}).click();
    await page.waitForFunction(() => !!(window as unknown as {outcome?:unknown}).outcome, undefined, {timeout:80_000});
    const outcome = await page.evaluate(() => (window as unknown as {outcome:{ok:boolean;bytes?:number[];error?:string;events:unknown[]}}).outcome);
    await info.attach("native-recorder-events",{body:JSON.stringify({duration,ok:outcome.ok,error:outcome.error,events:outcome.events},null,2),contentType:"application/json"});
    if (!outcome.ok) {
      const raw = await page.evaluate(async () => {
        const blob = (window as unknown as { rawRecording?: Blob }).rawRecording;
        return blob?.size ? Array.from(new Uint8Array(await blob.arrayBuffer())) : [];
      });
      if (raw.length) {
        const folder = await mkdtemp(join(tmpdir(), "native-rejected-"));
        try {
          const file = join(folder, "rejected-recording");
          await writeFile(file, Buffer.from(raw));
          const packetInfo = execFileSync("ffprobe", [
            "-v", "error", "-show_streams", "-show_packets", "-of", "json", file,
          ]);
          const pcm = execFileSync("ffmpeg", [
            "-v", "error", "-i", file, "-vn", "-f", "f32le", "pipe:1",
          ], { maxBuffer: 16 * 1024 * 1024 });
          const probe = JSON.parse(packetInfo.toString());
          const audio = probe.streams.find((stream: { codec_type: string }) => stream.codec_type === "audio");
          const samples = pcm.length / (4 * audio.channels);
          await info.attach("rejected-packets", { body: packetInfo, contentType: "application/json" });
          console.log("NATIVE_REJECTED", JSON.stringify({
            duration, samples, rate: audio.sample_rate, codec: audio.codec_name,
            initialPadding: audio.initial_padding,
            streams: probe.streams.map((stream: { duration?: string; nb_frames?: string }) =>
              ({ duration: stream.duration, frames: stream.nb_frames })), events: outcome.events,
          }));
        } catch (error) {
          await info.attach("rejected-recording-probe-error", { body: String(error), contentType: "text/plain" });
        } finally {
          await rm(folder, { recursive: true, force: true });
        }
      }
    }
    expect(outcome.ok,outcome.error).toBe(true);
    const dir=await mkdtemp(join(tmpdir(),"native-recorder-"));
    try {
      const path=join(dir,"output");
      await writeFile(path,Buffer.from(outcome.bytes!));
      const pcm=execFileSync("ffmpeg",["-v","error","-i",path,"-vn","-ac","1","-ar","48000","-f","f32le","pipe:1"],{maxBuffer:16*1024*1024});
      const rms=(start:number,end:number)=>{
        let sum=0,n=0;
        for(let i=Math.round(start*48000);i<Math.min(pcm.length/4,Math.round(end*48000));i++){sum+=pcm.readFloatLE(i*4)**2;n++;}
        return n?Math.sqrt(sum/n):0;
      };
      expect(Math.abs(pcm.length/4/48000-duration)).toBeLessThanOrEqual(0.05);
      expect(rms(0,0.02)).toBeGreaterThan(0.05);
      expect(rms(duration-0.025,duration-0.005)).toBeGreaterThan(0.05);
    } finally {await rm(dir,{recursive:true,force:true});}
  });
}
