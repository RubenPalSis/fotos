/** Synthetic test only. Creates a random isolated room; deletes only its own test objects. */
import {randomBytes,webcrypto,createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const endpoint=process.env.FOTOS_RELAY||'https://fotos-transfer-relay.lonebarn7.chatgpt.site';
const root=endpoint+'/api/'+randomBytes(32).toString('hex'), sender=randomBytes(16).toString('hex'),k=await webcrypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']),ids=[];
const seal=async bytes=>{const iv=randomBytes(12);return Buffer.concat([iv,Buffer.from(await webcrypto.subtle.encrypt({name:'AES-GCM',iv},k,bytes))])};
const open=async b=>Buffer.from(await webcrypto.subtle.decrypt({name:'AES-GCM',iv:b.subarray(0,12)},k,b.subarray(12)));
async function call(p,m='GET',b,h={}){const r=await fetch(root+p,{method:m,body:b,headers:{Origin:'https://rubenpalsis.github.io',...h},signal:AbortSignal.timeout(180000)});if(!r.ok)throw Error('HTTP '+r.status+' '+await r.text());return r}
const hash=b=>createHash('sha256').update(b).digest('hex');
try{
  const health=await(await fetch(endpoint+'/?release=5&t='+Date.now(),{cache:'no-store'})).json();assert.equal(health.version,5);
  await call('','POST');await call('/presence/'+sender,'POST');
  const sample=await readFile(process.env.FOTOS_SMOKE_PHOTO||'/tmp/fotos-fixtures/compressed.jpg');
  const h=[],parts=[];for(let i=0;i<8;i++){const id=randomBytes(16).toString('hex');ids.push(id);const meta=await seal(Buffer.from(JSON.stringify({name:'test-'+i+'.jpg',size:sample.length,type:'image/jpeg'}))),data=await seal(sample);h.push({id,sender,size:sample.length,metaLength:meta.length});parts.push(meta,data)}
  const encoded=Buffer.from(JSON.stringify(h)),prefix=Buffer.alloc(4);prefix.writeUInt32BE(encoded.length);
  const ts=performance.now(),batch=await(await call('/batch','POST',Buffer.concat([prefix,encoded,...parts]))).json();assert(batch.results.every(x=>x.ok));console.log('Producción: 8 fotos en un lote, '+sample.length*8+' bytes, '+((performance.now()-ts)/1000).toFixed(2)+' s');
  const downloaded=await Promise.all(ids.map(async id=>open(Buffer.from(await(await call('/files/'+id+'/chunk/0')).arrayBuffer()))));assert(downloaded.every(b=>hash(b)===hash(sample)));
  const video=await readFile(process.env.FOTOS_SMOKE_VIDEO||'/tmp/fotos-fixtures/video.mp4'),id=randomBytes(16).toString('hex');ids.push(id);const p='/files/'+id,chunk=4*1024*1024,count=Math.ceil(video.length/chunk),start=performance.now();
  await call(p,'PUT',await seal(Buffer.from(JSON.stringify({name:'test.mp4',size:video.length,type:'video/mp4'}))),{'X-Size':String(video.length),'X-Sender':sender});
  for(let i=0;i<count;i+=3)await Promise.all(Array.from({length:Math.min(count-i,3)},(_,n)=>i+n).reverse().map(async j=>call(p+'/chunk/'+j,'POST',await seal(video.subarray(j*chunk,(j+1)*chunk)),{'Content-Type':'text/plain'})));
  await call(p+'/complete','POST');console.log('Producción: vídeo '+video.length+' bytes, '+count+' fragmentos, subida '+((performance.now()-start)/1000).toFixed(2)+' s');
  const digest=createHash('sha256');
  for(let i=0;i<count;i+=3){const group=await Promise.all(Array.from({length:Math.min(count-i,3)},(_,n)=>i+n).map(async j=>open(Buffer.from(await(await call(p+'/chunk/'+j)).arrayBuffer()))));for(const part of group)digest.update(part)}
  assert.equal(digest.digest('hex'),hash(video));console.log('Producción: descarga de vídeo SHA-256 idéntico');
}finally{for(const id of ids){try{await call('/files/'+id,'DELETE')}catch{}}}
