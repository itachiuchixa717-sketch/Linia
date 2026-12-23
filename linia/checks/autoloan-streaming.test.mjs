import test from 'node:test'
import assert from 'node:assert/strict'
import {createEndpoint} from '../public/live-endpoint.mjs'
import {createLiveASRStream,createPCMResampler,resamplePCM,resolveRecognition,wireLiveMic} from '../public/live-mic.mjs'
import {createLiveSpeech} from '../live-speech.mjs'
import {createServer} from 'node:http'
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises'
import {join,dirname} from 'node:path'
import {tmpdir} from 'node:os'
const tick=()=>new Promise(r=>setImmediate(r))
const wait=async f=>{for(let i=0;i<60;i++){if(f())return;await tick()}throw Error('condition not reached')}
const frame=(n,amp)=>Float32Array.from({length:n},(_,i)=>Math.sin(i*.27)*amp)
const concat=parts=>{const out=new Int16Array(parts.reduce((n,x)=>n+x.length,0));let at=0;for(const x of parts){out.set(x,at);at+=x.length}return out}
test('committed VAD slices match batch bytes exactly at 16/44.1/48kHz; no ambient stream or extra silence',()=>{
 for(const rate of [16000,44100,48000]){
  const n=Math.floor(rate*.02),parts=[],resample=createPCMResampler(rate)
  const endpoint=createEndpoint({sampleRate:rate,onCommittedPCM:block=>parts.push(resample(block))})
  const feed=(count,amp)=>{let result;for(let i=0;i<count;i++)result=endpoint.push(frame(n,amp))||result;return result}
  feed(20,.003);assert.equal(parts.length,0)
  assert.equal(feed(8,.1).type,'speech');assert.ok(parts.length>0)
  feed(12,.1);feed(9,.003);feed(12,.1)
  const event=feed(33,.003);assert.equal(event.type,'utterance')
  assert.deepEqual(concat(parts),resamplePCM(event.blocks,rate))
 }
})
test('stream starts before endpoint, waits for final dual text; preserves material conflict and batch fallback',async()=>{
 const actions=[];let received=0
 const request=async(url,{headers,body})=>{
  assert.equal(url,'/live-asr-stream')
  const action=headers['X-Linia-Action'];actions.push(action)
  if(action==='chunk'){received+=body.byteLength;return {ok:true,json:async()=>({received})}}
  return {ok:true,json:async()=>({text:'я подписал договор',alternate:'я не подписал договор',uncertain:true,streamed:true})}
 }
 const stream=createLiveASRStream({sampleRate:16000,request,id:'mock-stream-id'})
 const endpoint=createEndpoint({sampleRate:16000,onCommittedPCM:stream.push})
 for(let i=0;i<25;i++)endpoint.push(frame(320,.15))
 await wait(()=>actions.includes('chunk'))
 assert.ok(!actions.includes('final'),'no premature final/response')
 let event
 for(let i=0;i<40&&!event;i++)event=endpoint.push(frame(320,.003))
 assert.equal(event.type,'utterance')
 const result=await stream.finish()
 assert.equal(actions.at(-1),'final')
 assert.equal(received,resamplePCM(event.blocks,16000).byteLength)
 assert.equal(resolveRecognition(result).kind,'clarify')
 const failedActions=[]
 const failure=createLiveASRStream({sampleRate:16000,id:'mock-stream-failure',request:async(url,{headers})=>{
  const action=headers['X-Linia-Action'];failedActions.push(action);return {ok:action==='cancel'}
 }})
 failure.push(frame(6000,.1));await wait(()=>failedActions.length)
 assert.equal(await failure.finish(),null)
 assert.deepEqual(failedActions,['chunk','cancel'])
})
test('real loopback HTTP closes streams on cancel, rejects competing sessions and preserves legacy batch',async t=>{
 const lab=await mkdtemp(join(tmpdir(),'linia-stream-test-'))
 t.after(()=>rm(lab,{recursive:true,force:true}))
 for(const file of ['env/Scripts/python.exe','vosk-model-small-ru-0.22/am/final.mdl','sil56/env/Scripts/python.exe','sil56/v5_6_ru.pt']){
  const path=join(lab,file);await mkdir(dirname(path),{recursive:true});await writeFile(path,'test')
 }
 let speech,bytes=0;const actions=[]
 const workerFactory=()=>({
  async run(payload){
   actions.push(payload.op||'batch')
   if(payload.op==='chunk'){bytes+=Buffer.from(payload.pcm,'base64').length;return {received:bytes}}
   return {text:'не подписал договор',alternate:'подписал договор',uncertain:true,dual:true}
  },
  async prepare(){},
  stop(){bytes=0;actions.push('stop')}
 })
 const server=createServer(async(req,res)=>{if(!await speech.handle(req,res)){res.writeHead(404);res.end()}})
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
 const origin='http://127.0.0.1:'+server.address().port
 speech=createLiveSpeech({origin,lab,streaming:true,workerFactory})
 t.after(async()=>{speech.close();await new Promise(resolve=>server.close(resolve))})
 const streamPost=(action,id,body=new Uint8Array(0),orig=origin)=>fetch(origin+'/live-asr-stream',{method:'POST',headers:{Origin:orig,'Content-Type':'application/octet-stream','X-Linia-Stream':id,'X-Linia-Action':action},body})
 assert.deepEqual(await fetch(origin+'/live-status').then(r=>r.json()),{asr:true,tts:true,streaming:true})
 assert.equal((await streamPost('chunk','token-test-01',new Uint8Array(8000),'https://example.test')).status,403)
 const chunk=await streamPost('chunk','token-test-01',new Uint8Array(8000))
 assert.equal(chunk.status,200);assert.deepEqual(await chunk.json(),{received:8000})
 assert.deepEqual(actions,['chunk'])
 assert.equal((await streamPost('chunk','token-test-02',new Uint8Array(8000))).status,409)
 const final=await streamPost('final','token-test-01')
 assert.equal(final.status,200);assert.equal(resolveRecognition(await final.json()).kind,'clarify')
 bytes=0
 assert.equal((await streamPost('chunk','token-test-02',new Uint8Array(8000))).status,200)
 assert.equal((await streamPost('cancel','token-test-02')).status,200)
 const batch=await fetch(origin+'/live-asr',{method:'POST',headers:{Origin:origin,'Content-Type':'application/octet-stream'},body:new Uint8Array(8000)})
 assert.equal(batch.status,200);assert.equal((await batch.json()).uncertain,true)
 assert.deepEqual(actions,['chunk','final','chunk','stop','batch'])
})
