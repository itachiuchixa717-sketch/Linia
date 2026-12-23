import test from 'node:test'
import assert from 'node:assert/strict'
import {wireLiveMic} from '../public/live-mic.mjs'
const tick=()=>new Promise(r=>setImmediate(r))
const wait=async f=>{for(let i=0;i<30;i++){if(f())return;await tick()}throw Error('condition not reached')}
const button=()=>({textContent:'',disabled:false,hidden:false,addEventListener(event,fn){this[event]=fn}})
for(const streaming of [false,true])test('hands-free explicit start, automatic endpoint, microphone off during output, then resume; '+(streaming?'streaming':'batch'),async t=>{
 const originals={navigator:globalThis.navigator,window:globalThis.window,AudioContext:globalThis.AudioContext,Audio:globalThis.Audio,fetch:globalThis.fetch}
 const streams=[],contexts=[],audio=[],requests=[],timings=[],streamReceived=new Map()
 let sent=0, finishRemainder, speechRequests=0, streamBytes=0, duringSpeech=false, cancelled=false
 Object.defineProperty(globalThis,'navigator',{configurable:true,value:{mediaDevices:{getUserMedia:async()=>{
  const track={stopped:false,stop(){this.stopped=true}},stream={track,getTracks:()=>[track]};streams.push(stream);return stream
 }}}})
 globalThis.window={addEventListener(){}}
 globalThis.AudioContext=class{
  constructor(){this.sampleRate=16000;this.state='running';contexts.push(this)}
  resume(){return Promise.resolve()}
  createMediaStreamSource(){return {connect(){},disconnect(){}}}
  createScriptProcessor(){return this.processor={connect(){},disconnect(){}}}
  createGain(){return {gain:{value:1},connect(){}}}
  get destination(){return {}}
  close(){this.state='closed';return Promise.resolve()}
 }
 globalThis.Audio=class{constructor(){audio.push(this)}play(){return Promise.resolve()}pause(){}}
 globalThis.fetch=async (url,options)=>{
  requests.push(url)
  if(url==='/live-status')return {json:async()=>({asr:true,tts:true,streaming})}
  if(url==='/live-asr-stream'){
   const action=options.headers['X-Linia-Action']
   if(action==='chunk'){
    streamBytes+=options.body.byteLength
    const token=options.headers['X-Linia-Stream'],received=(streamReceived.get(token)||0)+options.body.byteLength
    streamReceived.set(token,received)
    if(!streams.at(-1).track.stopped)duringSpeech=true
    return {ok:true,json:async()=>({received})}
   }
   if(action==='cancel'){cancelled=true;return {ok:true}}
   assert.equal(action,'final')
   assert.equal(streams.at(-1).track.stopped,true,'capture closed before final decision')
   return {ok:true,json:async()=>({text:'здравствуйте меня слышно',uncertain:false,streamed:true})}
  }
  assert.equal(streams.at(-1).track.stopped,true,'capture track closed before inference')
  if(url==='/live-asr'){assert.ok(options.body.length>4000);return {ok:true,json:async()=>({text:'здравствуйте меня слышно',uncertain:false})}}
  if(url==='/live-tts'){
   const response={ok:true,blob:async()=>new Blob(['fake'],{type:'audio/wav'})}
   if(++speechRequests===1)return response
   return new Promise(resolve=>{finishRemainder=()=>resolve(response)})
  }
  throw Error('unexpected '+url)
 }
 t.after(()=>{for(const [k,v] of Object.entries(originals))Object.defineProperty(globalThis,k,{configurable:true,writable:true,value:v})})
 const main=button(),manual=button(),play=button(),status={}
 wireLiveMic({button:main,manualButton:manual,playButton:play,status,onTiming:t=>timings.push(t),sendText:text=>{sent++;assert.match(text,/слышно/);return 'Да, я слышу вас и готов помочь. Вы недавно интересовались автомобилем на нашем сайте.'}})
 assert.equal(streams.length,0);assert.equal(requests.length,0)
 main.click();await wait(()=>contexts[0]?.processor?.onaudioprocess)
 const feed=(value,count)=>{for(let i=0;i<count;i++){const block=new Float32Array(4096);if(value)for(let j=0;j<block.length;j++)block[j]=Math.sin(j*.1)*value;contexts.at(-1).processor.onaudioprocess({inputBuffer:{getChannelData:()=>block}})}}
 feed(0,2);feed(.16,4)
 if(streaming){await wait(()=>duringSpeech);assert.equal(sent,0);assert.equal(streams[0].track.stopped,false)}
 feed(0,5)
 await wait(()=>audio.length===1)
 await wait(()=>timings.length===1)
 assert.ok(timings[0].endpointMs>=550);assert.ok(timings[0].firstPlaybackMs>=timings[0].endpointMs);assert.equal(timings[0].recognition,'accepted');assert.equal(timings[0].asrMode,streaming?'stream':'batch')
 assert.equal(sent,1);assert.equal(streams.length,1);assert.equal(streams[0].track.stopped,true)
 await wait(()=>finishRemainder)
 audio[0].onended();await tick()
 assert.equal(streams.length,1,'microphone remains off between speech chunks')
 assert.equal(audio.length,1,'first audio available while remainder is still pending')
 finishRemainder();await wait(()=>audio.length===2)
 assert.equal(streams.length,1,'microphone remains off during remainder')
 audio[1].onended();await wait(()=>streams.length===2)
 assert.equal(streams[1].track.stopped,false)
 if(streaming){await wait(()=>contexts[1]?.processor?.onaudioprocess);const before=streamBytes;feed(0,2);feed(.16,4);await wait(()=>streamBytes>before)}
 main.click();await wait(()=>streams[1].track.stopped===true);assert.equal(streams[1].track.stopped,true)
 if(streaming){await wait(()=>cancelled);assert.equal(sent,1)}
 await tick();assert.equal(streams.length,2);assert.match(status.textContent,/Микрофон выключен/)
})
