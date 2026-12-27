let db;
function connect(){
  if(!db)db=new Promise((resolve,reject)=>{
    const r=indexedDB.open('fotos-transfer-v4',2);
    r.onupgradeneeded=event=>{
      const store=event.oldVersion===0?r.result.createObjectStore('uploads',{keyPath:'id'}):r.transaction.objectStore('uploads');
      if(!store.indexNames.contains('room'))store.createIndex('room','room');
      if(!store.indexNames.contains('created'))store.createIndex('created','created');
    };
    r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);
  });
  return db;
}
async function run(mode,fn){
  const d=await connect();return new Promise((resolve,reject)=>{
    const tx=d.transaction('uploads',mode);const req=fn(tx.objectStore('uploads'));
    tx.oncomplete=()=>resolve(req.result);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);
  });
}
export const remember=record=>run('readwrite',s=>s.put(record));
export const forget=id=>run('readwrite',s=>s.delete(id));
export async function restore(room){
  const d=await connect(), cutoff=Date.now()-24*60*60*1000;
  // Only release cached copies of expired uploads, never files on the device.
  await new Promise((resolve,reject)=>{const tx=d.transaction('uploads','readwrite');const req=tx.objectStore('uploads').index('created').openCursor(IDBKeyRange.upperBound(cutoff));req.onsuccess=()=>{const cursor=req.result;if(cursor){if(cursor.value.room!==room)cursor.delete();cursor.continue()}};tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error)});
  return run('readonly',s=>s.index('room').getAll(room));
}
