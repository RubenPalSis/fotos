/** Canvas pipeline adapted from AppBoda's upload.js; no storage or runtime dependency. */
export const MODES = {
  fast: { maxSide:1600, quality:.75, target:450*1024, videoSide:1280, videoBitrate:1500000 },
  high: { maxSide:2560, quality:.88, target:1800*1024, videoSide:1920, videoBitrate:4000000 },
  original: null
};
function loadImage(file) {
  const url=URL.createObjectURL(file);
  return new Promise((resolve,reject)=>{
    const img=new Image();
    img.onload=()=>resolve({img,url});
    img.onerror=()=>{URL.revokeObjectURL(url);reject(Error('Formato no compatible'))};
    img.src=url;
  });
}
function renderToJpeg(img, maxSide, quality) {
  const scale=Math.min(1,maxSide/Math.max(img.naturalWidth,img.naturalHeight));
  const width=Math.max(1,Math.round(img.naturalWidth*scale)),height=Math.max(1,Math.round(img.naturalHeight*scale));
  const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
  return new Promise((resolve,reject)=>{
    const release=()=>{canvas.width=canvas.height=0};
    try {
      const ctx=canvas.getContext('2d');ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
      ctx.fillStyle='#fff';ctx.fillRect(0,0,width,height);ctx.drawImage(img,0,0,width,height);
      canvas.toBlob(blob=>{release();blob?resolve(blob):reject(Error('No se pudo comprimir'))},'image/jpeg',quality);
    }catch(error){release();reject(error)}
  });
}
export async function compressPhoto(file,mode) {
  const cfg=MODES[mode];if(!cfg)return file;
  const {img,url}=await loadImage(file);
  try{
    // Do not inflate already efficient photos, but enforce the selected maximum resolution.
    if(file.type==='image/jpeg'&&Math.max(img.naturalWidth,img.naturalHeight)<=cfg.maxSide&&file.size<=cfg.target)return file;
    let side=cfg.maxSide,q=cfg.quality,blob;
    for(let i=0;i<10;i++){
      blob=await renderToJpeg(img,side,q);
      if(blob.size<=cfg.target)break;
      if(q>(mode==='fast'?.55:.78))q=Math.max(mode==='fast'?.5:.78,q-.10);
      else side=Math.round(side*.8);
    }
    if(blob.size>=file.size&&Math.max(img.naturalWidth,img.naturalHeight)<=cfg.maxSide)return file;
    return new File([blob],file.name.replace(/\.[^.]+$/,'')+'.jpg',{type:'image/jpeg',lastModified:file.lastModified});
  }finally{URL.revokeObjectURL(url);img.removeAttribute('src')}
}
function event(target,name,timeout=12000){
  return new Promise((resolve,reject)=>{
    const finish=(e)=>{clearTimeout(timer);target.removeEventListener(name,ok);target.removeEventListener('error',bad);e?reject(e):resolve()};
    const ok=()=>finish(),bad=()=>finish(Error('Vídeo no compatible')),timer=setTimeout(()=>finish(Error('Tiempo agotado')),timeout);
    target.addEventListener(name,ok,{once:true});target.addEventListener('error',bad,{once:true});
  });
}
/** MediaRecorder encodes at playback pace: only try when estimated network savings
 * comfortably exceed encoding time. Preserve audio, use a supported container,
 * and fall back to the original for unsupported devices or failed encodes. */
export async function compressVideo(file,mode,bytesPerSecond,onProgress=()=>{},signal) {
  const cfg=MODES[mode];
  if(signal?.aborted||!cfg||!bytesPerSecond||document.hidden||typeof MediaRecorder==='undefined')return file;
  const video=document.createElement('video');const capture=video.captureStream||video.mozCaptureStream;
  if(!capture||typeof HTMLCanvasElement.prototype.captureStream!=='function')return file;
  const mime=['video/mp4;codecs=avc1.42001f,mp4a.40.2','video/webm;codecs=vp8,opus','video/webm'].find(t=>MediaRecorder.isTypeSupported(t));
  if(!mime)return file;
  const started=performance.now();const url=URL.createObjectURL(file);let stream,source,recorder,canvas,raf,timer,abortHandler,visibilityHandler;
  try{
    video.preload='auto';video.playsInline=true;video.muted=true;
    const loaded=event(video,'loadedmetadata');video.src=url;await loaded;
    if(signal?.aborted)return file;
    const duration=video.duration;
    if(!Number.isFinite(duration)||duration<=0||!video.videoWidth||!video.videoHeight)return file;
    const outputEstimate=duration*(cfg.videoBitrate+128000)/8;
    if(outputEstimate>=file.size*.8||(file.size-outputEstimate)/bytesPerSecond<duration*1.35)return file;
    // Do not accumulate a very large transcode in RAM: use original streaming upload instead.
    if(outputEstimate>48*1024*1024)return file;
    const scale=Math.min(1,cfg.videoSide/Math.max(video.videoWidth,video.videoHeight));
    canvas=document.createElement('canvas');canvas.width=Math.max(2,Math.floor(video.videoWidth*scale/2)*2);canvas.height=Math.max(2,Math.floor(video.videoHeight*scale/2)*2);
    const ctx=canvas.getContext('2d');source=capture.call(video);
    stream=canvas.captureStream(30);
    // Capture before playing; audio tracks may only appear after loadeddata.
    if(video.readyState<2)await event(video,'loadeddata');
    const audio=source.getAudioTracks();
    // If we cannot confirm audio capture on this implementation, use original.
    if(!audio.length||audio.every(t=>t.muted||t.readyState!=='live'))return file;
    for(const track of audio)stream.addTrack(track);
    const parts=[];let total=0;
    recorder=new MediaRecorder(stream,{mimeType:mime,videoBitsPerSecond:cfg.videoBitrate,audioBitsPerSecond:128000});
    const result=new Promise((resolve,reject)=>{
      recorder.ondataavailable=e=>{if(e.data.size){total+=e.data.size;parts.push(e.data)}if(total>48*1024*1024&&recorder.state==='recording'){reject(Error('Memoria de compresión'));recorder.stop()}};
      recorder.onerror=()=>reject(Error('Error al comprimir vídeo'));
      recorder.onstop=()=>resolve(new Blob(parts,{type:recorder.mimeType||mime}));
      timer=setTimeout(()=>reject(Error('Compresión demasiado lenta')),Math.ceil(duration*1500+12000));
      abortHandler=()=>reject(new DOMException('Cancelado','AbortError'));signal?.addEventListener('abort',abortHandler,{once:true});visibilityHandler=()=>{if(document.hidden)reject(Error('Pestaña en segundo plano'))};document.addEventListener('visibilitychange',visibilityHandler);
    });
    result.catch(()=>{});ctx.drawImage(video,0,0,canvas.width,canvas.height);recorder.start(1000);
    const frame=()=>{if(video.ended)return;ctx.drawImage(video,0,0,canvas.width,canvas.height);onProgress(video.currentTime/duration);raf=requestAnimationFrame(frame)};
    video.onended=()=>{if(recorder.state==='recording')recorder.stop()};
    try{await video.play()}catch(e){if(recorder.state==='recording')recorder.stop();throw e}frame();
    const blob=await result;
    if(blob.size<=0||blob.size>=file.size*.85||(file.size-blob.size)/bytesPerSecond<(performance.now()-started)/1000)return file;
    const type=blob.type.split(';')[0],ext=type==='video/mp4'?'mp4':'webm';
    return new File([blob],file.name.replace(/\.[^.]+$/,'')+'.'+ext,{type,lastModified:file.lastModified});
  }catch{return file}
  finally{clearTimeout(timer);signal?.removeEventListener('abort',abortHandler);document.removeEventListener('visibilitychange',visibilityHandler);cancelAnimationFrame(raf);video.pause();if(recorder?.state==='recording')recorder.stop();for(const t of [...(stream?.getTracks()||[]),...(source?.getTracks()||[])])t.stop();video.removeAttribute('src');video.load();URL.revokeObjectURL(url);if(canvas)canvas.width=canvas.height=0}
}
export async function prepare(file,mode,rate,progress,signal){
  if(mode==='original')return {file,note:'Original'};
  const photo=file.type.startsWith('image/')||/\.(jpe?g|png|heic|heif|webp|bmp)$/i.test(file.name);
  const video=file.type.startsWith('video/')||/\.(mp4|mov|webm|m4v)$/i.test(file.name);
  try{
    const out=photo?await compressPhoto(file,mode):video?await compressVideo(file,mode,rate,progress,signal):file;
    return {file:out,note:out===file?'Original (sin mejora segura)':'Comprimido'};
  }catch{return {file,note:'Formato no compatible con compresión · Original'}}
}
