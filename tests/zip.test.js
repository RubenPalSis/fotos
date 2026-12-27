import {test} from 'node:test';
import assert from 'node:assert/strict';
import {writeZip} from '../zip.js';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
test('ZIP64 contains exact bytes, duplicates renamed, empty file and unicode',async()=>{const files=[{name:'foto ñ.jpg',data:Buffer.from('abc')},{name:'foto ñ.jpg',data:Buffer.from('xyz')},{name:'../vacío',data:Buffer.alloc(0)}].map(f=>({...f,size:f.data.length}));const chunks=[];await writeZip(files,async function*(f){yield f.data},async b=>chunks.push(b));const dir=await mkdtemp(join(tmpdir(),'fotoszip-'));try{const p=join(dir,'a.zip');await writeFile(p,Buffer.concat(chunks));const data=execFileSync('python',['-c','import zipfile,sys,json; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; print(json.dumps({n:z.read(n).decode() for n in z.namelist()}))',p],{encoding:'utf8'});assert.deepEqual(Object.values(JSON.parse(data)),['abc','xyz',''])}finally{await rm(dir,{recursive:true,force:true})}})
