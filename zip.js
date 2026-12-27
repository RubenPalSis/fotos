// Streaming ZIP64 (STORE): photographs/videos are already compressed.
// No full archive allocation on browsers with a writable filesystem.
const enc=new TextEncoder(), crcTable=Uint32Array.from({length:256},(_,i)=>{for(let j=0;j<8;j++)i=i&1?0xedb88320^(i>>>1):i>>>1;return i>>>0});
const crc=(state,b)=>{for(const n of b)state=crcTable[(state^n)&255]^(state>>>8);return state>>>0};
function header(size,fn){const b=new Uint8Array(size),v=new DataView(b.buffer);fn(v);return b}
const u16=(v,o,n)=>v.setUint16(o,n,true),u32=(v,o,n)=>v.setUint32(o,n,true),u64=(v,o,n)=>v.setBigUint64(o,BigInt(n),true);
function nameOf(name,used){const safe=(name||'archivo').replace(/[\\/:*?"<>|\x00-\x1f]/g,'_').replace(/^\.+/,'_');let out=safe||'archivo',i=1;
  const dot=out.lastIndexOf('.'),stem=dot>0?out.slice(0,dot):out,ext=dot>0?out.slice(dot):'';while(used.has(out.toLowerCase()))out=stem+' ('+i+++')'+ext;used.add(out.toLowerCase());return out}
export async function writeZip(items,read,write) {
  let offset=0;const central=[],used=new Set();
  const emit=async b=>{await write(b);offset+=b.byteLength};
  for(const item of items){
    const name=enc.encode(nameOf(item.name,used)),start=offset;
    await emit(header(30,v=>{u32(v,0,0x04034b50);u16(v,4,45);u16(v,6,0x808);u32(v,18,0xffffffff);u32(v,22,0xffffffff);u16(v,26,name.length);u16(v,28,20);u16(v,12,33)}));
    await emit(name);await emit(header(20,v=>{u16(v,0,1);u16(v,2,16);u64(v,4,item.size);u64(v,12,item.size)}));
    let state=0xffffffff,received=0;
    for await(const part of read(item)){const b=new Uint8Array(part);state=crc(state,b);received+=b.byteLength;await emit(b)}
    if(received!==item.size)throw Error('Archivo incompleto');
    const checksum=(state^0xffffffff)>>>0;
    await emit(header(24,v=>{u32(v,0,0x08074b50);u32(v,4,checksum);u64(v,8,received);u64(v,16,received)}));
    central.push({name,start,received,checksum});
  }
  const centralStart=offset;
  for(const {name,start,received,checksum} of central){
    await emit(header(46,v=>{u32(v,0,0x02014b50);u16(v,4,45);u16(v,6,45);u16(v,8,0x808);u16(v,14,33);u32(v,16,checksum);u32(v,20,0xffffffff);u32(v,24,0xffffffff);u16(v,28,name.length);u16(v,30,28);u32(v,42,0xffffffff)}));
    await emit(name);await emit(header(28,v=>{u16(v,0,1);u16(v,2,24);u64(v,4,received);u64(v,12,received);u64(v,20,start)}));
  }
  const centralSize=offset-centralStart,zip64=offset;
  await emit(header(56,v=>{u32(v,0,0x06064b50);u64(v,4,44);u16(v,12,45);u16(v,14,45);u64(v,24,central.length);u64(v,32,central.length);u64(v,40,centralSize);u64(v,48,centralStart)}));
  await emit(header(20,v=>{u32(v,0,0x07064b50);u64(v,8,zip64);u32(v,16,1)}));
  await emit(header(22,v=>{u32(v,0,0x06054b50);u16(v,8,0xffff);u16(v,10,0xffff);u32(v,12,0xffffffff);u32(v,16,0xffffffff)}));
}
