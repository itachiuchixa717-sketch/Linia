import {createEndpoint} from './live-endpoint.mjs'
// User-triggered, local-only push-to-talk. Raw microphone PCM never leaves this
// loopback server and is not written to disk. Text follows the normal demo flow.
const MAX_SECONDS=12
export function resamplePCM(blocks,sourceRate,targetRate=16000){
  const count=blocks.reduce((n,b)=>n+b.length,0), source=new Float32Array(count)
  let offset=0
  for(const block of blocks){source.set(block,offset);offset+=block.length}
  const out=new Int16Array(Math.min(targetRate*MAX_SECONDS,Math.floor(count*targetRate/sourceRate)))
  for(let i=0;i<out.length;i++){
    const start=Math.floor(i*sourceRate/targetRate), end=Math.max(start+1,Math.floor((i+1)*sourceRate/targetRate))
    let sum=0;for(let j=start;j<end&&j<count;j++)sum+=source[j]
    const value=Math.max(-1,Math.min(1,sum/(end-start)))
    out[i]=Math.round(value*(value<0?32768:32767))
  }
  return out
}
// Stateful equivalent of resamplePCM for prefixes committed by the VAD.
// Preserves fractional resampling phase across 44.1k/48k audio callbacks.
export function createPCMResampler(sourceRate,targetRate=16000){
 let total=0,produced=0,offset=0,tail=new Float32Array(0)
 return block=>{
  const data=new Float32Array(tail.length+block.length)
  data.set(tail);data.set(block,tail.length);total+=block.length
  const limit=Math.min(targetRate*MAX_SECONDS,Math.floor(total*targetRate/sourceRate))
  const out=new Int16Array(limit-produced)
  for(let i=produced;i<limit;i++){
   const start=Math.floor(i*sourceRate/targetRate),end=Math.max(start+1,Math.floor((i+1)*sourceRate/targetRate))
   let sum=0;for(let j=start;j<end&&j<total;j++)sum+=data[j-offset]
   const value=Math.max(-1,Math.min(1,sum/(end-start)))
   out[i-produced]=Math.round(value*(value<0?32768:32767))
  }
  produced=limit
  const next=Math.min(total,Math.floor(produced*sourceRate/targetRate))
  tail=data.slice(next-offset);offset=next
  return out
 }
}

// One bounded loopback stream per utterance. Recognition never triggers a
// response or a CRM write until the finalized dual-ASR result is received.
export function createLiveASRStream({sampleRate,request=fetch,id=globalThis.crypto?.randomUUID?.()||('stream-'+Date.now()+'-'+Math.random().toString(36).slice(2))}){
 const resample=createPCMResampler(sampleRate)
 const controller=new AbortController()
 let pending=[],count=0,received=0,sent=false,failed=false,closed=false,queue=Promise.resolve(),cancelPromise=null
 function flush(){
  if(!count||failed||closed){pending=[];count=0;return}
  const pcm=new Int16Array(count);let at=0
  for(const part of pending){pcm.set(part,at);at+=part.length}
  pending=[];count=0
  // At most 12s of audio queued; each request is acknowledged before the next.
  queue=queue.then(async()=>{
   if(closed||failed)return
   try{
    sent=true
    const response=await post('chunk',pcm)
    if(!response.ok)throw Error('stream chunk unavailable')
    const result=await response.json()
    received+=pcm.byteLength
    if(result.received!==received)throw Error('stream acknowledgement mismatch')
   }catch{failed=true}
  })
 }
 function post(action,body=new Uint8Array(0)){
  return request('/live-asr-stream',{method:'POST',headers:{'Content-Type':'application/octet-stream','X-Linia-Stream':id,'X-Linia-Action':action},body,signal:action==='cancel'?AbortSignal.timeout(6000):AbortSignal.any([controller.signal,AbortSignal.timeout(10000)]),...(action==='cancel'?{keepalive:true}:{})})
 }
 function cancel(){
  if(cancelPromise)return cancelPromise
  closed=true;pending=[];count=0;controller.abort()
  cancelPromise=sent?post('cancel').catch(()=>{}):Promise.resolve()
  return cancelPromise
 }
 return {
  id,
  push(block){
   if(closed||failed)return
   const part=resample(block)
   if(part.length){pending.push(part);count+=part.length}
   if(count>=4000)flush()
  },
  async finish(){
   if(closed)return null
   flush();await queue
   if(failed||closed||received<8000){await cancel();return null}
   try{
    const response=await post('final')
    if(!response.ok)throw Error('stream final unavailable')
    const result=await response.json()
    if(result.streamed!==true||typeof result.text!=='string')throw Error('incomplete stream result')
    closed=true;return result
   }catch{await cancel();return null}
  },
  cancel
 }
}

// ASR outputs that differ only by a leading greeting/filler are equivalent.
export function resolveRecognition(result, {readOnlyConsensus=()=>false}={}){
 const text=String(result?.text||'').trim(),alternate=String(result?.alternate||'').trim()
 const normalized=v=>v.toLowerCase().replaceAll('ё','е').replace(/[^а-яa-z0-9]+/g,' ').trim()
 const core=v=>normalized(v).replace(/^(?:(?:алло|здравствуйте|здрасте|добрый день|доброе утро|добрый вечер|привет|ну|э|эм|извините|простите|пожалуйста|скажите|подскажите) +)+/,'').replace(/ (?:пожалуйста|извините|простите)$/,'').trim()
 // A short, purely read-only identity question can be answered safely even when
 // one recognizer loses a greeting. No stored facts or customer decisions change.
 const identity=v=>/^(?:это кто|кто это|кто вы|вы кто|кто говорит|кто звонит|с кем говорю|с кем я говорю|вы откуда|откуда вы|откуда звоните|что за организация|что за компания|зачем звоните|почему звоните|почему мне звоните|зачем мне звоните|почему вы мне звоните|зачем вы звоните|по какому поводу звоните|по какому вопросу звоните)$/.test(core(v))
 if(!text)return {kind:'empty'}
 if(!result.uncertain)return {kind:'accepted',text}
 if(alternate&&(normalized(text)===normalized(alternate)||(core(text)&&core(text)===core(alternate))))return {kind:'accepted',text:alternate.length>text.length?alternate:text}
 if(identity(text)&&(!alternate||identity(alternate)))return {kind:'accepted',text}
 if(alternate&&readOnlyConsensus(text,alternate))return {kind:'accepted',text}
 return {kind:'clarify',text,alternate,reply:'Извините, не совсем расслышал. Повторите, пожалуйста, этот вопрос.'}
}
// Split only at a natural sentence boundary; avoid short standalone greetings,
 // abbreviations, decimals and splitting a single thought mid-sentence.
export function splitReplySpeech(reply){
 const text=reply.trim()
 if(text.length<70)return [text]
 for(const match of text.matchAll(/[.!?…]\s+(?=[А-ЯЁA-Z])/g)){
   const end=match.index+1, first=text.slice(0,end), rest=text.slice(end).trimStart()
   if(first.length<25||first.length>150||rest.length<25)continue
   if((first.match(/[А-Яа-яЁёA-Za-z]+/g)||[]).length<4)continue
   if(match[0][0]==='.'&&(!/[а-яё]{4,}\.$/u.test(first)||/(?:^|\s)(?:тыс|млн|млрд|мин|сек|руб|коп|напр|прим|проч|доп)\.$/iu.test(first)))continue
   return [first,rest]
 }
 return [text]
}
// Sequential inference, overlapping only the next inference with playback.
// Wrapping the prefetched result prevents unhandled rejection while audio plays.
export async function prepareReplySpeech(reply,synthesize,isCurrent=()=>true){
 const [first,rest]=splitReplySpeech(reply)
 const audio=await synthesize(first)
 const next=rest&&isCurrent()?Promise.resolve().then(()=>isCurrent()?synthesize(rest):null).then(audio=>({audio}),error=>({error})):null
 return {audio,next}
}
// Explicit user action only; no microphone, audio or CRM input is requested.
export function wireVoicePrepare({button,status,request=fetch}){
 let preparing=false
 button.addEventListener('click',async ()=>{
   if(preparing)return
   preparing=true;button.disabled=true
   status.textContent='Готовлю голосовые модели на компьютере… Можно продолжать текстом.'
   try{
     const r=await request('/live-prepare',{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:new Uint8Array(0),signal:AbortSignal.timeout(100000)})
     if(!r.ok)throw Error('Локальные голосовые модели не готовы.')
     const data=await r.json()
     if(!data.prepared)throw Error('Подготовка не подтверждена.')
     status.textContent='Голос подготовлен. Нажмите «Начать разговор», когда будете готовы. Через две минуты бездействия модели выгружаются.'
   }catch(e){status.textContent='Не удалось подготовить голос. Можно повторить или продолжить текстом.'}
   finally{preparing=false;button.disabled=false}
 })
}
export function wireLiveMic({button,status,sendText,onUncertain=()=>{},beforeStart=()=>{},shouldContinue=()=>true,manualButton,playButton,readOnlyConsensus=()=>false,onTiming=()=>{}}){
 let mode=null,phase='idle',generation=0,recording=null,player=null,objectUrl=null,controller=null,streamCapable=false,streamingTurn=null
 const message=text=>{status.textContent=text}
 function controls(){
  button.textContent=mode?'Завершить разговор':'Начать разговор'
  button.disabled=false
  if(manualButton){
   manualButton.textContent=mode==='manual'&&phase==='listening'?'Завершить реплику':'Ручная реплика'
   manualButton.disabled=mode==='continuous'||mode==='manual'&&phase!=='listening'
  }
  if(playButton)playButton.hidden=phase!=='waiting-play'
 }
 const current=id=>mode!==null&&generation===id
 function phaseTo(value,text){phase=value;if(text)message(text);controls()}
 async function releaseCapture(r=recording){
  if(!r)return
  if(recording===r)recording=null
  clearTimeout(r.timer)
  try{r.processor.disconnect();r.source.disconnect()}catch{}
  r.stream.getTracks().forEach(t=>t.stop())
  r.endpoint?.reset()
  try{if(r.context.state!=='closed')await r.context.close()}catch{}
 }
 function clearPlayer(){
  if(player){player.onended=player.onerror=null;player.pause();player=null}
  if(objectUrl){URL.revokeObjectURL(objectUrl);objectUrl=null}
 }
 function stop(text='Разговор завершён. Микрофон выключен.'){
  generation++;mode=null;controller?.abort();controller=null
  if(streamingTurn){void streamingTurn.cancel();streamingTurn=null}
  const r=recording;recording=null
  if(r){r.blocks.length=0;void r.liveStream?.cancel();void releaseCapture(r)}
  clearPlayer();phaseTo('idle',text)
 }
 async function continueListening(id){
  if(!current(id))return
  clearPlayer()
  if(mode==='continuous'&&shouldContinue()){await capture(id)}
  else stop('Реплика завершена. Микрофон выключен.')
 }
 async function speak(reply,id,timing){
  if(!current(id))return
  if(typeof reply!=='string'||!reply.trim()){await continueListening(id);return}
  phaseTo('processing','Готовлю локальный ответ…')
  const synthesize=async text=>{
   const response=await fetch('/live-tts',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text}),signal:AbortSignal.any([controller.signal,AbortSignal.timeout(60000)])})
   if(!response.ok)throw Error('Ответ есть в чате, озвучивание недоступно.')
   return response.blob()
  }
  const ttsStarted=performance.now()
  const prepared=await prepareReplySpeech(reply,synthesize,()=>current(id))
  if(timing)timing.ttsMs=Math.round(performance.now()-ttsStarted)
  if(!current(id))return
  async function playPart(blob,next){
   if(!current(id))return
   clearPlayer()
   objectUrl=URL.createObjectURL(blob);player=new Audio(objectUrl)
   player.onended=async ()=>{
    if(!current(id))return
    if(!next){await continueListening(id);return}
    clearPlayer()
    phaseTo('processing','Готовлю продолжение ответа. Микрофон выключен.')
    const result=await next
    if(!current(id))return
    if(result.error||!result.audio){stop('Озвучивание продолжения недоступно. Полный ответ остался в чате.');return}
    try{await playPart(result.audio,null)}catch{if(current(id))stop('Звук недоступен. Ответ остался в чате.')}
   }
   player.onerror=()=>{if(current(id))stop('Звук недоступен. Ответ остался в чате.')}
   phaseTo('speaking','Оператор отвечает. Микрофон выключен.')
   try{await player.play();if(timing){onTiming({...timing,firstPlaybackMs:Math.round(timing.endpointMs+performance.now()-timing.identifiedAt)});timing=null}}
   catch{if(current(id))phaseTo('waiting-play','Нажмите «Воспроизвести ответ». Микрофон выключен.')}
  }
  await playPart(prepared.audio,prepared.next)
 }
 async function processTurn(r,blocks,endpointMs=0){
  const id=r.id
  if(recording!==r||!current(id))return
  phaseTo('processing','Распознаю локально. Микрофон выключен.')
  const timing={endpointMs,identifiedAt:performance.now()}
  const pcm=resamplePCM(blocks,r.rate)
  // The bounded PCM copy exists only for batch fallback; raw input blocks
  // are released locally before awaiting recognition.
  blocks.length=0;r.blocks.length=0
  await releaseCapture(r)
  if(!current(id))return
  try{
   if(pcm.length<4000){await r.liveStream?.cancel();if(mode==='continuous')await continueListening(id);else stop('Реплика слишком короткая.');return}
   controller=new AbortController()
   const asrStarted=performance.now()
   let result=null
   if(r.liveStream){
    streamingTurn=r.liveStream
    result=await r.liveStream.finish()
    if(streamingTurn===r.liveStream)streamingTurn=null
   }
   if(!current(id))return
   if(!result){
    const recognized=await fetch('/live-asr',{method:'POST',headers:{'Content-Type':'application/octet-stream',...(r.liveStream?{'X-Linia-Stream':r.liveStream.id}:{})},body:pcm,signal:AbortSignal.any([controller.signal,AbortSignal.timeout(60000)])})
    if(!recognized.ok)throw Error('Распознавание недоступно')
    result=await recognized.json()
   }
   timing.asrMode=result.streamed?'stream':'batch'
   timing.asrMs=Math.round(performance.now()-asrStarted)
   if(!current(id))return
   const decisionStarted=performance.now()
   const resolved=resolveRecognition(result,{readOnlyConsensus})
   let reply
   if(resolved.kind==='empty'){reply='Не расслышал вас. Повторите, пожалуйста.'}
   else if(resolved.kind==='clarify'){onUncertain(resolved);reply=resolved.reply}
   else{message('Распознано: '+resolved.text);reply=await sendText(resolved.text)}
   timing.decisionMs=Math.round(performance.now()-decisionStarted)
   timing.recognition=resolved.kind
   if(!current(id))return
   await speak(reply,id,timing)
  }catch(error){if(current(id))stop(error.message||'Локальный звук недоступен. Продолжите текстом.')}
 }
 async function capture(id){
  if(!current(id))return
  phaseTo('starting','Подключаю микрофон…')
  let stream,context
  try{
   if(!navigator.mediaDevices?.getUserMedia)throw Error('Микрофон недоступен в этом браузере.')
   stream=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:true,noiseSuppression:true,autoGainControl:true},video:false})
   if(!current(id)){stream.getTracks().forEach(t=>t.stop());return}
   context=new AudioContext()
   await context.resume()
   if(!current(id)){stream.getTracks().forEach(t=>t.stop());await context.close();return}
   const source=context.createMediaStreamSource(stream),processor=context.createScriptProcessor(4096,1,1),mute=context.createGain()
   mute.gain.value=0
   const rate=context.sampleRate
   const liveStream=streamCapable&&mode==='continuous'?createLiveASRStream({sampleRate:rate}):null
   const endpoint=mode==='continuous'?createEndpoint({sampleRate:rate,endSilenceMs:550,onCommittedPCM:liveStream?block=>liveStream.push(block):null}):null
   const r=recording={id,stream,context,source,processor,rate,blocks:[],samples:0,endpoint,liveStream}
   processor.onaudioprocess=e=>{
    if(recording!==r||!current(id)||phase!=='listening')return
    const input=e.inputBuffer.getChannelData(0)
    if(endpoint){
     const event=endpoint.push(input)
     if(event?.type==='speech')message('Слушаю… Ответ начнётся после паузы.')
     else if(event?.type==='utterance')void processTurn(r,event.blocks,event.silenceMs||0)
     else if(event?.type==='timeout')stop('Не услышал речь. Разговор остановлен, микрофон выключен.')
    }else{
     const remaining=rate*MAX_SECONDS-r.samples
     if(remaining>0){const part=input.slice(0,remaining);r.samples+=part.length;r.blocks.push(part)}
     if(r.samples>=rate*MAX_SECONDS)void processTurn(r,r.blocks)
    }
   }
   source.connect(processor);processor.connect(mute);mute.connect(context.destination)
   if(!endpoint)r.timer=setTimeout(()=>void processTurn(r,r.blocks),MAX_SECONDS*1000)
   phaseTo('listening',endpoint?'Говорите. Окончание реплики определю автоматически.':'Говорите до 12 секунд, затем нажмите «Завершить реплику».')
  }catch(error){
   stream?.getTracks().forEach(t=>t.stop())
   if(context&&context.state!=='closed')try{await context.close()}catch{}
   if(current(id))stop(error.message||'Микрофон недоступен.')
  }
 }
 async function start(kind){
  if(mode)return
  mode=kind;const id=++generation
  phaseTo('starting','Проверяю локальные модели…')
  try{
   await beforeStart()
   if(!current(id))return
   const capability=await fetch('/live-status',{cache:'no-store'}).then(r=>r.json())
   if(!current(id))return
   if(!capability.asr||!capability.tts)throw Error('Локальные Vosk или Silero не установлены; продолжите текстом.')
   streamCapable=capability.streaming===true
   await capture(id)
  }catch(error){if(current(id))stop(error.message||'Не удалось начать разговор.')}
 }
 button.addEventListener('click',()=>{if(mode)stop();else void start('continuous')})
 manualButton?.addEventListener('click',()=>{if(mode==='manual'&&recording)void processTurn(recording,recording.blocks);else if(!mode)void start('manual')})
 playButton?.addEventListener('click',async ()=>{
  if(phase!=='waiting-play'||!player)return
  const id=generation
  try{await player.play();if(current(id))phaseTo('speaking','Оператор отвечает. Микрофон выключен.')}
  catch{if(current(id))stop('Не удалось воспроизвести звук. Ответ остался в чате.')}
 })
 window.addEventListener('pagehide',()=>stop())
 controls()
}
