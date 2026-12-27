import {server} from './fixture-server.mjs';
import {randomBytes,webcrypto} from 'node:crypto';
import {performance} from 'node:perf_hooks';
const OLD=process.env.OLD_WORKER;
if(!OLD)throw Error('Indica OLD_WORKER con el módulo anterior a v4');
const previous=(await import(OLD)).default;
const files=Array.from({length:32},(_,i)=>({id:i.toString(16).padStart(32,'0'),data:randomBytes(210*1024)}));
const sender='a'.repeat(32),room='e'.repeat(64),k=await webcrypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt']);
const seal=async bytes=>{const iv=randomBytes(12);return Buffer.concat([iv,Buffer.from(await webcrypto.subtle.encrypt({name:'AES-GCM',iv},k,bytes))])};
async function run(implementation,batched){
  const s=await server({delay:80,implementation});const request=async(p,m,b,h)=>{const r=await fetch(s.url+'/api/'+room+p,{method:m,body:b,headers:h});if(!r.ok)throw Error(await r.text());return r};try{
    await request('','PUT');const t=performance.now();
    if(batched){for(let i=0;i<files.length;i+=16){await Promise.all([files.slice(i,i+8),files.slice(i+8,i+16)].filter(g=>g.length).map(async group=>{const header=[],parts=[];for(const f of group){const meta=await seal(Buffer.from('test')),payload=await seal(f.data);header.push({id:f.id,sender,size:f.data.length,metaLength:meta.length});parts.push(meta,payload)}const h=Buffer.from(JSON.stringify(header)),p=Buffer.alloc(4);p.writeUInt32BE(h.length);await request('/batch','POST',Buffer.concat([p,h,...parts]))}))}}
    else for(const f of files){const p='/files/'+f.id;await request(p,'PUT',await seal(Buffer.from('test')),{'X-Size':f.data.length,'X-Sender':sender});await request(p+'/chunk/0','PUT',await seal(f.data));await request(p+'/complete','POST')}
    const secs=(performance.now()-t)/1000;return {seconds:secs,uploadRequests:s.stats.uploads-1,bytes:s.stats.bytes}
  }finally{await s.close()}
}
console.log('v3',await run(previous,false));console.log('v4',await run(undefined,true));
