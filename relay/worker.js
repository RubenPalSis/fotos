const ORIGIN='https://rubenpalsis.github.io';
const CHUNK=4*1024*1024, BATCH=8*1024*1024, MAX_ITEMS=8, TTL=2*60*60*1000;
const cors={'Access-Control-Allow-Origin':ORIGIN,'Access-Control-Allow-Methods':'GET,PUT,POST,DELETE,OPTIONS','Access-Control-Allow-Headers':'Content-Type,X-Size,X-Sender','Access-Control-Max-Age':'86400','Cache-Control':'no-store'};
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{...cors,'Content-Type':'application/json'}});
const idOk=s=>/^[a-f0-9]{32}$/.test(s||'');
const hashOk=s=>/^[a-f0-9]{64}$/.test(s||'');
const reject=(m,s=400)=>json({error:m},s);
async function listAll(bucket,prefix,limit=1000){const out=[];let cursor;do{const page=await bucket.list({prefix,limit:Math.min(1000,limit-out.length),cursor,include:['customMetadata']});out.push(...page.objects);cursor=page.truncated?page.cursor:undefined;}while(cursor&&out.length<limit);return out}
async function boundedBody(request,max){if(!request.body)return new Uint8Array(0);const reader=request.body.getReader(),out=new Uint8Array(max);let offset=0;try{for(;;){const {done,value}=await reader.read();if(done)return out.subarray(0,offset);if(offset+value.byteLength>max){await reader.cancel();return null}out.set(value,offset);offset+=value.byteLength}}finally{reader.releaseLock()}}
async function purge(bucket,prefix){let page;do{page=await bucket.list({prefix,limit:1000});if(page.objects.length)await bucket.delete(page.objects.map(o=>o.key))}while(page.truncated)}
async function cleanup(bucket){const page=await bucket.list({prefix:'rooms/',limit:100,include:['customMetadata']});const now=Date.now();for(const item of page.objects){if(Number(item.customMetadata?.expires)<now){const room=item.key.split('/')[1];await purge(bucket,'data/'+room+'/');await bucket.delete(item.key)}}}
export default {async fetch(request,env,ctx){
  const u=new URL(request.url), p=u.pathname.split('/').filter(Boolean), method=request.method;
  if(method==='OPTIONS')return new Response(null,{status:204,headers:cors});
  if(u.pathname==='/favicon.ico')return new Response(null,{status:204,headers:cors});
  if(u.pathname==='/robots.txt')return new Response('User-agent: *\nDisallow: /\n',{headers:{...cors,'Content-Type':'text/plain'}});
  if(u.pathname==='/')return json({service:'Fotos Transfer',version:5});
  if(request.headers.get('Origin')!==ORIGIN)return reject('Origen no permitido',403);
  if(p[0]!=='api'||!hashOk(p[1]))return reject('Ruta inválida',404);
  const bucket=env.BUCKET;if(!bucket)return reject('Almacenamiento no disponible',503);
  const room=p[1], roomKey='rooms/'+room, base='data/'+room+'/', now=Date.now();
  try{
    if(p.length===2&&(method==='PUT'||method==='POST')){
      const existing=await bucket.head(roomKey);
      if(existing&&Number(existing.customMetadata?.expires)>now)return reject('La sala ya existe',409);
      if(existing)return reject('Código caducado; crea una sala nueva',410);
      await bucket.put(roomKey,'',{customMetadata:{expires:String(now+TTL)}});
      ctx.waitUntil(cleanup(bucket).catch(()=>{}));return json({expires:now+TTL},201)
    }
    const session=await bucket.head(roomKey);let expires=Number(session?.customMetadata?.expires||0);
    if(!session||expires<=now){return reject('Código no encontrado o caducado',404)}
    if(expires-now<TTL/2){expires=now+TTL;await bucket.put(roomKey,'',{customMetadata:{expires:String(expires)}})}
    if(p.length===2&&method==='GET')return json({expires});
    if(p[2]==='presence'&&idOk(p[3])&&p.length===4&&(method==='PUT'||method==='POST')){
      await bucket.put(base+'presence/'+p[3],'',{customMetadata:{seen:String(now)}});
      const all=await listAll(bucket,base+'presence/',100);
      return json({others:all.filter(o=>o.key!==base+'presence/'+p[3]&&now-Number(o.customMetadata?.seen)<25000).length,expires});
    }
    if(p[2]==='batch'&&p.length===3&&method==='POST'){
      const data=await boundedBody(request,BATCH);
      if(!data||data.byteLength<4)return reject('Lote inválido');
      const headerLen=new DataView(data.buffer,data.byteOffset,4).getUint32(0);
      if(headerLen<2||headerLen>16384||4+headerLen>data.length)return reject('Cabecera inválida');
      let items;try{items=JSON.parse(new TextDecoder().decode(data.subarray(4,4+headerLen)))}catch{return reject('Cabecera inválida')}
      if(!Array.isArray(items)||!items.length||items.length>MAX_ITEMS)return reject('Lote inválido');
      let offset=4+headerLen;const seen=new Set(),entries=[];
      for(const f of items){
        if(!f||!idOk(f.id)||seen.has(f.id)||!idOk(f.sender)||!Number.isSafeInteger(f.size)||f.size<0||f.size>CHUNK||
          !Number.isInteger(f.metaLength)||f.metaLength<28||f.metaLength>8192)return reject('Archivo de lote inválido');
        seen.add(f.id);const end=offset+f.metaLength+f.size+28;
        if(end>data.length)return reject('Lote incompleto');
        entries.push({...f,meta:data.subarray(offset,offset+f.metaLength),payload:data.subarray(offset+f.metaLength,end)});offset=end;
      }
      if(offset!==data.length)return reject('Lote inválido');
      const results=await Promise.all(entries.map(async f=>{
        const mk=base+'meta/'+f.id, ck=base+'chunks/'+f.id+'/0';
        try{
          const previous=await bucket.head(mk);
          if(previous&&(previous.customMetadata.sender!==f.sender||Number(previous.customMetadata.size)!==f.size))return {id:f.id,ok:false,error:'Identificador ocupado'};
          if(previous?.customMetadata?.ready==='1')return {id:f.id,ok:true};
          if(f.size>0)await bucket.put(ck,f.payload);
          await bucket.put(mk,f.meta,{customMetadata:{sender:f.sender,size:String(f.size),ready:'1'}});
          return {id:f.id,ok:true};
        }catch{return {id:f.id,ok:false,error:'Error temporal del servidor'}}
      }));return json({results,expires});
    }
    if(p[2]==='metadata'&&p.length===3&&method==='POST'){
      const body=await boundedBody(request,8192);let ids;try{ids=JSON.parse(new TextDecoder().decode(body))}catch{return reject('Metadatos inválidos')}
      if(!Array.isArray(ids)||ids.length>32||ids.some(id=>!idOk(id)))return reject('Identificadores inválidos');
      const files=await Promise.all(ids.map(async id=>{const obj=await bucket.get(base+'meta/'+id);
        if(!obj||obj.customMetadata?.ready!=='1')return null;
        const b=new Uint8Array(await obj.arrayBuffer());return {id,meta:btoa(String.fromCharCode(...b))};
      }));return json({files:files.filter(Boolean)});
    }
    if(p[2]!=='files')return reject('Ruta inválida',404);
    const metaPrefix=base+'meta/';
    if(p.length===3&&method==='GET'){
      const page=await bucket.list({prefix:metaPrefix,limit:500,cursor:u.searchParams.get('cursor')||undefined,include:['customMetadata']});return json({files:page.objects.filter(o=>o.customMetadata?.ready==='1').map(o=>({id:o.key.slice(metaPrefix.length),sender:o.customMetadata.sender,size:Number(o.customMetadata.size)})),cursor:page.truncated?page.cursor:null,expires})
    }
    const id=p[3];if(!idOk(id))return reject('Archivo inválido');
    const metaKey=metaPrefix+id, chunks=base+'chunks/'+id+'/';
    if(p.length===4&&method==='PUT'){
      const size=Number(request.headers.get('X-Size')),sender=request.headers.get('X-Sender');
      if(!Number.isSafeInteger(size)||size<0||!idOk(sender))return reject('Tamaño o remitente inválido');
      const prior=await bucket.head(metaKey);if(prior){if(prior.customMetadata.sender===sender&&Number(prior.customMetadata.size)===size)return json({ok:true,ready:prior.customMetadata.ready==='1'});return reject('Archivo duplicado',409)}
      const len=Number(request.headers.get('Content-Length')||0);if(len>8192)return reject('Metadatos demasiado grandes');
      const body=await boundedBody(request,8192);if(!body||body.byteLength>8192||body.byteLength<28)return reject('Metadatos inválidos');
      await bucket.put(metaKey,body,{customMetadata:{size:String(size),sender,ready:'0'}});return json({ok:true},201)
    }
    const meta=await bucket.head(metaKey);if(!meta)return reject('Archivo no encontrado',404);
    const size=Number(meta.customMetadata.size),count=Math.ceil(size/CHUNK),ready=meta.customMetadata.ready==='1';
    if(p[4]==='status'&&p.length===5&&method==='GET'){
      if(ready)return json({ready:true,received:[],cursor:null});
      const page=await bucket.list({prefix:chunks,limit:1000,cursor:u.searchParams.get('cursor')||undefined});
      return json({ready,received:page.objects.filter(o=>{const tail=o.key.slice(chunks.length),i=Number(tail);return Number.isSafeInteger(i)&&String(i)===tail&&i>=0&&i<count&&o.size===Math.min(CHUNK,size-i*CHUNK)+28}).map(o=>Number(o.key.slice(chunks.length))),cursor:page.truncated?page.cursor:null});
    }
    if(p.length===4&&method==='GET'){if(!ready)return reject('Archivo pendiente',409);const obj=await bucket.get(metaKey);return new Response(obj.body,{headers:{...cors,'Content-Type':'application/octet-stream'}})}
    if(p.length===4&&method==='DELETE'){await purge(bucket,chunks);await bucket.delete(metaKey);return json({ok:true})}
    if(p[4]==='complete'&&p.length===5&&method==='POST'){
      if(ready)return json({ok:true});
      // Completion is independent of arrival order. Verify every canonical chunk, not only the last.
      let cursor,found=0;do{const page=await bucket.list({prefix:chunks,limit:1000,cursor});
        for(const o of page.objects){const suffix=o.key.slice(chunks.length),i=Number(suffix);
          if(Number.isSafeInteger(i)&&String(i)===suffix&&i>=0&&i<count&&o.size===Math.min(CHUNK,size-i*CHUNK)+28)found++;
        }
        cursor=page.truncated?page.cursor:undefined;
      }while(cursor);
      if(found!==count)return reject('Faltan fragmentos',409);
      const obj=await bucket.get(metaKey);await bucket.put(metaKey,obj.body,{customMetadata:{...meta.customMetadata,ready:'1'}});return json({ok:true})
    }
    if(p[4]==='chunk'&&p.length===6&&/^\d+$/.test(p[5])){
      const index=Number(p[5]);if(!Number.isSafeInteger(index)||index<0||index>=count)return reject('Fragmento inválido');
      const key=chunks+index, expected=Math.min(CHUNK,size-index*CHUNK)+28;
      if((method==='PUT'||method==='POST')&&!ready){
        if(String(index)!==p[5])return reject('Fragmento inválido');
        const len=Number(request.headers.get('Content-Length')||0);if(len&&len!==expected)return reject('Tamaño incorrecto');
        // Known-sized bodies can be read directly instead of copying each network packet.
        const data=len===expected?new Uint8Array(await request.arrayBuffer()):await boundedBody(request,expected);if(!data||data.byteLength!==expected)return reject('Tamaño incorrecto');
        await bucket.put(key,data);return json({ok:true})
      }
      if((method==='PUT'||method==='POST')&&ready){if(String(index)!==p[5])return reject('Fragmento inválido');const obj=await bucket.head(key);return obj&&obj.size===expected?json({ok:true,ready:true}):reject('Fragmento no encontrado',404)}
      if(method==='GET'&&ready){const obj=await bucket.get(key);if(!obj)return reject('Fragmento no encontrado',404);return new Response(obj.body,{headers:{...cors,'Content-Type':'application/octet-stream'}})}
    }
    return reject('Ruta inválida',404)
  }catch(e){console.error('relay_operation_failed',method,p[2]||'room',e?.name||'Error');return reject('Error temporal del servidor',503)}
}};
