import {chromium} from 'playwright';
import {server} from './fixture-server.mjs';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readdir,readFile,stat} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
const fixture=process.env.FOTOS_FIXTURES||'/tmp/fotos-fixtures';
const photos=(await readdir(fixture)).filter(n=>/^photo-\d+\.jpg$/.test(n)).map(n=>join(fixture,n));
assert(photos.length>=20);
const video=join(fixture,'video.mp4');
const s=await server({delay:80});
const browser=await chromium.launch({executablePath:process.env.CHROMIUM||undefined,headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--disable-gpu']});
const errors=[];const a=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,acceptDownloads:true});const b=await browser.newContext({viewport:{width:1280,height:800},acceptDownloads:true});for(const ctx of [a,b])await ctx.addInitScript(()=>{window.showSaveFilePicker=undefined});
const sender=await a.newPage(),receiver=await b.newPage();for(const page of [sender,receiver])page.on('pageerror',e=>errors.push(e.message));
const ready=page=>page.waitForFunction(()=>document.querySelector('#code').textContent.length===19,{},{timeout:20000});
const sent=(n)=>sender.waitForFunction(n=>document.querySelector('#sentCount').textContent===n+' enviados',n,{timeout:180000});
const received=(n)=>receiver.waitForFunction(n=>document.querySelector('#receivedCount').textContent===n+' archivos',n,{timeout:60000});
try{
  await sender.goto(s.url);await ready(sender);const code=(await sender.locator('#code').textContent()).replaceAll('-','');
  await receiver.goto(s.url+'#'+code);await ready(receiver);assert.equal(await sender.locator('input[value=fast]').isChecked(),true);
  assert(await sender.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
  const photoBytes=(await Promise.all(photos.map(async p=>(await stat(p)).size))).reduce((a,b)=>a+b,0);
  const initial=s.stats.paths.length,t=performance.now();await sender.locator('#files').setInputFiles(photos);await sent(photos.length);const seconds=(performance.now()-t)/1000;await received(photos.length);
  const batchRequests=s.stats.paths.slice(initial).filter(([m,p])=>m==='POST'&&p.endsWith('/batch')).length;
  const stored=[...s.bucket.objects.entries()].filter(([k])=>k.includes('/chunks/')).reduce((n,[,v])=>n+v.data.length-28,0);
  assert(batchRequests<=Math.ceil(photos.length/8)+1);assert(stored<=photos.length*450*1024);assert(stored<photoBytes*.20);
  console.log(JSON.stringify({test:'32 fotografías rápidas',files:photos.length,originalBytes:photoBytes,transferredBytes:stored,seconds,batchRequests}));
  const zipPromise=receiver.waitForEvent('download',{timeout:90000});await receiver.locator('#all').click();const zip=await zipPromise;const zipPath=await zip.path();
  const result=execFileSync('python',['-c','import zipfile,sys,json,io; from PIL import Image; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; print(json.dumps([[n,len(z.read(n)),Image.open(io.BytesIO(z.read(n))).size] for n in z.namelist()]))',zipPath],{encoding:'utf8'});const entries=JSON.parse(result);assert.equal(entries.length,photos.length);assert(entries.every(([,bytes,dims])=>bytes<=450*1024&&Math.max(...dims)<=1600));console.log('ZIP descargado y comprobado: '+entries.length+' JPEG válidos');
  // Alta calidad: verify dimensions, compression and distinct resolution.
  await sender.locator('input[value=high]').check();await sender.locator('#files').setInputFiles(photos[0]);await sent(photos.length+1);await received(photos.length+1);
  // Original video, pause one chunk long enough to exhaust retries, reload to restore.
  await sender.locator('input[value=original]').check();let fail=true;s.stats.fail=(m,p)=>fail&&m==='POST'&&p.endsWith('/chunk/1');const start=performance.now();await sender.locator('#files').setInputFiles(video);
  await sender.waitForFunction(()=>!document.querySelector('#recover').classList.contains('hidden'),{},{timeout:60000});
  const oldPaths=s.stats.paths.slice();const videoId=oldPaths.filter(([m,p])=>m==='POST'&&p.endsWith('/chunk/1')).at(-1)[1].split('/').at(-3);
  assert(oldPaths.some(([m,p])=>m==='POST'&&p.endsWith('/'+videoId+'/chunk/0')));
  fail=false;await sender.reload();await ready(sender);await sent(1);await received(photos.length+2);
  const repeated=s.stats.paths.slice(oldPaths.length).filter(([m,p])=>m==='POST'&&p.endsWith('/'+videoId+'/chunk/0')).length;assert.equal(repeated,0);
  const card=receiver.locator('#received .file').filter({hasText:'video.mp4'});const videoDownload=receiver.waitForEvent('download',{timeout:90000});await card.locator('button').click();const receivedVideo=await videoDownload;const hash=b=>createHash('sha256').update(b).digest('hex');assert.equal(hash(await readFile(await receivedVideo.path())),hash(await readFile(video)));
  console.log(JSON.stringify({test:'vídeo original recuperado tras recarga',bytes:(await stat(video)).size,seconds:(performance.now()-start)/1000,repeatedCompletedChunks:repeated,sha256:'idéntico'}));
  // Browser decoder/encoder capabilities and real Canvas modes.
  await sender.evaluate(()=>{const input=document.createElement('input');input.type='file';input.id='qualityTest';document.body.append(input)});await sender.locator('#qualityTest').setInputFiles(photos[0]);
  const modeTest=await sender.evaluate(async()=>{
    const {compressPhoto}=await import('/compression.js');const f=document.querySelector('#qualityTest').files[0];
    const hi=await compressPhoto(f,'high'),orig=await compressPhoto(f,'original');const bitmap=await createImageBitmap(hi);const out={high:hi.size,dimensions:[bitmap.width,bitmap.height],originalSame:orig===f};bitmap.close();return out;
  });
  assert(modeTest.originalSame&&Math.max(...modeTest.dimensions)<=2560&&Math.max(...modeTest.dimensions)>1600);console.log(modeTest);
  assert.deepEqual(errors,[]);
}finally{await browser.close();await s.close()}
