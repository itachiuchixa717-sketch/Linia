// Manual Windows CPU smoke against a permitted synthetic two-role WAV from the
// demo renderer. No microphone, audio disk write, CRM or telephone calls.
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {performance} from 'node:perf_hooks'
import {createLiveSpeech} from '../live-speech.mjs'
import {resamplePCM} from '../public/live-mic.mjs'
const [lab,results]=process.argv.slice(2)
if(!lab||!results)throw Error('usage: node checks/live-speech-streaming-smoke.mjs <LiniaLab> <synthetic results>')
let speech
const server=createServer(async(req,res)=>{if(!await speech.handle(req,res)){res.writeHead(404);res.end()}})
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
const origin='http://127.0.0.1:'+server.address().port
speech=createLiveSpeech({origin,lab,streaming:true})
const post=(path,type,body,orig=origin)=>fetch(origin+path,{method:'POST',headers:{Origin:orig,'Content-Type':type},body})
try{
  const status=await fetch(origin+'/live-status').then(r=>r.json())
  assert.deepEqual(status,{asr:true,tts:true,streaming:true})
  const rejected=await post('/live-asr','application/octet-stream',new Uint8Array(8000),'https://example.test')
  assert.equal(rejected.status,403)
  const started=performance.now()
  const prepared=await post('/live-prepare','application/octet-stream',new Uint8Array(0))
  assert.equal(prepared.status,200)
  assert.deepEqual(await prepared.json(),{asr:true,tts:true,prepared:true})
  console.log(JSON.stringify({prepareMs:Math.round(performance.now()-started)}))
  const report=JSON.parse(await readFile(join(results,'audio-report.json'),'utf8'))
  const sample=report.calls[0], segment=sample.segments.find(s=>s.speaker==='client')
  const wav=await readFile(join(results,sample.file))
  assert.equal(wav.toString('ascii',0,4),'RIFF')
  let rate,dataStart,dataSize
  for(let at=12;at+8<=wav.length;){
    const type=wav.toString('ascii',at,at+4),size=wav.readUInt32LE(at+4)
    if(type==='fmt '){assert.equal(wav.readUInt16LE(at+8),1);assert.equal(wav.readUInt16LE(at+10),1);rate=wav.readUInt32LE(at+12);assert.equal(wav.readUInt16LE(at+22),16)}
    if(type==='data'){dataStart=at+8;dataSize=size;break}
    at+=8+size+(size%2)
  }
  assert.ok(rate&&dataStart&&dataSize)
  const begin=Math.floor(segment.start_s*rate),end=Math.ceil(segment.end_s*rate)
  const samples=new Float32Array(end-begin)
  for(let i=begin;i<end;i++)samples[i-begin]=wav.readInt16LE(dataStart+i*2)/32768
  const pcm=resamplePCM([samples],rate)
  let batchMs,batchResult
  for(let i=0;i<1;i++){
    const start=performance.now(), response=await post('/live-asr','application/octet-stream',pcm)
    assert.equal(response.status,200)
    const result=await response.json()
    assert.match(result.text,/документ/i);assert.match(result.text,/кредит/i);assert.ok(result.uncertain||result.text.includes('автокредит'))
    batchMs=Math.round(performance.now()-start);batchResult=result
    console.log(JSON.stringify({batchAsrMs:batchMs,...result}))
  }
  // Replay chunks at the pace of actual speech; no raw recordings leave loopback.
  const streamId='smoke-'+Date.now(), chunkSamples=4000
  const send=(action,body=new Uint8Array(0))=>fetch(origin+'/live-asr-stream',{
    method:'POST',headers:{Origin:origin,'Content-Type':'application/octet-stream','X-Linia-Stream':streamId,'X-Linia-Action':action},body
  })
  const streamStart=performance.now(),chunkMs=[]
  for(let offset=0;offset<pcm.length;offset+=chunkSamples){
    const chunk=pcm.subarray(offset,Math.min(pcm.length,offset+chunkSamples))
    // The full chunk becomes available only after its real-time arrival.
    const arrival=streamStart+(offset+chunk.length)/16
    await new Promise(resolve=>setTimeout(resolve,Math.max(0,arrival-performance.now())))
    const started=performance.now(),response=await send('chunk',chunk)
    assert.equal(response.status,200)
    assert.equal((await response.json()).received,(offset+chunk.length)*2)
    chunkMs.push(Math.round(performance.now()-started))
  }
  const speechEnd=streamStart+pcm.length/16
  // Existing browser endpoint waits >=550ms; this gives the queued stream that
  // time budget, then finalization is measured after actual synthetic silence.
  const endpointAt=speechEnd+550
  await new Promise(resolve=>setTimeout(resolve,Math.max(0,endpointAt-performance.now())))
  const finalStart=performance.now(), final=await send('final')
  assert.equal(final.status,200)
  const streamed=await final.json(), finalMs=Math.round(performance.now()-finalStart)
  assert.equal(streamed.streamed,true)
  assert.match(streamed.text,/документ/i);assert.match(streamed.text,/кредит/i)
  console.log(JSON.stringify({streamedFinalMs:finalMs,streamedPostEndpointMs:Math.round(performance.now()-endpointAt),batchMs,chunkMs,primaryEqual:streamed.text===batchResult.text,alternateEqual:streamed.alternate===batchResult.alternate,streamed}))
  const reply=sample.segments.find((s,i)=>i>0&&s.speaker==='operator').text
  for(let i=0;i<1;i++){
    const start=performance.now(), response=await post('/live-tts','application/json',JSON.stringify({text:reply}))
    assert.equal(response.status,200)
    const audio=Buffer.from(await response.arrayBuffer())
    assert.equal(audio.toString('ascii',0,4),'RIFF')
    assert.ok(audio.length>10000)
    console.log(JSON.stringify({ttsMs:Math.round(performance.now()-start),bytes:audio.length}))
  }
  console.log('local streaming ASR/TTS HTTP synthetic smoke OK; no real microphone, not acoustic latency')
}finally{speech.close();await new Promise(resolve=>server.close(resolve))}
