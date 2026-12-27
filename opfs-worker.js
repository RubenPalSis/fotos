// Some mobile browsers expose synchronous OPFS writing only inside a dedicated Worker.
let handle;
self.onmessage=async e=>{
  const {id,action,dir,name,bytes}=e.data;
  try{
    if(action==='open'){const file=await dir.getFileHandle(name,{create:true});handle=await file.createSyncAccessHandle();handle.truncate(0)}
    else if(action==='write'){if(!handle)throw Error('Archivo temporal no abierto');const n=handle.write(new Uint8Array(bytes),{at:handle.getSize()});if(n!==bytes.byteLength)throw Error('No se pudo escribir todo el fragmento')}
    else if(action==='close'||action==='abort'){if(handle){handle.flush();handle.close();handle=null}}
    self.postMessage({id,ok:true})
  }catch(e){try{handle?.close()}catch{}handle=null;self.postMessage({id,ok:false,error:e.message})}
};
