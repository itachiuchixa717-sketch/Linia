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
// ASR outputs that differ only by a leading greeting/filler are equivalent.
export function resolveRecognition(result){
 const text=String(result?.text||'').trim(),alternate=String(result?.alternate||'').trim()
 const normalized=v=>v.toLowerCase().replaceAll('ё','е').replace(/[^а-яa-z0-9]+/g,' ').trim()
 const core=v=>normalized(v).replace(/^(?:(?:алло|здравствуйте|здрасте|добрый день|доброе утро|добрый вечер|привет|ну|э|эм) +)+/,'').trim()
 if(!text)return {kind:'empty'}
 if(!result.uncertain)return {kind:'accepted',text}
 if(alternate&&(normalized(text)===normalized(alternate)||(core(text)&&core(text)===core(alternate))))return {kind:'accepted',text:alternate.length>text.length?alternate:text}
 return {kind:'clarify',text,alternate,reply:'Извините, не совсем расслышал. Повторите, пожалуйста, этот вопрос.'}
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
     status.textContent='Голос подготовлен. Нажмите «Начать реплику», когда будете готовы. Через две минуты бездействия модели выгружаются.'
   }catch(e){status.textContent='Не удалось подготовить голос. Можно повторить или продолжить текстом.'}
   finally{preparing=false;button.disabled=false}
 })
}
export function wireLiveMic({button,status,sendText,onUncertain=()=>{},beforeStart=()=>{}}){
  let recording=null,busy=false,player=null,pendingPlayback=false
  const message=text=>{status.textContent=text}
  button.textContent='🎙 Начать реплику'
  async function finish(){
    if(!recording)return
    const r=recording;recording=null;busy=true;button.disabled=true
    clearTimeout(r.timer)
    r.processor.disconnect();r.source.disconnect();r.stream.getTracks().forEach(t=>t.stop())
    await r.context.close()
    try{
      message('Распознаю локально…')
      const pcm=resamplePCM(r.blocks,r.rate)
      r.blocks.length=0
      if(pcm.length<4000){message('Реплика слишком короткая. Попробуйте снова.');return}
      const recognized=await fetch('/live-asr',{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:pcm,signal:AbortSignal.timeout(60000)})
      if(!recognized.ok)throw Error('Распознавание недоступно')
      const result=await recognized.json()
      const resolved=resolveRecognition(result)
      if(resolved.kind==='empty'){message('Не расслышал. Повторите или введите текст.');return}
      let reply
      if(resolved.kind==='clarify'){
        onUncertain(resolved)
        message('Неуверенное распознавание. Оператор уточняет голосом.')
        reply=resolved.reply
      }else{
        message('Распознано: '+resolved.text)
        reply=await sendText(resolved.text)
      }
      if(typeof reply!=='string'||!reply.trim())return
      message('Готовлю локальный ответ…')
      const response=await fetch('/live-tts',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text:reply}),signal:AbortSignal.timeout(60000)})
      if(!response.ok)throw Error('Ответ есть в чате, озвучивание недоступно')
      const url=URL.createObjectURL(await response.blob())
      player=new Audio(url)
      player.onended=player.onerror=()=>{URL.revokeObjectURL(url);player=null;pendingPlayback=false;button.textContent='🎙 Начать реплику';button.disabled=false;message('Готов к следующей реплике. При необходимости отредактируйте расшифровку в поле текста.')}
      try{await player.play();message('Оператор отвечает…')}
      catch{pendingPlayback=true;button.textContent='▶ Воспроизвести ответ';button.disabled=false;message('Нажмите, чтобы услышать ответ.')}
    }catch(error){message(error.message||'Локальный звук недоступен. Продолжите текстом.')}
    finally{busy=false;if(!pendingPlayback)button.textContent='🎙 Начать реплику';if(!player)button.disabled=false}
  }
  button.addEventListener('click',async ()=>{
    if(recording){void finish();return}
    if(pendingPlayback&&player){try{await player.play();pendingPlayback=false;button.disabled=true;message('Оператор отвечает…')}catch{message('Не удалось воспроизвести; ответ есть в чате.');player.onerror?.()}return}
    if(busy||player)return
    busy=true;button.disabled=true
    let stream,context
    try{
      await beforeStart()
      if(!navigator.mediaDevices?.getUserMedia)throw Error('Микрофон недоступен в этом браузере')
      const capability=await fetch('/live-status',{cache:'no-store'}).then(r=>r.json())
      if(!capability.asr||!capability.tts)throw Error('Локальные Vosk или Silero не установлены; продолжите текстом')
      stream=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:true,noiseSuppression:true,autoGainControl:true},video:false})
      context=new AudioContext()
      await context.resume()
      const source=context.createMediaStreamSource(stream),processor=context.createScriptProcessor(4096,1,1),mute=context.createGain()
      mute.gain.value=0
      const r=recording={stream,context,source,processor,rate:context.sampleRate,blocks:[],samples:0}
      processor.onaudioprocess=e=>{
        if(recording!==r)return
        const input=e.inputBuffer.getChannelData(0),remaining=r.rate*MAX_SECONDS-r.samples
        if(remaining>0){const part=input.slice(0,remaining);r.samples+=part.length;r.blocks.push(part)}
        if(r.samples>=r.rate*MAX_SECONDS)void finish()
      }
      source.connect(processor);processor.connect(mute);mute.connect(context.destination)
      r.timer=setTimeout(()=>void finish(),MAX_SECONDS*1000)
      button.textContent='⏹ Завершить реплику';message('Говорите. Максимум 12 секунд; нажмите ещё раз для завершения.')
      button.disabled=false
    }catch(error){stream?.getTracks().forEach(t=>t.stop());if(context&&context.state!=='closed')void context.close();message(error.message||'Микрофон недоступен');button.disabled=false}
    finally{busy=false}
  })
  window.addEventListener('pagehide',()=>{if(recording){clearTimeout(recording.timer);recording.stream.getTracks().forEach(t=>t.stop());void recording.context.close();recording.blocks.length=0;recording=null}player?.pause()})
}
