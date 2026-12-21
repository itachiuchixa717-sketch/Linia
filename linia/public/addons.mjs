// Hold only generated audio in this window. Identity is the immutable saved
// profile object. Replacing the profile invalidates everything, including pending work.
export function phraseBuffer(fetchClip,max=24){
  let owner,epoch=0
  const clips=new Map(),pending=new Map()
  function reset(){
    epoch++;owner=undefined
    clips.clear()
    for(const job of pending.values())job.cancel.abort()
    pending.clear()
  }
  function keep(profile,phrase,clip){
    if(!profile||!clip?.size||clip.size>2800000)return
    if(owner!==profile){reset();owner=profile}
    clips.delete(phrase);clips.set(phrase,clip)
    while(clips.size>max)clips.delete(clips.keys().next().value)
  }
  function has(profile,phrase){return profile===owner&&clips.has(phrase)}
  function get(profile,phrase,signal){
    if(signal?.aborted)return Promise.resolve(null)
    if(owner!==profile){reset();owner=profile}
    if(has(profile,phrase)){
      const clip=clips.get(phrase)
      keep(profile,phrase,clip)
      return Promise.resolve(clip)
    }
    const progress=pending.get(phrase)
    if(progress)return progress.promise
    const cancel=new AbortController(),stamp=epoch
    const abort=()=>cancel.abort()
    signal?.addEventListener('abort',abort,{once:true})
    const job={cancel}
    job.promise=Promise.resolve().then(()=>cancel.signal.aborted?null:fetchClip(profile,phrase,cancel.signal))
      .then(blob=>{
        if(stamp!==epoch||cancel.signal.aborted||!blob?.size)return null
        keep(profile,phrase,blob)
        return blob
      }).catch(()=>null).finally(()=>{
        if(pending.get(phrase)===job)pending.delete(phrase)
        signal?.removeEventListener('abort',abort)
      })
    pending.set(phrase,job)
    return job.promise
  }
  return {get,keep,has,reset}
}

export function voiceStudio($,storage,cfg,save,silence,notify,clearPreview,profileChanged){
  const key='my-voice-v1',info=text=>$('sampleInfo').textContent=text
  let saved,draft,rec,waiting=false,busy=false,tick,timer,seq=0
  let latest=null,previous=null,directReady=false,edited=false
  const trials=new Map()
  const sliders=['myTempo','myPitch','myExpression']
  const players=['myOriginal','myExcerpt','myPrevious','myResult','takeAudio']
  const blobs=new Map()
  let fallback
  function note(id,msg=''){
    $(id+'Note').hidden=!msg
    $(id+'Note').textContent=msg
  }
  function stopOther(){
    const active=fallback
    fallback=null
    if(!active)return
    active.ctx.close().catch(()=>{})
    $(active.id+'Alt').textContent='Послушать другим способом'
  }
  function playbackError(id,blocked=false){
    if(!blobs.has(id))return
    $(id+'Alt').hidden=false
    note(id,blocked?'Нажмите ▶ на дорожке. Браузер не запустил звук автоматически.':
      'Проигрыватель не смог открыть звук. Попробуйте другую кнопку ниже.')
  }
  async function alternate(id){
    if(fallback?.id===id){stopOther();return}
    const blob=blobs.get(id)
    if(!blob)return
    stopOther()
    for(const key of players)$(key).pause()
    const node=$(id)
    if(node.muted||node.volume===0){note(id,'Звук выключен на самой дорожке. Включите его у значка динамика.');return}
    const session={id}
    try{
      session.ctx=new window.AudioContext()
      fallback=session
      $(id+'Alt').textContent='Остановить'
      const ctx=session.ctx
      const resumed=ctx.resume()
      const [buffer]=await Promise.all([blob.arrayBuffer().then(data=>ctx.decodeAudioData(data)),resumed])
      if(fallback!==session)return
      if(ctx.state!=='running')throw Error()
      const source=ctx.createBufferSource(),gain=ctx.createGain()
      source.buffer=buffer
      gain.gain.value=node.volume
      source.connect(gain);gain.connect(ctx.destination)
      source.onended=()=>{if(fallback===session)stopOther()}
      source.start();note(id)
    }catch{
      if(fallback&&fallback!==session)return
      if(fallback===session)stopOther()
      if(blobs.get(id)===blob)note(id,'Нет звука. Проверьте устройство вывода и громкость приложения в Windows.')
    }
  }
  const field=(id,blob)=>{
    const node=$(id)
    if(blob&&blobs.get(id)===blob&&!node.error)return
    if(fallback?.id===id)stopOther()
    node.pause()
    if(node.src)URL.revokeObjectURL(node.src)
    node.removeAttribute('src');node.hidden=!blob
    $(id+'Alt').hidden=true
    note(id)
    if(id==='myOriginal')$('myOriginalBox').hidden=!blob
    if(blob){
      blobs.set(id,blob)
      node.src=URL.createObjectURL(blob)
    }else blobs.delete(id)
  }
  function listen(first){
    const node=$('myResult')
    if(node.ownerDocument.visibilityState==='hidden'||!$('myOriginal').paused||!$('myExcerpt').paused||!$('myPrevious').paused||fallback)return
    const src=node.src
    try{
      node.currentTime=0
      node.play()?.catch(e=>{
        if(e.name!=='AbortError'&&latest===first&&src===node.src)playbackError('myResult',e.name==='NotAllowedError')
      })
    }catch{playbackError('myResult')}
  }
  function resetComparison(){
    latest=previous=null
    $('myResults').hidden=$('myPreviousBox').hidden=true
    progress()
    for(const id of ['myResult','myPrevious']){
      field(id,null)
      $(id+'Info').hidden=true
    }
  }
  function displayVariant(id,name,variant){
    field(id,variant.audio)
    $(id+'Info').hidden=false
    $(id+'Info').textContent=name+' · '+variant.label+(variant.device==='gpu'?' · NVIDIA':variant.device==='cpu'?' · процессор':'')+(variant.elapsed!=null?' · подготовка '+(variant.elapsed/1000).toFixed(2).replace('.',',')+' с':'')
  }
  function progress(text=''){
    $('myProgress').hidden=!text
    $('myProgress').textContent=text
  }
  function direct(){return $('myEngine').value==='direct'}
  // 20 ms of mono PCM16 at 22050 Hz is 882 bytes, exactly 1176 base64 characters.
  // Keep the entire reference in storage. Only the approved offsets are persisted.
  const windowSize=400,frameChars=1176
  let effective,quickReady=false,multiReady=false,offers=[],positions=[],excerptKey=''
  function locate(reference){
    if(typeof reference!=='string'||reference.length<windowSize*frameChars||reference.length>5500000)return []
    let raw
    try{raw=atob(reference)}catch{return []}
    const n=Math.floor(raw.length/882),levels=[],clips=[]
    for(let i=0;i<n;i++){
      let total=0,dc=0,peak=0
      for(let j=i*882;j<(i+1)*882;j+=2){
        const x=(raw.charCodeAt(j)|raw.charCodeAt(j+1)<<8)<<16>>16
        dc+=x;total+=x*x;peak=Math.max(peak,Math.abs(x))
      }
      levels.push(Math.sqrt(Math.max(0,total/441-(dc/441)**2))/32768)
      clips.push(peak>32500?1:0)
    }
    const p95=[...levels].sort((a,b)=>a-b)[Math.floor(n*.95)]
    if(!(p95>=.002))return []
    const active=[0],hot=[0]
    for(let i=0;i<n;i++){
      active.push(active[i]+(levels[i]>Math.max(.001,p95*.10)?1:0))
      hot.push(hot[i]+clips[i])
    }
    // Reserve disjoint areas so the two candidates aren't nearly identical.
    const areas=Math.min(3,Math.floor(n/windowSize)),picked=[]
    for(let k=0;k<areas;k++){
      let best=-Infinity,at=-1
      for(let start=Math.floor(n*k/areas);start+windowSize<=Math.floor(n*(k+1)/areas);start+=4){
        const end=start+windowSize,v=active[end]-active[start],clipped=hot[end]-hot[start]
        if(v<165||clipped>40)continue
        const boundary=(levels[start]+levels[start+1]+levels[end-2]+levels[end-1])/(4*p95)
        const score=Math.min(v,320)-clipped*4-100*boundary
        if(score>best){best=score;at=start}
      }
      if(at>=0)picked.push(at)
    }
    return picked
  }
  function rawFor(original,frames){
    if(!frames?.length)return original
    return frames.map(i=>original.slice(i*frameChars,(i+windowSize)*frameChars)).join('')
  }
  function runtimeProfile(item){
    if(!item||item.prosody?.engine!=='direct'||!item.clipFrames?.length)return item
    const frames=item.clipFrames
    if(!Array.isArray(frames)||frames.length!==(item.prosody.windows??1)||frames.length>3||
      frames.some(i=>!Number.isInteger(i)||i<0||(i+windowSize)*frameChars>item.reference.length))return null
    return {...item,reference:rawFor(item.reference,frames)}
  }
  function waveExcerpt(encoded){
    const raw=atob(encoded),buf=new ArrayBuffer(44+raw.length),view=new DataView(buf)
    const data=new Uint8Array(buf)
    data.set(new TextEncoder().encode('RIFF    WAVEfmt '),0)
    view.setUint32(4,36+raw.length,true);view.setUint32(16,16,true)
    view.setUint16(20,1,true);view.setUint16(22,1,true)
    view.setUint32(24,22050,true);view.setUint32(28,44100,true)
    view.setUint16(32,2,true);view.setUint16(34,16,true)
    data.set(new TextEncoder().encode('data'),36);view.setUint32(40,raw.length,true)
    for(let i=0;i<raw.length;i++)data[44+i]=raw.charCodeAt(i)
    return new Blob([buf],{type:'audio/wav'})
  }
  function loadClips(item){
    resetTake()
    positions=item?locate(item.reference):[]
    offers=[];excerptKey=''
    field('myExcerpt',null)
    $('myClipBox').hidden=$('myCompareClips').hidden=true
    for(const id of ['myClip','myClipOther'])$(id).replaceChildren()
  }
  function setOptions(id,items,preferred){
    const select=$(id)
    select.replaceChildren(...items.map(item=>new window.Option(item.title,item.key)))
    if(items.some(x=>x.key===preferred))select.value=preferred
  }
  function showClip(other=$('myClipOther').value){
    const key=$('myClip').value
    const frames=offers.find(x=>x.key===key)?.frames||[]
    const rest=offers.filter(x=>x.key!==key)
    setOptions('myClipOther',rest,other)
    $('myClipOtherBox').hidden=$('myCompareClips').hidden=!direct()||!rest.length
    if(excerptKey!==key){
      field('myExcerpt',frames.length?waveExcerpt(rawFor(draft.reference,frames)):null)
      excerptKey=key
    }
    $('myClipHelp').textContent=frames.length>1?
      'Внизу можно прослушать исходные отрывки подряд. Модель сравнит их тембр и возьмёт интонационный образец из одного отрывка.':
      frames.length?'Ниже — 8 секунд оригинала. После сравнения сохраните тот вариант, который больше похож на вас.':
      'Модель сама выберет 8 секунд. Чтобы послушать конкретный отрывок, выберите время в списке.'
  }
  function clipMenu(frames){
    const range=i=>(i/50).toLocaleString('ru-RU')+'–'+((i+windowSize)/50).toLocaleString('ru-RU')+' с'
    offers=[{key:'',frames:[],title:'Автоматически'}]
    if(direct()){
      const pinned=draft?.clipFrames
      const valid=pinned?.length&&runtimeProfile(draft)?.prosody?.engine==='direct'
      if(multiReady&&positions.length>1)offers.push({key:positions.join(','),frames:positions,title:'По нескольким отрывкам · '+positions.length})
      for(const i of positions)offers.push({key:String(i),frames:[i],title:range(i)})
      if(valid&&!offers.some(x=>x.key===pinned.join(',')))offers.push({key:pinned.join(','),frames:pinned,title:'Сохранённые отрывки'})
    }
    $('myClipBox').hidden=offers.length<2
    setOptions('myClip',offers,frames?.join(',')||'')
    showClip()
  }
  function tuning(style=$('myStyle').value,key=$('myClip').value,quick=$('myQuick').value==='quick'){
    const speed=$('myTempo').valueAsNumber
    const shift=$('myPitch').valueAsNumber
    const range=$('myExpression').valueAsNumber
    const rates=[Math.round(100*speed)+'%',(shift>0?'+':'')+shift.toLocaleString('ru-RU')+' полут.',range+'%']
    sliders.forEach((s,i)=>$(s+'Value').textContent=rates[i])
    if(direct()){
      const choice=offers.find(x=>x.key===key)
      const clipFrames=choice?.frames||[]
      const prosody={engine:'direct',style}
      if(clipFrames.length>1)prosody.windows=clipFrames.length
      if(quick)prosody.quick=true
      return {speed,prosody,clipFrames,label:(quick?'Быстрый':'Обычный')+' · '+(style==='adaptive'?'По смыслу фразы':style==='happy'?'Приветливо':'Спокойно')+' · '+rates[0]+(key?' · '+choice.title:' · Автоматически')}
    }
    return {speed,prosody:{shift,range},label:'Перенос тембра · '+rates.join(' · ')}
  }
  function tuneSample(item,reset=false,engine){
    const native=item.prosody?.engine==='direct'
    $('myEngine').value=engine||(native||(directReady&&!item.voiceMode)?'direct':'tone')
    const useDirect=direct()
    clipMenu(reset?[]:item.clipFrames)
    $('myMethod').hidden=!directReady&&!useDirect
    $('myStyleBox').hidden=$('myMethodInfo').hidden=$('myCompare').hidden=!useDirect
    $('oldVoiceControls').hidden=useDirect
    $('myQuickBox').hidden=$('myCompareSpeed').hidden=!useDirect||!quickReady
    $('myQuick').value=!reset&&native&&item.prosody.quick?'quick':'normal'
    $('myStyle').value=!reset&&native?(item.prosody.style||'neutral'):'adaptive'
    $('myTempo').min=useDirect?'.85':'.7'
    $('myTempo').max=useDirect?'1.15':'1.4'
    $('myTempo').value=useDirect?(!reset&&native?item.speed:Math.min(1.05,Math.max(.92,item.baseSpeed||.98))):
      reset||native?item.baseSpeed??item.speed:item.speed
    $('myPitch').value=reset?0:item.prosody?.shift??0
    $('myExpression').value=reset?100:item.prosody?.range??100
    tuning()
  }
  function setDirect(ready,multi=false,quick=false){
    quickReady=!!quick
    multiReady=!!multi
    directReady=!!ready
    if(draft&&!busy&&!latest&&!edited)tuneSample(draft)
    if(directReady)$('myMethod').hidden=false
    controls()
  }
  function change(){edited=true;progress();tuning();controls()}
  for(const slider of sliders)$(slider).oninput=change
  $('myQuick').onchange=change
  $('myStyle').onchange=change
  $('myClip').onchange=()=>{showClip();change()}
  $('myClipOther').onchange=()=>progress()
  $('myEngine').onchange=()=>{if(draft)tuneSample(draft,false,$('myEngine').value);change()}
  $('myReset').onclick=()=>{if(draft)tuneSample(draft,true,$('myEngine').value);change()}
  $('myPreviewText').oninput=()=>{resetComparison();controls()}
  for(const id of players){
    $(id).onplay=()=>{
      stopOther()
      for(const other of players)if(other!==id)$(other).pause()
    }
    $(id).onplaying=()=>{note(id);$(id+'Alt').hidden=true}
    $(id).onerror=()=>{if($(id).error)playbackError(id)}
    if($(id+'Alt'))$(id+'Alt').onclick=()=>alternate(id)
  }
  let cloudJob,cloudUrl
  let pairJob,pairUrls=[],pair=[]
  function showPair(rows){
    if(fallback?.id.startsWith('pairTrack'))stopOther()
    for(let i=0;i<2;i++)blobs.delete('pairTrack'+i)
    for(const url of pairUrls)window.URL.revokeObjectURL(url)
    pairUrls=[];pair=rows
    const root=$('pairResults')
    root.replaceChildren();root.hidden=!rows.length
    for(const [i,row] of rows.entries()){
      const make=tag=>root.ownerDocument.createElement(tag)
      const box=make('div'),label=make('b'),audio=make('audio'),download=make('a'),use=make('button'),meta=make('small')
      box.className='stack';label.textContent=row.label
      const url=window.URL.createObjectURL(row.audio)
      pairUrls.push(url)
      audio.controls=true;audio.preload='metadata';audio.src=url
      audio.id='pairTrack'+i
      const alt=make('button'),notice=make('small')
      alt.type='button';alt.id=audio.id+'Alt';alt.textContent='Послушать другим способом'
      notice.id=audio.id+'Note';notice.hidden=true
      blobs.set(audio.id,row.audio)
      alt.onclick=()=>{
        for(const other of root.querySelectorAll('audio'))other.pause()
        return alternate(audio.id)
      }
      audio.onplay=()=>{stopOther();for(const other of root.querySelectorAll('audio'))if(other!==audio)other.pause()}
      meta.textContent=(row.device==='gpu'?'NVIDIA':'Процессор')+' · синтез '+(row.elapsed/1000).toFixed(1)+' с'
      download.href=url;download.download='Линия — вариант '+(i+1)+'.wav';download.textContent='Скачать WAV · '+(i+1)
      use.type='button';use.textContent='Включить вариант '+(i+1)
      use.onclick=async()=>{
        if(busy||rec||waiting||!saved||saved!==draft||!pair.includes(row))return
        busy=true;controls()
        try{
          const next={...saved,preparedClips:[],prosody:row.prosody,clipFrames:row.clipFrames,speed:row.speed,voiceMode:'direct'}
          const profile=runtimeProfile(next)
          if(!profile)throw Error()
          await storage('readwrite',s=>s.put(next,key))
          saved=draft=next;effective=profile
          cfg.ownEnabled=true;cfg.neural=$('neural').checked=false;cfg.sound=$('sound').checked=true
          resetTake();resetComparison();tuneSample(next);profileChanged?.(row);clearPreview?.()
          $('pairState').textContent=save()?'Включён вариант '+(i+1)+' · '+row.label:'Профиль записан. Не удалось сохранить включение звука.'
        }catch{$('pairState').textContent='Не удалось сохранить выбор.'}
        finally{busy=false;controls()}
      }
      box.append(label,audio,alt,notice,meta,download,use);root.append(box)
    }
  }
  $('pairStop').onclick=()=>pairJob?.abort()
  function resetTake(){
    field('takeAudio',null)
    $('takeFile').hidden=true
    $('takeFile').removeAttribute('href')
    $('takeInfo').textContent='Быстрый синтез по сохранённому образцу. Каждый запуск создаёт звук заново.'
  }
  $('pairText').oninput=resetTake
  $('liveTake').onclick=async()=>{
    const text=$('pairText').value.trim(),state=$('takeInfo')
    if(busy||rec||waiting||!saved||saved!==draft||!positions.length)return
    if(!text)return state.textContent='Введите текст.'
    resetTake()
    busy=true;pairJob=new AbortController();controls()
    const current=effective?.prosody?.engine==='direct'?effective:null
    const prosody={engine:'direct',quick:true,style:current?.prosody.style||'adaptive',windows:current?.prosody.windows||1,fresh:true}
    const began=Date.now()
    state.textContent='Создаю новую озвучку на ноутбуке…'
    try{
      const r=await fetch('/speak',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({text,reference:current?.reference||rawFor(saved.reference,positions.slice(0,1)),prosody,speed:current?.speed||saved.baseSpeed||1}),
        signal:AbortSignal.any([pairJob.signal,AbortSignal.timeout(85000)])})
      if(!r.ok)throw Error()
      const audio=await r.blob()
      if(audio.size<10000||pairJob.signal.aborted)throw Error()
      const timing=new DataView(await audio.slice(-12).arrayBuffer())
      if(timing.getUint32(0)!==0x6c6d7331||timing.getUint32(4,true)!==4)throw Error()
      field('takeAudio',audio)
      $('takeFile').href=$('takeAudio').src
      $('takeFile').hidden=false
      const seconds=ms=>(ms/1000).toFixed(2).replace('.',',')+' с'
      state.textContent=(r.headers.get('X-Linia-Device')==='gpu'?'NVIDIA':'Процессор')+' · без заготовок · синтез с проверкой '+seconds(timing.getUint32(8,true))+' · всего с запуском и передачей звука '+seconds(Date.now()-began)
    }catch{state.textContent=pairJob.signal.aborted?'Остановлено.':'Не удалось создать новую фразу. Проверьте голосовой модуль и обновление сервера.'}
    finally{busy=false;pairJob=null;controls()}
  }
  $('pairStart').onclick=async()=>{
    if(busy||rec||waiting||!saved||saved!==draft||!positions.length)return
    const text=$('pairText').value.trim(),state=$('pairState')
    if(!text)return state.textContent='Введите текст.'
    busy=true;pairJob=new AbortController();controls()
    const rows=[]
    try{
      for(const quick of [true,false]){
        const clipFrames=quick?positions.slice(0,1):positions.slice(0,3)
        const prosody={engine:'direct',style:'adaptive',quick,windows:clipFrames.length}
        const speed=Math.max(.92,Math.min(1.05,saved.baseSpeed||.98))
        const began=Date.now()
        state.textContent=quick?'Готовлю первый вариант на ноутбуке…':'Первый вариант готов. Сравниваю дубли для второго…'
        const r=await fetch('/speak',{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({text,reference:rawFor(saved.reference,clipFrames),prosody,speed}),
          signal:AbortSignal.any([pairJob.signal,AbortSignal.timeout(85000)])})
        if(!r.ok||r.headers.get('X-Linia-Adaptive')!=='1')throw Error()
        const audio=await r.blob()
        if(audio.size<10000||pairJob.signal.aborted)throw Error()
        rows.push({audio,clipFrames,prosody,speed,text,label:quick?'Быстрый · один отрывок':'Сравнение дублей · отрывков '+clipFrames.length,
          device:r.headers.get('X-Linia-Device'),elapsed:Date.now()-began})
        const next={...saved,localPair:[...rows]}
        await storage('readwrite',s=>s.put(next,key))
        saved=draft=next;showPair(next.localPair)
      }
      state.textContent='Обе записи сохранены. Сравните их кнопкой ▶.'
    }catch{state.textContent=pairJob.signal.aborted?'Остановлено.':rows.length?'Первый вариант сохранён. Второй не получен.':'Не удалось создать озвучку. Попробуйте более короткую фразу.'}
    finally{busy=false;pairJob=null;controls()}
  }
  function cloudClear(){
    if(cloudUrl)window.URL.revokeObjectURL(cloudUrl)
    cloudUrl=null
    $('cloudAudio').pause()
    $('cloudAudio').removeAttribute('src')
    $('cloudSave').removeAttribute('href')
    $('cloudAudio').hidden=$('cloudSave').hidden=true
  }
  async function cloudTry(mode){
    if(busy||rec||waiting)return
    const text=$('cloudText').value.trim()
    const status=$('cloudState')
    if(!text)return status.textContent='Введите текст для пробы.'
    const omni=mode==='female'||mode==='male'
    const service=omni?'OmniVoice':'Qwen'
    const op=omni?'omni-preview':'qwen-preview'
    const body={op,confirm:op,text,mode}
    if(mode==='sample'){
      if(!saved||saved!==draft||!positions.length)return
      body.excerpt=rawFor(saved.reference,[positions[0]])
    }
    busy=true;cloudJob=new AbortController();controls()
    status.textContent='Жду озвучку от '+service+'…'
    try{
      const r=await fetch('/speak',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify(body),signal:AbortSignal.any([cloudJob.signal,AbortSignal.timeout(110000)])})
      if(!r.ok||!r.headers.get('content-type')?.startsWith('audio/wav'))throw Error()
      const blob=await r.blob()
      if(cloudJob.signal.aborted||blob.size<10000)throw Error()
      cloudClear()
      cloudUrl=window.URL.createObjectURL(blob)
      $('cloudSave').download='Линия — голос '+service+'.wav'
      $('cloudAudio').src=$('cloudSave').href=cloudUrl
      $('cloudAudio').hidden=$('cloudSave').hidden=false
      status.textContent=(mode==='sample'?'По вашему образцу':'Новый голос')+' · готово. Нажмите ▶ или скачайте до закрытия окна. Профиль не изменён.'
    }catch{
      status.textContent=cloudJob.signal.aborted?'Ожидание остановлено. Отправленные данные могли остаться на сервере.':'Проба не получена. Проверьте интернет, очередь '+service+' и доступный лимит.'
    }finally{cloudJob=null;busy=false;controls()}
  }
  $('cloudOwn').onclick=()=>cloudTry('sample')
  $('cloudDesign').onclick=()=>cloudTry('design')
  $('omniFemale').onclick=()=>cloudTry('female')
  $('omniMale').onclick=()=>cloudTry('male')
  $('cloudCancel').onclick=()=>cloudJob?.abort()
  function controls(){
    const active=!!rec||waiting
    const valid=saved&&saved===draft&&positions.length>0
    $('liveTake').disabled=$('pairStart').disabled=active||busy||!valid
    $('pairText').disabled=busy||active
    $('pairStop').hidden=!pairJob
    $('pairResults').hidden=!valid||!pair.length
    for(const button of $('pairResults').querySelectorAll('button'))button.disabled=busy||active
    $('cloudSource').textContent=valid?'Сохранённый образец · от '+(positions[0]/50).toFixed(1)+' до '+(positions[0]/50+8).toFixed(1)+' с. При отправке подтверждаю, что это мой голос.':'Для пробы своим голосом нужен сохранённый образец с 8 секундами речи.'
    $('cloudOwn').disabled=active||busy||!valid
    $('omniFemale').disabled=$('omniMale').disabled=$('cloudText').disabled=$('cloudDesign').disabled=active||busy
    $('cloudCancel').hidden=!cloudJob
    $('sampleRecord').disabled=busy||waiting
    $('sampleRecord').textContent=rec?'Остановить запись':'Записать образец'
    $('sampleFile').disabled=active||busy
    $('myErase').disabled=active||busy||!(draft||saved)
    $('voiceTuning').hidden=!draft
    const slot=$(draft?'consentPreviewSlot':'consentRecordSlot')
    if($('voiceConsent').parentElement!==slot)slot.append($('voiceConsent'))
    $('consentRecordSlot').hidden=!!draft
    $('consentPreviewSlot').hidden=!draft
    for(const id of [...sliders,'myReset','myPreviewText','myStyle','myEngine','mySwap','myClip','myClipOther','myCompareClips','myCompareSpeed','myQuick'])$(id).disabled=active||busy
    $('myKeep').disabled=active||busy||!draft||!latest||latest.label!==tuning().label||latest.text!==$('myPreviewText').value.trim()
    $('myCompare').disabled=$('myPreview').disabled=active||busy||!draft
    $('ownEnabled').disabled=!saved
    $('ownEnabled').checked=!!saved&&!!cfg.ownEnabled
    $('ownPhone').disabled=!saved
    $('myConsent').disabled=active||busy
    $('myPreview').textContent=busy?'Подождите…':'Озвучить и прослушать'
  }
  function clearConsentAlert(){
    $('myConsentAlert').hidden=true
    $('myConsent').removeAttribute('aria-invalid')
  }
  $('myConsent').onchange=clearConsentAlert
  function consent(){
    if($('myConsent').checked){clearConsentAlert();return true}
    $('myConsentAlert').hidden=false
    $('myConsent').setAttribute('aria-invalid','true')
    $('myConsent').focus({preventScroll:true})
    $('voiceConsent').scrollIntoView?.({block:'nearest'})
    return false
  }
  async function decode(blob,read){
    busy=true;controls()
    try{
      if(!blob?.size||blob.size>20000000)throw Error('Выберите аудио до 20 МБ.')
      const ctx=new OfflineAudioContext(1,1,22050)
      const audio=await ctx.decodeAudioData(await blob.arrayBuffer())
      if(audio.duration<10||audio.duration>92)throw Error('Нужен образец от 10 до 90 секунд.')
      const pcm=new Uint8Array(audio.length*2),view=new DataView(pcm.buffer)
      const channels=Array.from({length:audio.numberOfChannels},(_,i)=>audio.getChannelData(i))
      let sum=0,clipped=0,first=-1,last=0
      for(let i=0;i<audio.length;i++){
        let value=0
        for(const c of channels)value+=c[i]/channels.length
        sum+=value*value
        if(Math.abs(value)>.015){if(first<0)first=i;last=i}
        if(Math.abs(value)>.994)clipped++
        view.setInt16(i*2,Math.round(32767*Math.min(1,Math.max(-1,value))),true)
      }
      if(sum/audio.length<.00002||last-first<22050*7)throw Error('Слишком тихо или мало речи. Повторите запись ближе к микрофону.')
      if(clipped/audio.length>.02)throw Error('Звук перегружен. Отодвиньте микрофон и повторите запись.')
      let raw=''
      for(let i=0;i<pcm.length;i+=16384)raw+=String.fromCharCode(...pcm.subarray(i,i+16384))
      const duration=(last-first)/22050
      const wpm=read?Math.round($('reading').textContent.trim().split(/\s+/).length*60/duration):null
      const speed=wpm?Math.max(.78,Math.min(1.25,wpm/128)):Number(cfg.rate)||1
      trials.clear()
      draft={blob,reference:btoa(raw),speed,wpm,baseSpeed:speed}
      loadClips(draft);edited=false;field('myOriginal',blob);resetComparison();tuneSample(draft)
      info('Запись · '+Math.round(audio.duration)+' с'+(wpm?' · примерно '+wpm+' слов/мин при чтении всего текста.':' · темп задан ползунком.')+' Прослушайте оригинал и нажмите «Озвучить и прослушать».')
    }catch(e){info(e.name==='Error'?e.message:'Не удалось прочитать аудиофайл.')}
    finally{busy=false;controls()}
  }
  function stop(){
    clearInterval(tick);clearTimeout(timer)
    if(rec?.state==='recording')rec.stop()
    rec?.stream.getTracks().forEach(t=>t.stop())
  }
  $('sampleRecord').onclick=async()=>{
    if(rec)return stop()
    if(!consent())return
    const token=++seq
    silence();waiting=true;controls()
    stopOther();for(const id of players)$(id).pause()
    let stream
    try{
      stream=await navigator.mediaDevices.getUserMedia({video:false,audio:{channelCount:1,echoCancellation:true,noiseSuppression:true}})
      if(token!==seq){stream.getTracks().forEach(t=>t.stop());return}
      const instance=rec=new MediaRecorder(stream,{audioBitsPerSecond:128000})
      const chunks=[]
      instance.ondataavailable=e=>{if(e.data.size)chunks.push(e.data)}
      instance.onstop=()=>{
        stream.getTracks().forEach(t=>t.stop())
        clearTimeout(timer);clearInterval(tick)
        rec=null;controls()
        if(token===seq)void decode(new Blob(chunks,{type:instance.mimeType||'audio/webm'}),true)
      }
      instance.onerror=()=>{seq++;stop();info('Запись прервалась. Проверьте микрофон.')}
      instance.start(500)
      const began=Date.now()
      info('Идёт запись. Читайте сверху вниз и нажмите «Остановить запись».')
      $('reading').scrollIntoView({block:'center'})
      tick=setInterval(()=>$('sampleClock').textContent=Math.floor((Date.now()-began)/1000)+' с из 90',400)
      timer=setTimeout(stop,90000)
    }catch{stream?.getTracks().forEach(t=>t.stop());rec=null;info('Не удалось начать запись. Проверьте разрешение на микрофон.')}
    finally{waiting=false;controls()}
  }
  $('sampleFile').onchange=()=>{
    const file=$('sampleFile').files[0]
    $('sampleFile').value=''
    if(file&&consent())void decode(file,false)
  }
  function displayPair(first,second=null){
    latest=first
    previous=second
    $('myResults').hidden=false
    $('myPreviousBox').hidden=!previous
    if(previous)displayVariant('myPrevious','Для сравнения',previous)
    else{field('myPrevious',null);$('myPreviousInfo').hidden=true}
    displayVariant('myResult','Выбрано',latest)
  }
  $('mySwap').onclick=()=>{
    if(!previous||busy)return
    displayPair(previous,latest)
    tuneSample(latest,false,latest.prosody.engine||'tone')
    progress('Выбран второй вариант. Для использования в диалоге сохраните его.')
    controls()
  }
  async function renderVariant(text,variant){
    const cacheKey=JSON.stringify([text,variant.label])
    const known=trials.get(cacheKey)||[latest,previous].find(item=>item&&item.label===variant.label&&item.text===text)
    if(known)return known
    const native=variant.prosody.engine==='direct'
    const began=Date.now()
    const res=await fetch('/speak',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({text,reference:rawFor(draft.reference,variant.clipFrames),speed:variant.speed,prosody:variant.prosody}),
      signal:AbortSignal.timeout(native?80000:32000)})
    if(variant.prosody.style==='adaptive'&&res.headers.get('X-Linia-Adaptive')!=='1')throw Error()
    if(variant.prosody.quick&&res.headers.get('X-Linia-Quick')!=='1')throw Error()
    if(variant.prosody.windows&&res.headers.get('X-Linia-Windows')!==String(variant.prosody.windows))throw Error()
    if(!res.ok||(native&&res.headers.get('X-Linia-Voice')!=='direct'))throw Error()
    const audio=await res.blob()
    if(!audio.size)throw Error()
    const result={...variant,text,audio,device:res.headers.get('X-Linia-Device'),elapsed:Date.now()-began}
    if(trials.size>=8)trials.delete(trials.keys().next().value)
    trials.set(cacheKey,result)
    return result
  }
  async function preview(compare){
    if(busy||!draft||!consent())return
    const text=$('myPreviewText').value.trim()
    if(!text)return progress('Введите фразу для озвучки.')
    const variant=tuning()
    if(direct()&&!directReady)return progress('Сервер не подтвердил наличие модуля прямого синтеза. Перезапустите «Линию» и проверьте модули.')
    busy=true;controls();silence();stopOther();for(const id of players)$(id).pause()
    const began=Date.now()
    const elapsed=()=>Math.round((Date.now()-began)/1000)
    let first
    const updateTime=()=>progress((first?'Первая дорожка готова. Готовлю второй вариант':
      compare?'Готовлю первый вариант из двух':'Готовлю фразу на компьютере')+' · '+elapsed()+' с')
    updateTime()
    const ticker=window.setInterval(updateTime,1000)
    try{
      first=await renderVariant(text,variant)
      const other=!compare&&[latest,previous].find(item=>item&&item.text===text&&item.label!==first.label)
      displayPair(first,other)
      listen(first)
      if(compare){
        updateTime()
        const second=await renderVariant(text,compare==='speed'?tuning(variant.prosody.style,$('myClip').value,!variant.prosody.quick):compare==='clips'?tuning(variant.prosody.style,$('myClipOther').value):tuning(variant.prosody.style==='neutral'?'adaptive':'neutral'))
        if(previous!==second)displayPair(first,second)
      }
      progress(previous?'Вторая дорожка доступна по кнопке ▶. Для смены голоса нажмите «Выбрать этот вариант».':
        'Фраза готова. Для повтора нажмите ▶. Чтобы использовать голос в разговоре, сохраните его.')
    }catch{
      progress(first?'Второй вариант недоступен. Первый вариант можно прослушать.':
        'Не удалось создать озвучку. Проверьте образец и голосовые модули. Прежние настройки сохранены.')
    }finally{window.clearInterval(ticker);busy=false;controls()}
  }
  $('myPreview').onclick=()=>preview(false)
  $('myCompare').onclick=()=>preview(true)
  $('myCompareClips').onclick=()=>preview('clips')
  $('myCompareSpeed').onclick=()=>preview('speed')
  $('myKeep').onclick=async()=>{
    if(!consent()||!draft||$('myKeep').disabled||!latest)return
    if(saved&&saved!==draft&&!confirm('Заменить прошлый образец?'))return
    try{
      busy=true;controls()
      const next={...draft,preparedClips:[],clipFrames:latest.clipFrames||[],speed:latest.speed,baseSpeed:draft.baseSpeed??draft.speed,prosody:latest.prosody,voiceMode:latest.prosody.engine||'tone'}
      await storage('readwrite',s=>s.put(next,key))
      if(!next.localPair)showPair([])
      saved=draft=next;effective=runtimeProfile(next);cfg.ownEnabled=true;resetTake()
      profileChanged?.(latest)
      cfg.sound=$('sound').checked=true
      cfg.neural=$('neural').checked=false
      if(save()){
        info('Сохранён образец голоса. Для замены запишите новый.')
        progress('Сохранено и включено · '+latest.label+(latest.prosody.engine==='direct'?' · На рабочем месте можно заранее подготовить ответы.':''))
        clearPreview?.()
      }
      controls()
    }catch{info('Нет места для сохранения образца.')}
    finally{busy=false;controls()}
  }
  $('ownEnabled').onchange=()=>{
    cfg.ownEnabled=$('ownEnabled').checked
    if(cfg.ownEnabled)cfg.neural=$('neural').checked=false
    save();silence()
  }
  $('myErase').onclick=async()=>{
    if(!confirm('Удалить образец голоса из браузера и сбросить текущую запись?'))return
    try{
      await storage('readwrite',s=>s.delete(key))
      showPair([])
      cloudClear()
      trials.clear()
      saved=draft=effective=null;loadClips(null)
      profileChanged?.()
      cfg.ownEnabled=false;$('ownPhone').checked=false;$('demoOwn').checked=false;save();silence()
      clearPreview?.()
      field('myOriginal',null);resetComparison();$('readingGuide').open=true
      controls();info('Образец удалён из браузера. Изменения для телефонии действуют со следующей очереди.')
      await fetch('/speak',{method:'POST',headers:{'Content-Type':'application/json'},body:'{"forget":true}'})
    }catch{notify('Не удалось завершить удаление. Проверьте локальное хранилище и сервер.')}
  }
  controls()
  storage('readonly',s=>s.get(key)).then(item=>{
    if(!item||draft||waiting||rec)return
    saved=draft=item
    effective=runtimeProfile(item);loadClips(item)
    if(item.localPair?.length){
      $('pairText').value=item.localPair[0].text
      showPair(item.localPair)
    }
    $('pairState').textContent=pair.length?'Сохранено вариантов · '+pair.length:positions.length?'Образец найден. Передачи в облако нет.':'Нужен более чёткий образец.'
    $('readingGuide').open=false
    field('myOriginal',item.blob);tuneSample(item);controls();profileChanged?.()
    info('Сохранён образец голоса. Для замены запишите новый.')
  }).catch(()=>info('Хранилище образцов недоступно.'))
  window.addEventListener('pagehide',()=>{seq++;stop();stopOther()})
  async function saveClips(profile,clips){
    if(!saved||profile!==effective||busy||draft!==saved)return false
    const source=saved
    // Re-read in the write transaction. A second window may have replaced
    // the voice or deleted it while a long preparation was in progress.
    let updated=false
    await storage('readwrite',store=>{
      const request=store.get(key)
      request.onsuccess=()=>{
        const row=request.result
        if(!row||profile!==effective||row.reference!==source.reference||row.speed!==source.speed||
           JSON.stringify([row.clipFrames,row.prosody])!==JSON.stringify([source.clipFrames,source.prosody]))return
        store.put({...row,preparedClips:clips},key)
        updated=true
      }
      return request
    })
    if(updated&&profile===effective&&source===saved){
      saved.preparedClips=clips
      effective.preparedClips=clips
      return true
    }
    return false
  }
  return {active:()=>!!rec||waiting||busy,get:()=>effective,setDirect,stopOther,saveClips}
}

export function createRecorder($,notify,silence){
  let activeRec,previewUrl,voiceFile,timeout,tick,revision=0
  function ready(){
    clearTimeout(timeout);clearInterval(tick)
    $('record').textContent='Записать с микрофона'
    $('record').className=''
    $('clip').disabled=false
    $('edit').querySelector('.primary').disabled=false
  }
  function clear(){
    revision++
    const prior=activeRec
    activeRec=null
    if(prior?.state==='recording')prior.stop()
    prior?.stream?.getTracks().forEach(t=>t.stop())
    ready()
    $('recPreview').pause()
    $('recPreview').removeAttribute('src')
    $('recPreview').hidden=true
    $('clearClip').hidden=true
    if(previewUrl)URL.revokeObjectURL(previewUrl)
    voiceFile=null;previewUrl=null
    $('clip').value=''
    $('recState').textContent='Запишите ответ целиком. До 90 секунд.'
  }
  function preview(file){
    if(!file?.size||file.size>5242880||!file.type.startsWith('audio/')){
      clear()
      return notify('Нужен непустой аудиофайл до 5 МБ.')
    }
    voiceFile=file
    $('drop').checked=false
    $('clearClip').hidden=false
    $('recPreview').hidden=false
    previewUrl=URL.createObjectURL(file)
    $('recPreview').src=previewUrl
    $('recState').textContent='Прослушайте и сохраните реплику. Запись пока не сохранена.'
  }
  $('clip').onchange=()=>{
    const file=$('clip').files[0]
    clear()
    if(file)preview(file)
  }
  $('clearClip').onclick=clear
  $('record').onclick=async()=>{
    if(activeRec){
      if(activeRec.state==='recording')activeRec.stop()
      else clear()
      return
    }
    clear();silence()
    const seq=revision
    let stream
    try{
      activeRec={state:'waiting'}
      $('record').textContent='Отменить'
      $('clip').disabled=true
      $('edit').querySelector('.primary').disabled=true
      $('recState').textContent='Ожидаю разрешения на микрофон…'
      stream=await navigator.mediaDevices.getUserMedia({video:false,audio:{echoCancellation:true,noiseSuppression:true,channelCount:1}})
      if(seq!==revision){stream.getTracks().forEach(t=>t.stop());return}
      const recorder=activeRec=new MediaRecorder(stream,{audioBitsPerSecond:64000})
      const chunks=[]
      recorder.ondataavailable=event=>{if(event.data.size)chunks.push(event.data)}
      recorder.onerror=()=>{if(seq===revision){clear();notify('Не удалось записать голос.')}}
      recorder.onstop=()=>{
        stream.getTracks().forEach(t=>t.stop())
        if(seq!==revision)return
        activeRec=null;ready()
        preview(new Blob(chunks,{type:recorder.mimeType||'audio/webm'}))
      }
      recorder.start(500)
      $('record').textContent='Остановить запись'
      $('record').className='live'
      const start=Date.now()
      const progress=()=>$('recState').textContent='Запись · '+Math.floor((Date.now()-start)/1000)+' из 90 секунд'
      progress()
      tick=setInterval(progress,500)
      timeout=setTimeout(()=>{if(recorder.state==='recording')recorder.stop()},90000)
    }catch{
      stream?.getTracks().forEach(t=>t.stop())
      if(seq===revision){clear();notify('Запись недоступна. Проверьте микрофон или выберите готовый файл.')}
    }
  }
  window.addEventListener('pagehide',clear)
  return {clear,blob:()=>voiceFile,active:()=>!!activeRec}
}

export function parseTable(raw){
  const first=raw.split(/\r?\n/,1)[0]
  const sep=first.includes('\t')?'\t':first.includes(';')?';':','
  const result=[]
  let cell='',row=[],quoted=false
  for(let i=0;i<=raw.length;i++){
    const c=raw[i]??'\n'
    if(quoted){
      if(c==='"'&&raw[i+1]==='"'){cell+='"';i++}
      else if(c==='"')quoted=false
      else cell+=c
    }else if(c==='"'&&!cell)quoted=true
    else if(c===sep){row.push(cell.trim());cell=''}
    else if(c==='\n'||c==='\r'){
      row.push(cell.trim());cell=''
      if(row.some(Boolean)){
        if(row.length!==2)throw Error('Для таблицы нужны две колонки. Проверьте строку '+(result.length+1))
        if(result.length||row[0].toLowerCase()!=='вопрос'||row[1].toLowerCase()!=='ответ')result.push({q:row[0],a:row[1]})
      }
      row=[]
      if(c==='\r'&&raw[i+1]==='\n')i++
    }else cell+=c
  }
  if(quoted)throw Error('В таблице не закрыты кавычки')
  return result
}
function encodeClip(blob){
  return new Promise((ok,no)=>{
    const reader=new FileReader()
    reader.onload=()=>ok(reader.result)
    reader.onerror=()=>no(Error('Не удалось прочитать запись'))
    reader.readAsDataURL(blob)
  })
}
export async function makeArchive(book,storage){
  let bytes=0
  const items=[]
  for(const item of book){
    const row={q:item.q,a:item.a,steps:item.steps}
    if(item.audio){
      const blob=await storage('readonly',s=>s.get(item.id))
      if(!blob)throw Error('Отсутствует запись к вопросу «'+item.q+'»')
      bytes+=blob.size
      if(bytes>60000000)throw Error('В одну копию можно включить до 60 МБ записей.')
      row.clip=await encodeClip(blob)
    }
    items.push(row)
  }
  return {format:'linia-book-v1',items}
}
export async function readArchive(file,parse){
  if(!file||file.size>90000000)throw Error('Выберите файл до 90 МБ.')
  const raw=(await file.text()).trim()
  if(/\.(csv|tsv)$/i.test(file.name))return parse(JSON.stringify(parseTable(raw)))
  if(!raw.startsWith('{'))return parse(raw)
  const data=JSON.parse(raw)
  if(data.format!=='linia-book-v1'||!Array.isArray(data.items))throw Error('Неизвестный формат копии')
  const rows=parse(JSON.stringify(data.items.map(({q,a,steps})=>({q,a,steps}))))
  for(const [index,row] of data.items.entries()){
    if(!row.clip)continue
    if(typeof row.clip!=='string'||row.clip.length>7000000)throw Error('Запись слишком велика')
    const m=/^data:(audio\/[a-z0-9.+-]+)(?:;codecs=[a-z0-9.,-]+)?;base64,/i.exec(row.clip)
    if(!m)throw Error('Копия содержит неподдерживаемый тип аудио')
    const binary=atob(row.clip.slice(m[0].length))
    if(!binary.length||binary.length>5242880)throw Error('Некорректный размер аудиозаписи')
    rows[index].blob=new Blob([Uint8Array.from(binary,c=>c.charCodeAt(0))],{type:m[1]})
  }
  return rows
}
export async function phoneRecordings(book,storage){
  const recordings=[]
  const decoder=new OfflineAudioContext(1,1,8000)
  let samples=0
  for(const [index,item] of book.entries()){
    if(!item.audio)continue
    const blob=await storage('readonly',s=>s.get(item.id))
    if(!blob)throw Error('Не найдена запись ответа № '+(index+1))
    const decoded=await decoder.decodeAudioData(await blob.arrayBuffer())
    samples+=decoded.length
    if(!decoded.length||decoded.duration>90.1||samples>4800000)
      throw Error('Для линии нужно до 90 секунд на ответ и до 10 минут в сумме.')
    const channels=Array.from({length:decoded.numberOfChannels},(_,c)=>decoded.getChannelData(c))
    const pcm=new Uint8Array(decoded.length*2)
    const view=new DataView(pcm.buffer)
    for(let i=0;i<decoded.length;i++){
      let sum=0
      for(const channel of channels)sum+=channel[i]
      view.setInt16(i*2,Math.round(32767*Math.max(-1,Math.min(1,sum/channels.length))),true)
    }
    let raw=''
    for(let i=0;i<pcm.length;i+=16384)raw+=String.fromCharCode(...pcm.subarray(i,i+16384))
    recordings.push({index,pcm:btoa(raw)})
  }
  return recordings
}
export function callbackCalendar(records){
  const stamp=t=>new Date(t).toISOString().replace(/[-:]/g,'').replace(/\.\d{3}Z$/,'Z')
  const lines=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Linia//Calls//RU','CALSCALE:GREGORIAN']
  for(const x of records){
    if(!x.callbackAt||x.closed||!x.callbackId)continue
    const key=x.callbackId.replace(/[^a-f0-9-]/gi,'')
    lines.push('BEGIN:VEVENT','UID:'+key+'@linia.local','DTSTAMP:'+stamp(Date.now()),
      'DTSTART:'+stamp(x.callbackAt),'DURATION:PT10M','SUMMARY:Линия · Перезвонить '+key.slice(0,8),
      'BEGIN:VALARM','ACTION:DISPLAY','DESCRIPTION:Перезвонить','TRIGGER:-PT5M','END:VALARM','END:VEVENT')
  }
  return [...lines,'END:VCALENDAR',''].join('\r\n')
}
export function csvReport(records){
  const encode=value=>{
    let s=String(value??'')
    if(/^\s*[=+\-@]/.test(s))s="'"+s
    return '"'+s.replaceAll('"','""')+'"'
  }
  const lines=[['Дата','Номер заявки','Источник','Итог','Секунды','Входные токены','Выходные токены','Пропуски статистики','Дубль обращения','Номер в CRM']]
  for(const r of records){
    const sum=k=>r.turns.reduce((n,t)=>n+(t[k]||0),0)
    lines.push([new Date(r.at).toLocaleString('ru-RU'),r.ticket,r.demo?'Демо':r.note==='AudioSocket'?'Телефония':'Рабочее место',r.status,r.seconds,sum('input'),sum('output'),r.turns.some(t=>t.partial)?'да':'нет',r.repeated?'да':'нет',r.crmId])
  }
  return '\uFEFF'+lines.map(row=>row.map(encode).join(';')).join('\r\n')
}
