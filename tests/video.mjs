import {chromium} from 'playwright';
import {server} from './fixture-server.mjs';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
const s=await server(),b=await chromium.launch({executablePath:process.env.CHROMIUM,headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--disable-gpu','--autoplay-policy=no-user-gesture-required']});try{
const p=await b.newPage({acceptDownloads:true});await p.goto(s.url);await p.evaluate(()=>{const input=document.createElement('input');input.type='file';input.id='videoTest';document.body.append(input)});await p.locator('#videoTest').setInputFiles((process.env.FOTOS_FIXTURES||'/tmp/fotos-fixtures')+'/compress-video.webm');
const dl=p.waitForEvent('download',{timeout:45000});const result=await p.evaluate(async()=>{const {compressVideo}=await import('/compression.js');const f=document.querySelector('#videoTest').files[0];const t=performance.now();const out=await compressVideo(f,'fast',20*1024);const a=document.createElement('a');a.href=URL.createObjectURL(out);a.download=out.name;a.click();return {before:f.size,after:out.size,elapsed:(performance.now()-t)/1000,compressed:out!==f,type:out.type}});
const file=await dl;const path=await file.path();const probe=JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries','stream=codec_type,width,height,duration:format=duration','-of','json',path],{encoding:'utf8'}));
assert(probe.streams.some(x=>x.codec_type==='video'));assert(probe.streams.some(x=>x.codec_type==='audio'));const packetReport=JSON.parse(execFileSync('ffprobe',['-v','error','-show_packets','-show_entries','packet=pts_time,codec_type','-of','json',path],{encoding:'utf8'}));
const last=Math.max(...packetReport.packets.map(p=>Number(p.pts_time)||0));assert(last>4.5&&last<5.6);
const audioReport=await new Promise((resolve,reject)=>{import('node:child_process').then(({execFile})=>execFile('ffmpeg',['-hide_banner','-i',path,'-vn','-af','volumedetect','-f','null','-'],(e,stdout,stderr)=>e?reject(e):resolve(stderr)))});
const max=Number(audioReport.match(/max_volume: ([\-\d.]+) dB/)?.[1]);assert(Number.isFinite(max)&&max>-40);
console.log(JSON.stringify({result,probe,lastPacketSeconds:last,maxVolumeDb:max}));if(result.compressed)assert(result.after<result.before*.85);
}finally{await b.close();await s.close()}
