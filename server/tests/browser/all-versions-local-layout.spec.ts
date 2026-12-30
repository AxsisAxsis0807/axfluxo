import { expect, test } from "@playwright/test";
import { build } from "esbuild";
import { resolve, join } from "node:path";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { REFERENCE_BACKGROUND } from "../../../src/domain/video/all-versions-reference";

test("All Versions local jobs draw the cover, centered title band and version timer", async ({
  page,
}) => {
  const bundle = await build({
    stdin: {
      resolveDir: resolve("."),
      contents: `
        import { buildLocalJobs } from './src/services/video/local-project';
        window.inspectShort = async () => {
          const canvas = document.createElement('canvas');
          canvas.width = canvas.height = 24;
          const cover = canvas.getContext('2d');
          cover.fillStyle = '#40b080';
          cover.fillRect(0, 0, 24, 24);
          const file = new File([], 'sound.wav');
          const [landscape, short] = await buildLocalJobs({
            mode: 'all-versions', cover: canvas.toDataURL(),
            names: 'KEPT (NORMAL)',
            sources: [{ id: 'audio', file, url: 'unused', start: 0, end: 8, duration: 8, markers: '' }],
            short: { sourceId: 'audio', start: 2, end: 5, title: 'Kept' },
            ranges: [],
          });
          canvas.width = short.width;
          canvas.height = short.height;
          const ctx = canvas.getContext('2d');
          short.draw(ctx, document.createElement('video'), 1);
          const ink = (x,y,w,h) => {
            const data = ctx.getImageData(x,y,w,h).data;
            let count = 0;
            for(let i=0; i < data.length; i+=4)
              if(data[i]>240 && data[i+1]>240 && data[i+2]>240) count++;
            return count;
          };
          const steady = {
            pixels: [419,420,1499,1500].map(y => ctx.getImageData(0,y,1,1).data[1]),
            title: ink(370,1080,340,60),
            timer: ink(470,1310,140,44),
          };
          short.draw(ctx, document.createElement('video'), 0);
          const first = {
            cover: ctx.getImageData(0,420,1,1).data[1],
            title: ink(370,1080,340,60),
            timer: ink(470,1310,140,44),
          };
          short.draw(ctx, document.createElement('video'), 3);
          return {
            ...steady,
            first,
            last: ctx.getImageData(0,420,1,1).data[1],
            fadeOut: short.audioFadeOutSeconds,
            dims: [short.width,short.height],
            trim: [short.pieces[0].start,short.pieces[0].end],
            landscapeTrim: [landscape.pieces[0].start,landscape.pieces[0].end],
            indices: [landscape.recovery.index,short.recovery.index],
          };
        };
        window.inspectMusicShowcase = async () => {
          const artwork = document.createElement("canvas");
          artwork.width = artwork.height = 64;
          const artworkContext = artwork.getContext("2d");
          artworkContext.fillStyle = "#26412f";
          artworkContext.fillRect(0, 0, 64, 64);
          artworkContext.fillStyle = "#eceffb";
          artworkContext.fillRect(28, 15, 8, 8);
          const rate = 48000, count = rate * 4;
          const bytes = new ArrayBuffer(44 + count * 2);
          const header = new DataView(bytes);
          function ascii(offset, value) {
            for (let i = 0; i < value.length; i++) header.setUint8(offset + i, value.charCodeAt(i));
          }
          ascii(0,"RIFF"); header.setUint32(4, count * 2 + 36, true); ascii(8,"WAVE");
          ascii(12,"fmt "); header.setUint32(16, 16, true); header.setUint16(20, 1, true);
          header.setUint16(22, 1, true); header.setUint32(24, rate, true);
          header.setUint32(28, rate * 2, true); header.setUint16(32, 2, true);
          header.setUint16(34, 16, true); ascii(36,"data"); header.setUint32(40,count * 2,true);
          for(let i=rate*1.5;i<count;i++) header.setInt16(44+i*2, 25000 * Math.sin(i * 2 * Math.PI * 330 / rate), true);
          const file = new File([bytes], "fixture.wav", {type:"audio/wav"});
          const [,,shortWide,secondWide] = await buildLocalJobs({
            mode:"all-versions", cover:artwork.toDataURL(),
            names:"MIX (I)\\nMIX (II)",
            sources:[{ id:"one", file,url:"unused",start:0,end:4,duration:4,markers:"2" }],
            short:{sourceId:"one",title:"Mix",start:0,end:4},
            musicShowcase:{version:1,title:"Mix (東京) " + "Very long title ".repeat(12),individual:true},
            ranges:[],
          });
          const [,portrait] = await buildLocalJobs({
            mode:"all-versions", cover:artwork.toDataURL(), names:"Mix",
            sources:[{id:"one",file,url:"unused",start:0,end:4,duration:4,markers:""}],
            short:{sourceId:"one",title:"Mix",start:0,end:4},
            musicShowcase:{version:1,title:"Mix",individual:false},ranges:[],
          });
          const signal = new AbortController().signal;
          const video = document.createElement("video");
          const draw = await portrait.prepareVideo(signal);
          const drawWide = await shortWide.prepareVideo(signal);
          const canvas=document.createElement("canvas");
          canvas.width = portrait.width; canvas.height = portrait.height;
          const ctx = canvas.getContext("2d");
          const pixel = (x,y) => Array.from(ctx.getImageData(x,y,1,1).data);
          const region = (x,y,w,h) => Array.from(ctx.getImageData(x,y,w,h).data);
          draw(ctx,video,1.4);
          const before = region(173,923,734,50);
          draw(ctx,video,2.4);
          const after = region(173,923,734,50);
          const bars = [];
          for(let x=173;x<907;x++) {
            const i=((948-923)*734+(x-173))*4;
            if(after[i]>175&&(x===173||after[i-4]<=175)) bars.push(x);
          }
          const top=pixel(540,419), bottom=pixel(540,1500);
          draw(ctx,video,1.4);
          const repeat=region(173,923,734,50).every((v,i) => v===before[i]);
          canvas.width=shortWide.width; canvas.height=shortWide.height;
          drawWide(ctx,video,0);
          const side0=region(0,0,420,1080);
          drawWide(ctx,video,2);
          const sameSide=region(0,0,420,1080).every((v,i) => v===side0[i]);
          return {top,bottom,repeat,sameSide,bars,
            changes: after.reduce((n,v,i)=>n+(v!==before[i]),0),
            ranges:[shortWide,secondWide].map(j=>j.pieces.map(p=>[p.start,p.end])),
            layouts:[[portrait.width,portrait.height],[shortWide.width,shortWide.height]]};
        };
        window.inspectLayout = async (layout, multiple = false, useCover = true) => {
          const canvas = document.createElement('canvas');
          canvas.width = canvas.height = 32;
          const cover = canvas.getContext('2d');
          cover.fillStyle = '#40b080';
          cover.fillRect(0, 0, 32, 32);
          const file = new File([], 'sound.wav');
          const [job] = await buildLocalJobs({
            mode: 'all-versions', layout, cover: useCover ? canvas.toDataURL() : '',
            names: 'PASA!(NORMAL)\\n日本語 Café',
            sources: multiple ? [
              { file, url: 'unused', start: 1, end: 3, duration: 6, markers: '' },
              { file, url: 'unused', start: 3, end: 5, duration: 6, markers: '' },
            ] : [{ file, url: 'unused', start: 1, end: 5, duration: 6, markers: '3' }],
            ranges: [],
          });
          canvas.width = job.width;
          canvas.height = job.height;
          const ctx = canvas.getContext('2d');
          const video = document.createElement('video');
          function sample(x, y, w, h) {
            const pixels = ctx.getImageData(x, y, w, h).data;
            let white = 0;
            let dark = 0;
            for (let i = 0; i < pixels.length; i += 4) {
              if (pixels[i] > 170 && pixels[i + 1] > 200 && pixels[i + 2] > 170) white++;
              if (pixels[i + 1] < 100) dark++;
            }
            return { white, dark };
          }
          function draw(time) {
            job.draw(ctx, video, time);
            const legacy = layout === 'provisional-v1';
            const side = legacy ? 600 : 1080;
            const left = (job.width - side) / 2;
            const top = legacy ? 130 : 0;
            const radius = side * 32 / 722;
            const corners = [false, true].flatMap((right) =>
              [false, true].map((bottom) => [0.24, 0.36].map((fraction) => {
                const inset = radius * fraction;
                const x = left + (right ? side - inset : inset);
                const y = top + (bottom ? side - inset : inset);
                return ctx.getImageData(Math.floor(x), Math.floor(y), 1, 1).data[1];
              })),
            );
            return {
              cover: ctx.getImageData(530, 300, 1, 1).data[1],
              corners,
              title: sample(660, 500, 600, 80),
              clock: sample(905, 925, 110, 40),
              legacyTitle: sample(660, 872, 600, 98).white,
            };
          }
          if (multiple && job.gapBetweenPiecesSeconds !== 0) throw Error('Unexpected production gap');
          return (multiple ? [0, 1, 2, 2, 3, 4] : [0, 1, 2, 3, 4, 1]).map(draw);
        };
      `,
    },
    bundle: true,
    write: false,
    platform: "browser",
    define: { "process.env.NEXT_PUBLIC_BASE_PATH": '""' },
  });
  const url = "https://axfluxo-local-layout.test";
  await page.route(url + "/", (route) =>
    route.fulfill({ body: "<html></html>", contentType: "text/html" }),
  );
  for (const font of ["Aleo.ttf", "ReferenceClock.ttf"]) {
    await page.route(url + "/fonts/" + font, (route) =>
      route.fulfill({ path: "public/fonts/" + font, contentType: "font/ttf" }),
    );
  }
  await page.route(url + "/" + REFERENCE_BACKGROUND, (route) =>
    route.fulfill({ path: "public/" + REFERENCE_BACKGROUND, contentType: "image/webp" }),
  );
  await page.goto(url);
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  const short = await page.evaluate(() => (window as unknown as {
    inspectShort: () => Promise<{
      dims: number[]; trim: number[]; landscapeTrim: number[];
      indices: number[]; pixels: number[]; title: number; timer: number;
      first: { cover: number; title: number; timer: number };
      last: number; fadeOut: number;
    }>;
  }).inspectShort());
  expect(short.dims).toEqual([1080, 1920]);
  expect(short.trim).toEqual([2, 5]);
  expect(short.landscapeTrim).toEqual([0, 8]);
  expect(short.indices).toEqual([0, 1]);
  expect([short.pixels[0], short.pixels[3]]).toEqual([0, 0]);
  expect(short.pixels[1]).toBe(short.pixels[2]);
  expect(short.pixels[1]).toBeGreaterThan(170);
  expect(short.pixels[1]).toBeLessThan(180);
  expect(short.title).toBeGreaterThan(100);
  expect(short.timer).toBeGreaterThan(60);
  expect(short.first.cover).toBeGreaterThan(40);
  expect(short.first.cover).toBeLessThan(50);
  expect(short.first.title).toBeGreaterThan(100);
  expect(short.first.timer).toBe(0);
  expect(short.last).toBe(0);
  expect(short.fadeOut).toBe(2);

  const showcase = await page.evaluate(() => (window as unknown as {
    inspectMusicShowcase: () => Promise<{
      top: number[]; bottom: number[]; repeat: boolean; sameSide: boolean;
      bars: number[]; changes: number; ranges: number[][][]; layouts: number[][];
    }>;
  }).inspectMusicShowcase());
  expect(showcase.top).toEqual([0, 0, 0, 255]);
  expect(showcase.bottom).toEqual([0, 0, 0, 255]);
  expect(showcase.repeat && showcase.sameSide).toBe(true);
  expect(showcase.changes).toBeGreaterThan(50);
  expect(showcase.bars).toHaveLength(104);
  expect((showcase.bars.at(-1)! - showcase.bars[0]) / 103).toBeCloseTo(7.04, 1);
  expect(showcase.ranges).toEqual([[[0, 2]], [[2, 4]]]);
  expect(showcase.layouts).toEqual([[1080, 1920], [1920, 1080]]);

  type Sample = {
    cover: number;
    corners: [number, number][];
    title: { white: number; dark: number };
    clock: { white: number };
    legacyTitle: number;
  };
  const draw = (layout?: string, multiple = false, useCover = true) =>
    page.evaluate(
      ({ layout: value, multiple, useCover }) =>
        (
          window as unknown as {
            inspectLayout: (layout?: string, multiple?: boolean, useCover?: boolean) => Promise<Sample[]>;
          }
        ).inspectLayout(value, multiple, useCover),
      { layout, multiple, useCover },
    );
  const [start, normal, boundary, slowed, end, seek] = await draw();
  expect(normal.cover).toBeGreaterThan(120);
  const [, fallback] = await draw(undefined, false, false);
  expect(fallback.cover).toBeGreaterThan(0);
  expect(fallback.cover).not.toBe(normal.cover);
  expect(normal.title.white).toBeGreaterThan(100);
  expect(normal.title.dark).toBeGreaterThan(100);
  expect(normal.clock.white).toBeGreaterThan(40);
  expect(slowed.title.white).toBeGreaterThan(100);
  expect(slowed.clock).toEqual(normal.clock);
  for (const frame of [start, boundary, end]) {
    expect(frame.cover).toBe(normal.cover);
    expect(frame.title.white).toBe(0);
    expect(frame.clock.white).toBe(0);
  }
  expect(seek).toEqual(normal);
  const [, legacy] = await draw("provisional-v1");
  for (const frame of [normal, legacy]) {
    expect(frame.corners).toHaveLength(4);
    for (const [outside, inside] of frame.corners) {
      expect(outside).toBeLessThan(176);
      expect(inside).toBe(176);
    }
  }
  expect(legacy.cover).toBeLessThan(normal.cover);
  expect(legacy.title.white).toBe(0);
  expect(legacy.legacyTitle).toBeGreaterThan(100);
  const [, before, gapStart, gapMiddle, after, final] = await draw(undefined, true);
  for (const frame of [gapStart, gapMiddle, final]) {
    expect(frame.cover).toBe(before.cover);
    expect(frame.title.white).toBe(0);
    expect(frame.clock.white).toBe(0);
  }
  expect(after.title.white).toBeGreaterThan(100);
  expect(after.clock).toEqual(before.clock);
  const [, legacyBefore, legacyGapStart, legacyGapMiddle, legacyAfter, legacyFinal] = await draw("provisional-v1", true);
  for (const frame of [legacyGapStart, legacyGapMiddle, legacyFinal])
    expect(frame.legacyTitle).toBe(0);
  expect(legacyBefore.legacyTitle).toBeGreaterThan(100);
  expect(legacyAfter.legacyTitle).toBeGreaterThan(100);
});

test("V4 loads both bundled Arimo weights from the Pages base path", async ({ page }) => {
  const { outputFiles: [bundle] } = await build({
    stdin: {
      resolveDir: resolve("."),
      contents: `
        import { musicShowcase } from './src/services/video/music-showcase';
        window.inspectV4Font = async () => {
          const artwork = document.createElement('canvas');
          artwork.width = artwork.height = 1;
          const cover = new Image();
          cover.src = artwork.toDataURL();
          await cover.decode();
          await musicShowcase(cover, "BROS SUCH A DIGGER FUNK", false, true);
          return Array.from(document.fonts)
            .filter(face => face.family.replaceAll('"', '') === "AxFluxo Arimo")
            .map(face => [face.weight, face.status])
            .sort();
        };
      `,
    },
    bundle: true,
    write: false,
    define: { "process.env.NEXT_PUBLIC_BASE_PATH": '"/axfluxo"' },
  });

  const requests: string[] = [];
  await page.route("https://fonts.test/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    const font = /^\/axfluxo\/fonts\/(arimo-latin-(400|700)-normal\.woff2)$/.exec(path);
    if (font) {
      requests.push(font[2]);
      return route.fulfill({ path: resolve("public/fonts", font[1]), contentType: "font/woff2" });
    }
    return path === "/axfluxo/"
      ? route.fulfill({ contentType: "text/html", body: "<!doctype html><body></body>" })
      : route.abort();
  });
  await page.goto("https://fonts.test/axfluxo/");
  await page.addScriptTag({ content: bundle.text });
  const fonts = await page.evaluate(() =>
    (window as unknown as { inspectV4Font: () => Promise<string[][]> }).inspectV4Font(),
  );
  expect(fonts).toEqual([["400", "loaded"], ["700", "loaded"]]);
  expect(requests.sort()).toEqual(["400", "700"]);
});

test("deferred V4 preparation fails closed and retries the same job after Arimo is restored", async ({ page }) => {
  test.setTimeout(300_000);
  const { outputFiles: [bundle] } = await build({
    stdin: {
      resolveDir: resolve("."),
      contents: `
        import { deferredV4Showcase, musicShowcase } from './src/services/video/music-showcase';
        import { ExportQueue } from './src/services/video/export-queue';
        import { buildLocalJobs } from './src/services/video/local-project';
        import { encodeLocal, usesTimedLocalEncoding } from './src/services/video/local-encode';
        let job, source, cover;
        const wav = (channels, seconds=1) => {
          const rate = 48000, count = rate*seconds, length = count*channels*2;
          const bytes = new ArrayBuffer(44+length), h = new DataView(bytes);
          const ascii=(offset,value)=>{for(let i=0;i<value.length;i++)h.setUint8(offset+i,value.charCodeAt(i));};
          ascii(0,'RIFF'); h.setUint32(4,length+36,true); ascii(8,'WAVE');
          ascii(12,'fmt '); h.setUint32(16,16,true); h.setUint16(20,1,true); h.setUint16(22,channels,true);
          h.setUint32(24,rate,true); h.setUint32(28,rate*channels*2,true); h.setUint16(32,channels*2,true); h.setUint16(34,16,true);
          ascii(36,'data'); h.setUint32(40,length,true);
          for(let i=0;i<count;i++)for(let c=0;c<channels;c++)h.setInt16(44+(i*channels+c)*2,20000*Math.sin(i*2*Math.PI*(660+c*110)/rate),true);
          return new File([bytes], 'fixture.wav', {type:'audio/wav'});
        };
        const title = "BROS SUCH A DIGGER FUNK";
        window.reserveV4 = async () => {
          const art = document.createElement("canvas");
          art.width = art.height = 32;
          const ctx = art.getContext("2d");
          ctx.fillStyle = "#c08040";
          ctx.fillRect(0,0,32,32);
          cover = new Image();
          cover.src = art.toDataURL();
          await cover.decode();
          const rate = 48000, count = rate;
          const bytes = new ArrayBuffer(44 + count * 2);
          const h = new DataView(bytes);
          const ascii = (offset, value) => {
            for (let i=0;i<value.length;i++) h.setUint8(offset+i,value.charCodeAt(i));
          };
          ascii(0,"RIFF"); h.setUint32(4,count*2+36,true); ascii(8,"WAVE");
          ascii(12,"fmt "); h.setUint32(16,16,true); h.setUint16(20,1,true);
          h.setUint16(22,1,true); h.setUint32(24,rate,true);
          h.setUint32(28,rate*2,true); h.setUint16(32,2,true); h.setUint16(34,16,true);
          ascii(36,"data"); h.setUint32(40,count*2,true);
          for(let i=0;i<count;i++) h.setInt16(44+i*2,20000*Math.sin(i*2*Math.PI*660/rate),true);
          source = {id:"one",file:new File([bytes],"fixture.wav",{type:"audio/wav"}),url:"unused",start:0,end:1,duration:1,markers:""};
          job = deferredV4Showcase(cover,title,false)(source,0,1,"portrait","V4.mp4");
          return [job.width,job.height,job.audioFadeOutSeconds,job.requireTimedMp4];
        };
        window.encodeThreeLayouts = async () => {
          const jobs = await buildLocalJobs({
            mode: "all-versions", cover: cover.src, names: "Integration", ranges: [],
            sources: [{ ...source, file: wav(2) }],
            short: { sourceId: source.id, title: "Integration", start: 0, end: 1 },
            musicShowcase: { version: 2, title, individual: true },
          });
          const links = [];
          for (const [index, candidate] of jobs.entries()) {
            const signal = AbortSignal.timeout(60000);
            const result = await encodeLocal(candidate, undefined, signal, false,
              { processing: 0 }, () => {}, undefined, 512 * 1024 * 1024);
            const link = document.createElement("a");
            link.href = URL.createObjectURL(result.blob);
            link.download = "layout-" + index + ".mp4";
            link.textContent = link.download;
            document.body.append(link);
            links.push({ name: link.download, opfs: !!result.opfs });
          }
          return links;
        };
        window.startFontWaiters = () => {
          const other = deferredV4Showcase(cover,title,false)(source,0,1,"portrait","other.mp4");
          const controls = [new AbortController(),new AbortController(),new AbortController()];
          const states = ["pending","pending","pending"];
          [job,job,other].forEach((candidate,i) => {
            void candidate.prepareVideo(controls[i].signal).then(
              () => {states[i]="success";},
              e => {states[i]=e.message;}
            );
          });
          window.fontWaiterStates = () => [...states];
          window.cancelFirstFontWaiters = () => {
            controls[0].abort(Error("first cancelled"));
            controls[1].abort(Error("second cancelled"));
          };
          window.retryAfterLastFontCancel = async () => {
            controls[2].abort(Error("last cancelled"));
            // No await or timer between last abort and retry.
            await other.prepareVideo(new AbortController().signal);
            return [...states];
          };
        };
        window.startPcmAudit = async () => {
          const [fullMix] = await buildLocalJobs({mode:'all-versions',cover:cover.src,names:'Recovery',ranges:[],sources:[{...source,file:wav(2)}]});
          const real = usesTimedLocalEncoding(fullMix);
          const original = OfflineAudioContext.prototype.startRendering;
          let release, calls = 0;
          const native = [];
          const gate = new Promise(resolve => { release = resolve; });
          OfflineAudioContext.prototype.startRendering = function() {
            calls++;
            const task = gate.then(() => original.call(this));
            native.push(task);
            return task;
          };
          const factory = deferredV4Showcase(cover,title,false);
          const stalledJob = factory(source,0,1,"portrait","stalled.mp4");
          const following = {...fullMix, filename:"following.mp4"};
          const queue = new ExportQueue(async (job,signal,rest,update) => {
            if (job.filename === 'stalled.mp4') {
              await job.prepareVideo(signal);
              throw Error('Stalled analysis unexpectedly completed');
            }
            if (real) return encodeLocal(job,undefined,signal,rest,{processing:0},()=>{},p=>update(p,'encoding'));
            // Explicit queue-only control for platforms without timed encoding.
            signal.throwIfAborted();
            return {filename:job.filename,blob:new Blob(["queue-only control"])};
          });
          const ids = queue.enqueue([stalledJob,following],false);
          window.pcmAuditState = () => ({
            calls, real, entries:queue.getSnapshot().entries.map(e=>[e.state,e.error]),
          });
          window.downloadPcmAudit = () => {
            const blob = queue.getSnapshot().entries[1].result?.blob;
            if (!real || !blob || blob.type !== 'video/mp4') throw Error('Real MP4 was not produced');
            const url=URL.createObjectURL(blob), a=document.createElement('a');
            a.href=url; a.download='following.mp4'; document.body.append(a); a.click(); a.remove();
            setTimeout(()=>URL.revokeObjectURL(url),1000);
          };
          window.cancelPcmAudit = () => queue.cancel(ids[0]);
          window.releasePcmAudit = async () => {
            OfflineAudioContext.prototype.startRendering = original;
            release();
            await Promise.allSettled(native);
            await new Promise(resolve=>setTimeout(resolve,0));
          };
        };
        window.repeatCancelledPcm = async () => {
          const original=OfflineAudioContext.prototype.startRendering;
          const gates=[];
          const native=[];
          OfflineAudioContext.prototype.startRendering=function(){
            let release;
            const gate=new Promise(resolve=>{release=resolve;});
            gates.push(release);
            const task=gate.then(()=>original.call(this));
            native.push(task);
            return task;
          };
          const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
          const make=()=>deferredV4Showcase(cover,title,false)(source,0,1,'portrait','repeat.mp4');
          const errors=[];
          try {
            for(let i=0;i<2;i++){
              const control=new AbortController();
              const result=make().prepareVideo(control.signal).then(()=> 'unexpected success',e=>e.message);
              const deadline=Date.now()+10000;
              while(gates.length<i+1 && Date.now()<deadline)await wait(25);
              if(gates.length!==i+1)throw Error('Native stall not reached');
              control.abort(Error('repeat cancelled'));
              errors.push(await result);
            }
            const blocked=await make().prepareVideo(new AbortController().signal).then(()=> 'unexpected success',e=>e.message);
            const count=gates.length;
            OfflineAudioContext.prototype.startRendering=original;
            gates.forEach(release=>release());
            await Promise.allSettled(native);
            const deadline=Date.now()+10000;
            let recovered=false;
            while(Date.now()<deadline){
              try{await make().prepareVideo(new AbortController().signal);recovered=true;break;}
              catch(e){if(!String(e.message).includes('まだ終了していません'))throw e;await wait(25);}
            }
            return {errors,blocked,count,recovered};
          }finally{
            OfflineAudioContext.prototype.startRendering=original;
            gates.forEach(release=>release());
          }
        };
        window.longPcmAudit = async () => {
          const original=OfflineAudioContext.prototype.startRendering;
          let calls=0;
          OfflineAudioContext.prototype.startRendering=function(){
            calls++;
            return new Promise(resolve=>setTimeout(resolve,11000)).then(()=>original.call(this));
          };
          try {
            const started=performance.now();
            const fresh=deferredV4Showcase(cover,title,false)({...source,file:wav(1,3),end:3,duration:3},0,3,'portrait','long.mp4');
            await fresh.prepareVideo(new AbortController().signal);
            return {calls,elapsed:performance.now()-started};
          }finally{OfflineAudioContext.prototype.startRendering=original;}
        };
        window.startLateCanvasAudit = () => {
          const originalLoad = document.fonts.load;
          const originalContext = HTMLCanvasElement.prototype.getContext;
          let release, calls = 0, contexts = 0;
          const gate = new Promise(resolve => { release = resolve; });
          document.fonts.load = function(...args) {
            calls++;
            return gate.then(()=>originalLoad.apply(this,args));
          };
          HTMLCanvasElement.prototype.getContext = function(...args) {
            contexts++;
            return originalContext.apply(this,args);
          };
          const fresh = deferredV4Showcase(cover,title,false)(source,0,1,"portrait","late.mp4");
          let failure = "";
          void fresh.prepareVideo(new AbortController().signal).catch(e=>{failure=e.message;});
          window.lateCanvasState = () => ({calls,contexts,failure});
          window.releaseLateCanvas = () => {
            document.fonts.load=originalLoad;
            release();
          };
          window.restoreCanvasAudit = () => { HTMLCanvasElement.prototype.getContext=originalContext; };
        };
        window.prepareV4 = async () => {
          const signal = new AbortController().signal;
          const draw = await job.prepareVideo(signal);
          const eager = (await musicShowcase(cover,title,false,true))(source,0,1,"portrait","V4.mp4");
          const expected = await eager.prepareVideo(signal);
          const canvas = document.createElement("canvas");
          canvas.width=job.width;canvas.height=job.height;
          const ctx=canvas.getContext("2d");
          const media=document.createElement("video");
          draw(ctx,media,0.25);
          const before=ctx.getImageData(0,0,canvas.width,canvas.height).data;
          expected(ctx,media,0.25);
          const after=ctx.getImageData(0,0,canvas.width,canvas.height).data;
          return {
            identical: before.every((value,i)=>value===after[i]),
            fonts: Array.from(document.fonts).filter(f=>f.family.replaceAll('"','')==="AxFluxo Arimo").map(f=>[f.weight,f.status]).sort(),
          };
        };
      `,
    },
    bundle: true,
    write: false,
    define: { "process.env.NEXT_PUBLIC_BASE_PATH": '"/axfluxo"' },
  });
  let available = false;
  let stalled = false;
  let stalledRoutes = 0, releasedRoutes = 0;
  let releaseStall!: () => void;
  const stallGate = new Promise<void>(resolve => { releaseStall = resolve; });
  const requests: string[] = [];
  await page.route("https://deferred-fonts.test/**", async route => {
    const path = new URL(route.request().url()).pathname;
    const referenceFont = /^\/axfluxo\/fonts\/(Aleo\.ttf|ReferenceClock\.ttf)$/.exec(path);
    if (referenceFont) return route.fulfill({path:resolve("public/fonts",referenceFont[1]),contentType:"font/ttf"});
    const font = /^\/axfluxo\/fonts\/(arimo-latin-(400|700)-normal\.woff2)$/.exec(path);
    if (font) {
      requests.push(font[2]);
      if (stalled) {
        stalledRoutes++;
        await stallGate;
        try {
          await route.fulfill({path:resolve("public/fonts",font[1]),contentType:"font/woff2"});
        } catch {
          // The browser may already have cancelled this old request.
        } finally {
          releasedRoutes++;
        }
        return;
      }
      return available
        ? route.fulfill({ path: resolve("public/fonts", font[1]), contentType: "font/woff2" })
        : route.abort();
    }
    return path === "/axfluxo/"
      ? route.fulfill({ contentType: "text/html", body: "<!doctype html><body></body>" })
      : route.abort();
  });
  await page.goto("https://deferred-fonts.test/axfluxo/");
  await page.addScriptTag({ content: bundle.text });
  expect(await page.evaluate(() => (window as unknown as {reserveV4: () => Promise<unknown[]>}).reserveV4())).toEqual([1080,1920,1,true]);
  expect(requests).toHaveLength(0);
  const prepare = () => page.evaluate(() => (window as unknown as {prepareV4: () => Promise<{identical: boolean; fonts: string[][]}>}).prepareV4());
  await expect(prepare()).rejects.toThrow(/V4の描画素材または指定フォント/);
  expect(requests.length).toBeGreaterThan(0);
  stalled = true;
  const beforeStall = requests.length;
  try {
    const started = Date.now();
    await expect(prepare()).rejects.toThrow(/V4の描画素材または指定フォント/);
    expect(Date.now() - started).toBeLessThan(25_000);
    expect(requests.slice(beforeStall).sort()).toEqual(["400","700"]);
    // Three waiters share two font requests across two independent factories.
    const beforeShared = requests.length;
    await page.evaluate(() => (window as unknown as {startFontWaiters:()=>void}).startFontWaiters());
    await expect.poll(() => requests.length).toBe(beforeShared+2);
    const states = () => page.evaluate(() => (window as unknown as {fontWaiterStates:()=>string[]}).fontWaiterStates());
    await page.evaluate(() => (window as unknown as {cancelFirstFontWaiters:()=>void}).cancelFirstFontWaiters());
    await expect.poll(states).toEqual(["first cancelled","second cancelled","pending"]);
    expect(requests.length).toBe(beforeShared+2);
    // Cancel the last waiter and retry in the same JS turn, while old routes remain stalled.
    stalled = false;
    available = true;
    const beforeRetry = requests.length;
    const cancelled = await page.evaluate(() => (window as unknown as {retryAfterLastFontCancel:()=>Promise<string[]>}).retryAfterLastFontCancel());
    expect(cancelled).toEqual(["first cancelled","second cancelled","last cancelled"]);
    expect(requests.slice(beforeRetry).sort()).toEqual(["400","700"]);
    const result = await prepare();
    expect(result.fonts).toEqual([["400","loaded"],["700","loaded"]]);
    expect(result.identical).toBe(true);
  } finally {
    stalled = false;
    releaseStall();
  }
  // Old responses may arrive after the new fonts are registered. They must
  // not add duplicate faces or invalidate the successful preparation.
  expect(stalledRoutes).toBe(4);
  await expect.poll(() => releasedRoutes).toBe(stalledRoutes);
  const afterLateResponse = await prepare();
  expect(afterLateResponse.fonts).toEqual([["400","loaded"],["700","loaded"]]);
  expect(afterLateResponse.identical).toBe(true);

  const layouts = await page.evaluate(() => (window as unknown as {
    encodeThreeLayouts(): Promise<{ name: string; opfs: boolean }[]>;
  }).encodeThreeLayouts());
  expect(layouts).toHaveLength(3);
  const files = await mkdtemp(join(tmpdir(), "ax-layout-mp4-"));
  try {
    for (const [index, { name, opfs }] of layouts.entries()) {
      const pending = page.waitForEvent("download");
      await page.getByRole("link", { name }).click();
      const path = join(files, name);
      await (await pending).saveAs(path);
      const probe = JSON.parse(execFileSync("ffprobe", [
        "-v", "error", "-show_streams", "-count_frames", "-of", "json", path,
      ], { encoding: "utf8" }));
      const video = probe.streams.find((track: { codec_type: string }) => track.codec_type === "video");
      const audio = probe.streams.find((track: { codec_type: string }) => track.codec_type === "audio");
      expect(video).toMatchObject({
        width: index === 1 ? 1080 : 1920,
        height: index === 1 ? 1920 : 1080,
        nb_read_frames: "60",
      });
      expect(audio).toMatchObject({ sample_rate: "48000", channels: 2 });
      expect(Number(video.duration)).toBeCloseTo(1, 3);
      expect(Number(audio.duration)).toBeCloseTo(1, 3);
      execFileSync("ffmpeg", ["-v", "error", "-xerror", "-i", path, "-f", "null", "-"]);
      console.log("LAYOUT_OUTPUT", JSON.stringify({ index, opfs, video: video.codec_name, audio: audio.codec_name }));
    }
  } finally {
    await rm(files, { recursive: true, force: true });
  }

  const pcm = () => page.evaluate(() => (window as unknown as {
    pcmAuditState: () => {calls:number;real:boolean;entries:[string,string?][]};
  }).pcmAuditState());
  const startPcm = () => page.evaluate(() => (window as unknown as {startPcmAudit:()=>Promise<void>}).startPcmAudit());
  const releasePcm = () => page.evaluate(() => (window as unknown as {releasePcmAudit:()=>Promise<void>}).releasePcmAudit());
  const checkFollowing = async () => {
    const state = await pcm();
    if (test.info().project.name === "chromium") expect(state.real).toBe(true);
    if (!state.real) {
      console.log("PCM recovery: queue-only control; this platform lacks timed WebCodecs");
      return;
    }
    const directory = await mkdtemp(join(tmpdir(),"ax-pcm-recovery-"));
    try {
      const pending = page.waitForEvent("download");
      await page.evaluate(() => (window as unknown as {downloadPcmAudit:()=>void}).downloadPcmAudit());
      const path = join(directory,"following.mp4");
      await (await pending).saveAs(path);
      const probe = JSON.parse(execFileSync("ffprobe",["-v","error","-show_streams","-count_frames","-of","json",path],{encoding:"utf8"})) as {streams:{codec_type:string;width?:number;height?:number;nb_read_frames?:string;duration?:string}[]};
      const video = probe.streams.find(x=>x.codec_type==="video");
      const audio = probe.streams.find(x=>x.codec_type==="audio");
      expect(video).toMatchObject({width:1920,height:1080,nb_read_frames:"60"});
      expect(audio).toBeDefined();
      expect(Number(video?.duration)).toBeCloseTo(1,3);
      expect(Number(audio?.duration)).toBeCloseTo(1,3);
      execFileSync("ffmpeg",["-v","error","-xerror","-i",path,"-map","0:v:0","-map","0:a:0","-f","null","-"]);
      console.log("PCM recovery: real 1080p60 MP4 decoded completely");
    } finally { await rm(directory,{recursive:true,force:true}); }
  };
  await startPcm();
  try {
    await expect.poll(async () => (await pcm()).calls).toBeGreaterThan(0);
    await page.evaluate(() => (window as unknown as {cancelPcmAudit:()=>void}).cancelPcmAudit());
    await expect.poll(async () => (await pcm()).entries.map(e=>e[0]),{timeout:60_000}).toEqual(["cancelled","completed"]);
    await checkFollowing();
  } finally { await releasePcm(); }

  await startPcm();
  try {
    await expect.poll(async () => (await pcm()).calls).toBeGreaterThan(0);
    await expect.poll(async () => (await pcm()).entries.map(e=>e[0]), {timeout:90_000}).toEqual(["failed","completed"]);
    expect((await pcm()).entries[0][1]).toContain("PCM解析がタイムアウト");
    await checkFollowing();
  } finally { await releasePcm(); }

  const repeated = await page.evaluate(() => (window as unknown as {repeatCancelledPcm:()=>Promise<{errors:string[];blocked:string;count:number;recovered:boolean}>}).repeatCancelledPcm());
  expect(repeated.errors).toEqual(["repeat cancelled","repeat cancelled"]);
  expect(repeated.blocked).toContain("まだ終了していません");
  expect(repeated.count).toBe(2);
  expect(repeated.recovered).toBe(true);
  const long = await page.evaluate(() => (window as unknown as {longPcmAudit:()=>Promise<{calls:number;elapsed:number}>}).longPcmAudit());
  expect(long.calls).toBe(3);
  expect(long.elapsed).toBeGreaterThan(30_000);
  console.log("PCM recovery: healthy analysis with progress completed after 30 seconds");

  const canvas = () => page.evaluate(() => (window as unknown as {
    lateCanvasState: () => {calls:number;contexts:number;failure:string};
  }).lateCanvasState());
  await page.evaluate(() => (window as unknown as {startLateCanvasAudit:()=>void}).startLateCanvasAudit());
  try {
    await expect.poll(async () => (await canvas()).calls).toBeGreaterThan(0);
    await expect.poll(async () => (await canvas()).failure,{timeout:40_000}).toContain("V4の描画素材または指定フォント");
    const before = (await canvas()).contexts;
    await page.evaluate(() => (window as unknown as {releaseLateCanvas:()=>void}).releaseLateCanvas());
    await page.waitForTimeout(500);
    expect((await canvas()).contexts).toBe(before);
  } finally {
    await page.evaluate(() => {
      const w = window as unknown as {releaseLateCanvas:()=>void;restoreCanvasAudit:()=>void};
      w.releaseLateCanvas(); w.restoreCanvasAudit();
    });
  }
});


for (const withCover of [false, true]) test(`reference fonts share one stalled load, detach 100 cancelled previews and allocate artwork only after fonts${withCover ? " with decoded cover images" : ""}`, async ({ page }) => {
  test.setTimeout(60_000);
  const bundle = await build({
    stdin: {
      resolveDir: resolve("."),
      contents: `
        import { buildLocalJobs } from './src/services/video/local-project';
        const original = document.createElement.bind(document);
        const canvases = [];
        document.createElement = (tag, options) => {
          const element = original(tag, options);
          if (tag.toLowerCase() === 'canvas') canvases.push(element);
          return element;
        };
        const project = {
          mode:'all-versions', cover:'', names:'Reference',
          ranges:[], sources:[{id:'one',file:new File([], 'sound.wav'),
            url:'unused',start:0,end:2,duration:2,markers:''}],
        };
        let reservation, state;
        window.startReferenceBurst = async (withCover) => {
          state = 'pending';
          if (withCover) project.cover = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/Yp8AAAAASUVORK5CYII=';
          let loaded = 0;
          let allLoaded;
          const decoded = new Promise(resolve => { allLoaded = resolve; });
          const descriptor = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
          if (withCover) Object.defineProperty(HTMLImageElement.prototype, 'src', {
            ...descriptor,
            set(value) {
              if (value === project.cover && this.onload) {
                const onload = this.onload;
                this.onload = event => {
                  onload.call(this, event);
                  if (++loaded === 101) allLoaded();
                };
              }
              descriptor.set.call(this, value);
            },
          });
          reservation = buildLocalJobs(project).then(
            jobs => { state = 'ready'; return jobs; },
            error => { state = error.message; return []; },
          );
          const waits = [];
          const controls = [];
          for (let i=0;i<100;i++) {
            const control = new AbortController();
            waits.push(buildLocalJobs(project, control.signal).then(
              () => 'unexpected success', error => error.name,
            ));
            controls.push(control);
            if (!withCover) control.abort();
          }
          try {
            if (withCover) await decoded;
            for (const control of controls) control.abort();
            const cancelled = await Promise.all(waits);
            return {cancelled:cancelled.filter(x=>x==='AbortError').length, canvases:canvases.length, state, loaded};
          } finally {
            Object.defineProperty(HTMLImageElement.prototype, 'src', descriptor);
          }
        };
        window.referenceState = () => ({state,canvases:canvases.length});
        const withCoverScratch = () => project.cover ? canvases.filter(c=>c.width===0 && c.height===0).length : 0;
        window.finishReferenceReservation = async () => {
          const jobs = await reservation;
          const job = jobs[0];
          if (!job) return {state,canvases:canvases.length};
          const canvas = original('canvas');
          canvas.width=job.width; canvas.height=job.height;
          const ctx=canvas.getContext('2d');
          job.draw(ctx,original('video'),1);
          return {state,canvases:canvases.length, scratchReleased:withCoverScratch(), dimensions:[job.width,job.height],
            fonts:Array.from(document.fonts).filter(f=>['AxFluxoAleo','AxFluxoClock'].includes(f.family.replaceAll('"',''))).length};
        };
      `,
    },
    bundle:true,write:false,platform:"browser",
    define:{"process.env.NEXT_PUBLIC_BASE_PATH":'""'},
  });
  const url = "https://reference-font-burst.test";
  let hold = true, requests = 0;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route(url + "/**", async route => {
    const path = new URL(route.request().url()).pathname;
    const font = path.split("/").at(-1);
    if (font && path === "/fonts/" + font && ["Aleo.ttf","ReferenceClock.ttf"].includes(font)) {
      requests++;
      if (hold) await gate;
      return route.fulfill({path:resolve("public/fonts",font),contentType:"font/ttf"});
    }
    if (path === "/" + REFERENCE_BACKGROUND)
      return route.fulfill({path:"public/" + REFERENCE_BACKGROUND,contentType:"image/webp"});
    return route.fulfill({contentType:"text/html",body:"<html></html>"});
  });
  await page.goto(url);
  await page.addScriptTag({content:bundle.outputFiles[0].text});
  try {
    const burst = await page.evaluate(cover => (window as unknown as {
      startReferenceBurst:(cover:boolean)=>Promise<unknown>;
    }).startReferenceBurst(cover), withCover);
    expect(burst).toEqual({cancelled:100,canvases:0,state:"pending",loaded:withCover ? 101 : 0});
    await expect.poll(()=>requests).toBe(2);
    expect(await page.evaluate(()=>(window as unknown as {
      referenceState:()=>unknown;
    }).referenceState())).toEqual({state:"pending",canvases:0});
  } finally {
    hold=false;
    release();
  }
  expect(await page.evaluate(()=>(window as unknown as {
    finishReferenceReservation:()=>Promise<unknown>;
  }).finishReferenceReservation())).toEqual({
    state:"ready",canvases:withCover ? 3 : 2,scratchReleased:withCover ? 1 : 0,dimensions:[1920,1080],fonts:2,
  });
  expect(requests).toBe(2);
});
