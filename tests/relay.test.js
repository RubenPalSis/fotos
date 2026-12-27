import {test} from 'node:test';
import assert from 'node:assert/strict';
import {server} from './fixture-server.mjs';
import {randomBytes} from 'node:crypto';
const room='a'.repeat(64),sender='b'.repeat(32),id='c'.repeat(32),chunk=4*1024*1024;
async function setup(t){const s=await server();t.after(()=>s.close());const call=(path='',method='GET',body,headers={})=>fetch(s.url+'/api/'+room+path,{method,body,headers});assert.equal((await call('','PUT')).status,201);return {s,call}}
test('out-of-order chunks, holes rejected, retry idempotency, exact download',async t=>{
  const {call}=await setup(t),size=chunk*2+16,meta=randomBytes(52),parts=[randomBytes(chunk+28),randomBytes(chunk+28),randomBytes(44)],p='/files/'+id;
  assert.equal((await call(p,'PUT',meta,{'X-Size':size,'X-Sender':sender})).status,201);
  assert.equal((await call(p+'/chunk/2','POST',parts[2])).status,200);
  assert.equal((await call(p+'/complete','POST')).status,409);
  assert.deepEqual((await (await call(p+'/status')).json()).received,[2]);
  assert.equal((await call(p+'/chunk/00','PUT',parts[0])).status,400);
  const responses=await Promise.all([0,1].map(i=>call(p+'/chunk/'+i,'POST',parts[i])));assert(responses.every(r=>r.ok));
  assert.equal((await call(p+'/complete','POST')).status,200);
  assert.equal((await call(p+'/complete','POST')).status,200);
  assert.equal((await call(p+'/chunk/0','POST',parts[0])).status,200);
  assert.equal((await call(p+'/chunk/1','PUT',parts[1])).status,200);
  assert.equal((await (await call(p,'PUT',meta,{'X-Size':size,'X-Sender':sender})).json()).ready,true);
  for(let i=0;i<3;i++)assert.deepEqual(Buffer.from(await(await call(p+'/chunk/'+i)).arrayBuffer()),parts[i]);
});
test('batch files atomic per item, validates structure, duplicate request harmless, batched metadata exact',async t=>{
  const {call}=await setup(t);const pieces=[],items=[];
  for(let i=0;i<8;i++){const size=i?430*1024:0,meta=randomBytes(80),body=randomBytes(size+28);items.push({id:i.toString(16).padStart(32,'0'),sender,size,metaLength:meta.length});pieces.push(meta,body)}
  const h=Buffer.from(JSON.stringify(items)),pre=Buffer.alloc(4);pre.writeUInt32BE(h.length);const body=Buffer.concat([pre,h,...pieces]);
  assert.equal((await call('/batch','POST',body.subarray(0,-1))).status,400);
  assert.equal((await(await call('/files')).json()).files.length,0);
  for(let attempt=0;attempt<2;attempt++){const result=await(await call('/batch','POST',body)).json();assert.equal(result.results.length,8);assert(result.results.every(x=>x.ok))}
  const listed=await(await call('/files')).json();assert.equal(listed.files.length,8);
  const metas=await(await call('/metadata','POST',JSON.stringify(items.map(i=>i.id)))).json();assert.equal(metas.files.length,8);
  for(let i=0;i<8;i++){assert.deepEqual(Buffer.from(metas.files[i].meta,'base64'),pieces[i*2]);if(i)assert.deepEqual(Buffer.from(await(await call('/files/'+items[i].id+'/chunk/0')).arrayBuffer()),pieces[i*2+1])}
});
test('separate rooms cannot retrieve existing object; malformed or oversized data rejected',async t=>{
  const {s,call}=await setup(t);const p='/files/'+id;
  assert.equal((await call(p,'PUT',randomBytes(52),{'X-Size':10,'X-Sender':sender})).status,201);
  assert.equal((await call(p+'/chunk/0','PUT',randomBytes(39))).status,400);
  assert.equal((await fetch(s.url+'/api/'+'d'.repeat(64)+p)).status,404);
});
