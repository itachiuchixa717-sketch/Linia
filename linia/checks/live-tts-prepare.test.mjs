// HTTP integration using a temporary fake executable; no microphone, models,
// audio output or hardware performance assertion.
import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,mkdir,writeFile,readFile,rm,chmod} from 'node:fs/promises'
import {join,dirname} from 'node:path'
import {tmpdir} from 'node:os'
import {createServer} from 'node:http'
import {createLiveSpeech} from '../live-speech.mjs'

test('explicit HTTP prepare runs TTS warmup, confirms it, and returns no WAV',{skip:process.platform==='win32'},async()=>{
 const lab=await mkdtemp(join(tmpdir(),'linia-fake-tts-'))
 const log=join(lab,'events.jsonl')
 let speech
 const server=createServer(async(req,res)=>{if(!await speech.handle(req,res)){res.writeHead(404);res.end()}})
 const createFile=async(path,content)=>{await mkdir(dirname(path),{recursive:true});await writeFile(path,content)}
 try{
  const script=mode=>`#!/usr/bin/env node
const fs=require('node:fs'),readline=require('node:readline');let warmed=false;
const record=(event)=>fs.appendFileSync(${JSON.stringify(log)},JSON.stringify({mode:${JSON.stringify(mode)},event})+'\\n');
record('boot');console.log(JSON.stringify({ready:true}));
readline.createInterface({input:process.stdin}).on('line',line=>{const cmd=JSON.parse(line);if(cmd.warmup===true){if(!warmed){record('inference');warmed=true;}console.log(JSON.stringify({ok:true,warmed:true}));}else{console.log(JSON.stringify({ok:false}));}});
`
  const asr=join(lab,'env','Scripts','python.exe'),tts=join(lab,'sil56','env','Scripts','python.exe')
  await createFile(asr,script('asr'));await createFile(tts,script('tts'))
  await chmod(asr,0o700);await chmod(tts,0o700)
  await createFile(join(lab,'vosk-model-small-ru-0.22','am','final.mdl'),'fake')
  await createFile(join(lab,'sil56','v5_6_ru.pt'),'fake')
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const origin='http://127.0.0.1:'+server.address().port
  speech=createLiveSpeech({origin,lab})
  assert.deepEqual(await fetch(origin+'/live-status').then(r=>r.json()),{asr:true,tts:true})
  await assert.rejects(readFile(log)) // checking existence alone must not start models.
  const prepare=()=>fetch(origin+'/live-prepare',{method:'POST',headers:{Origin:origin,'Content-Type':'application/octet-stream'},body:new Uint8Array(0)})
  for(let i=0;i<2;i++){
   const response=await prepare();assert.equal(response.status,200)
   assert.deepEqual(await response.json(),{asr:true,tts:true,prepared:true})
  }
  const events=(await readFile(log,'utf8')).trim().split('\n').map(JSON.parse)
  assert.deepEqual(events,[{mode:'asr',event:'boot'},{mode:'tts',event:'boot'},{mode:'tts',event:'inference'}])
 }finally{speech?.close();await new Promise(resolve=>server.close(resolve));await rm(lab,{recursive:true,force:true})}
})
