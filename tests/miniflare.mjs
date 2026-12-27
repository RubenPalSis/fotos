import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {randomBytes} from 'node:crypto';
const require=createRequire(import.meta.url);
const {Miniflare}=require(process.env.MINIFLARE_MODULE||'miniflare');
const mf=new Miniflare({modules:true,scriptPath:resolve('relay/worker.js'),r2Buckets:['BUCKET'],compatibilityDate:'2026-01-01'});
const base='http://localhost/api/'+randomBytes(32).toString('hex'),sender=randomBytes(16).toString('hex'),origin='https://rubenpalsis.github.io',CHUNK=4*1024*1024;
const request=(path,method='GET',body,headers={})=>mf.dispatchFetch(base+path,{method,body,headers:{origin,...headers}});
try{
  assert.equal((await request('','PUT')).status,201);
  const items=[],pieces=[];
  for(let i=0;i<8;i++){const id=randomBytes(16).toString('hex'),meta=randomBytes(68),body=randomBytes(250000+28);items.push({id,sender,size:250000,metaLength:meta.length});pieces.push(meta,body)}
  const h=Buffer.from(JSON.stringify(items)),pre=Buffer.alloc(4);pre.writeUInt32BE(h.length);const batch=Buffer.concat([pre,h,...pieces]);
  const result=await(await request('/batch','POST',batch)).json();assert(result.results.every(f=>f.ok));
  const list=await(await request('/files')).json();assert.equal(list.files.length,8);
  const metas=await(await request('/metadata','POST',JSON.stringify(items.map(x=>x.id)))).json();assert.equal(metas.files.length,8);
  const id=randomBytes(16).toString('hex'),p='/files/'+id,parts=[randomBytes(CHUNK+28),randomBytes(CHUNK+28),randomBytes(28+5)];
  assert.equal((await request(p,'PUT',randomBytes(60),{'X-Size':String(CHUNK*2+5),'X-Sender':sender})).status,201);
  assert.equal((await request(p+'/chunk/2','POST',parts[2])).status,200);
  assert.equal((await request(p+'/complete','POST')).status,409);
  const replies=await Promise.all([0,1].map(i=>request(p+'/chunk/'+i,'POST',parts[i])));assert(replies.every(x=>x.ok));
  assert.equal((await request(p+'/complete','POST')).status,200);
  for(let i=0;i<3;i++)assert.deepEqual(Buffer.from(await(await request(p+'/chunk/'+i)).arrayBuffer()),parts[i]);
  console.log('Worker/Cloudflare R2 local: lote 8, metadatos, fragmentos paralelos, huecos y descarga correcta');
}finally{await mf.dispose()}
