import http from 'node:http';
import fs from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import worker from '../relay/worker.js';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
export const ORIGIN='https://rubenpalsis.github.io';
// Local R2 contract implementation for exercising the actual Worker over HTTP.
// Store byte arrays, record request counts, allow controlled transient failures.
export class Bucket {
  objects=new Map();
  async put(key,value,opts={}){const data=value instanceof ReadableStream?new Uint8Array(await new Response(value).arrayBuffer()):typeof value==='string'?new TextEncoder().encode(value):new Uint8Array(value);this.objects.set(key,{data,customMetadata:opts.customMetadata||{}})}
  async head(key){const v=this.objects.get(key);return v?{key,size:v.data.length,customMetadata:v.customMetadata}:null}
  async get(key){const v=this.objects.get(key);return v?{...await this.head(key),body:new Blob([v.data]).stream(),arrayBuffer:async()=>v.data.slice().buffer}:null}
  async delete(keys){for(const k of Array.isArray(keys)?keys:[keys])this.objects.delete(k)}
  async list({prefix='',limit=1000,cursor}={}){const keys=[...this.objects.keys()].filter(k=>k.startsWith(prefix)&&(!cursor||k>cursor)).sort();const page=keys.slice(0,limit);return {objects:await Promise.all(page.map(k=>this.head(k))),truncated:keys.length>page.length,cursor:page.at(-1)}}
}
export async function server({delay=0,implementation=worker}={}){
  const bucket=new Bucket(),stats={requests:0,uploads:0,bytes:0,paths:[],fail:null,failAfter:null};const instance=http.createServer(async(req,res)=>{
    const u=new URL(req.url,'http://localhost');
    try{
      if(u.pathname.startsWith('/api/')){
        stats.requests++;stats.paths.push([req.method,u.pathname]);if(['PUT','POST'].includes(req.method))stats.uploads++;
        if(delay)await new Promise(r=>setTimeout(r,delay));
        const pieces=[];for await(const c of req)pieces.push(c);const body=Buffer.concat(pieces);stats.bytes+=body.length;
        if(stats.fail?.(req.method,u.pathname)){res.writeHead(503,{'Content-Type':'application/json'});res.end('{"error":"Fallo temporal de prueba"}');return}
        const request=new Request(u.href,{method:req.method,headers:{...req.headers,origin:ORIGIN},body:/^(GET|HEAD)$/i.test(req.method)?undefined:body});
        const resp=await implementation.fetch(request,{BUCKET:bucket},{waitUntil:p=>p.catch(()=>{})});if(stats.failAfter?.(req.method,u.pathname,resp.status)){res.writeHead(503,{'Content-Type':'application/json'});res.end('{"error":"Respuesta perdida de prueba"}');return}res.writeHead(resp.status,Object.fromEntries(resp.headers));res.end(Buffer.from(await resp.arrayBuffer()));return;
      }
      const pathname=u.pathname==='/'?'index.html':u.pathname.slice(1);
      if(!['index.html','app.js','compression.js','journal.js','zip.js','opfs-worker.js'].includes(pathname)){res.writeHead(404);res.end();return}
      let data=await fs.readFile(resolve(root,pathname),'utf8');
      if(pathname==='app.js')data=data.replace('https://fotos-transfer-relay.lonebarn7.chatgpt.site/api/','/api/');
      res.writeHead(200,{'Content-Type':pathname.endsWith('.html')?'text/html':'text/javascript'});res.end(data);
    }catch(e){console.error(e);res.writeHead(500);res.end(String(e))}
  });
  await new Promise(r=>instance.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+instance.address().port;return {url,bucket,stats,close:()=>new Promise(r=>instance.close(r))};
}
