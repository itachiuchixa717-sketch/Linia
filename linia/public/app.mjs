import {turnListener,dialogueParts} from './engine.mjs'
import {examples,parseBook,plan,reserve,demoQueue,simulate,supportBook,supportExamples,diagnosticExamples,supportFeedback,resolveDiagnosis,refineReply,classifyTicket,pilotReport,hearingCheck,speechParts,speechQueue} from './engine.mjs'
import {createRecorder,makeArchive,readArchive,csvReport,callbackCalendar,phoneRecordings,voiceStudio,phraseBuffer} from './addons.mjs'

const $=id=>document.getElementById(id)
const id=()=>crypto.randomUUID()
const el=(tag,text,cls)=>{
  const n=document.createElement(tag)
  n.textContent=text
  if(cls)n.className=cls
  return n
}
const button=(text,action)=>{
  const b=el('button',text)
  b.onclick=action
  return b
}
let toastTimer
function notify(s){
  $('toast').hidden=false
  $('toast').textContent=s
  clearTimeout(toastTimer)
  toastTimer=setTimeout(()=>$('toast').hidden=true,4800)
}
const db=JSON.parse(localStorage.getItem('linia-v1')||'null')||{
  contacts:[{name:'Алексей · демо',note:'Интересуется подключением',status:'Без результата',summary:''}],
  book:examples.map(x=>({...x,id:id()})),logs:[],cfg:{rate:1,sound:false,voice:'',light:'',strong:''}
}
function save(){
  try{localStorage.setItem('linia-v1',JSON.stringify(db));return true}
  catch{notify('Хранилище заполнено. Скачайте данные из журнала.');return false}
}
function download(name,data,calendar=false){
  const link=el('a','')
  const csv=typeof data==='string'
  link.download=name+(calendar?'.ics':csv?'.csv':'.json')
  link.href=URL.createObjectURL(new Blob([csv?data:JSON.stringify(data,null,2)],{type:calendar?'text/calendar;charset=utf-8':csv?'text/csv;charset=utf-8':'application/json'}))
  link.click()
  setTimeout(()=>URL.revokeObjectURL(link.href),2000)
}
function audioDB(mode,fn){
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open('linia-audio',1)
    req.onupgradeneeded=()=>req.result.createObjectStore('clips')
    req.onerror=()=>reject(req.error)
    req.onsuccess=()=>{
      const store=req.result,tx=store.transaction('clips',mode)
      const op=fn(tx.objectStore('clips'))
      tx.oncomplete=()=>{store.close();resolve(op?.result)}
      tx.onabort=()=>{store.close();reject(tx.error)}
    }
  })
}
// Only upgrade the original demo prompt if none of its new aliases is in use.
for(const item of db.book){
  if(item.q==='Как включить уведомления?|Где настроить уведомления?'){
    const updated=supportExamples.find(x=>x.a===item.a&&x.q.startsWith(item.q+'|'))
    if(updated){
      const aliases=updated.q.split('|').slice(2)
      const normalize=s=>s.toLowerCase().replace(/[^а-яё0-9]/g,'')
      const elsewhere=new Set(db.book.filter(x=>x!==item).flatMap(x=>x.q.split('|').map(normalize)))
      if(!aliases.some(q=>elsewhere.has(normalize(q))))item.q=updated.q
      if(item.steps===undefined)item.steps=[...updated.steps]
    }
  }
  if(item.steps===undefined){
    const sample=supportExamples.find(x=>x.q===item.q&&x.a===item.a)
    if(sample)item.steps=[...sample.steps]
  }
}
const recorder=createRecorder($,notify,stopSound)
let editing=null
function edit(item){
  recorder.clear()
  editing=item?.id
  $('editor').textContent=item?'Изменить реплику':'Новая реплика'
  $('question').value=item?.q||''
  $('answer').value=item?.a||''
  $('nextSteps').value=item?.steps?.join('\n')||''
  $('clip').value=''
  $('dropLabel').hidden=!item?.audio
  $('drop').checked=false
}
function renderBook(){
  const target=$('items')
  target.replaceChildren()
  $('bookInfo').textContent='Ответов: '+db.book.length+' · с озвучкой: '+db.book.filter(x=>x.audio).length
  db.book.filter(x=>(!$('onlyClips').checked||x.audio)&&(x.q+' '+x.a).toLowerCase().includes($('search').value.toLowerCase())).forEach(item=>{
    const row=el('div','','entry'),actions=el('div','','row')
    row.append(el('b',item.q.replaceAll('|',' / ')),el('p',item.a))
    if(item.steps?.length)row.append(el('small','Шагов диагностики · '+item.steps.length))
    actions.append(button('Изменить',()=>{edit(item);$('question').focus()}),
      button(item.audio?'▶ Запись':'▶ Озвучить',()=>speak(item.a,item.id,true)),
      button('Удалить',async()=>{
        if(!confirm('Удалить реплику и её озвучку?'))return
        const old=db.book
        db.book=db.book.filter(x=>x!==item)
        if(!save()){db.book=old;return}
        if(item.audio)await audioDB('readwrite',s=>s.delete(item.id))
        if(editing===item.id)edit()
        save();renderBook()
      }))
    row.append(actions)
    target.append(row)
  })
  if(!target.children.length)target.append(el('p','Нет подходящих реплик.'))
  chips()
}
$('edit').onsubmit=async e=>{
  e.preventDefault()
  try{
    const steps=$('nextSteps').value.split(/\r?\n/).map(x=>x.trim()).filter(Boolean)
    const [item]=parseBook(JSON.stringify([{q:$('question').value,a:$('answer').value,steps}]))
    if(!steps.length)item.steps=[]
    if(recorder.active())return notify('Сначала завершите запись.')
    const file=recorder.blob()
    const prev=db.book.find(x=>x.id===editing)
    if(!prev&&db.book.length>=1000)throw Error('Лимит библиотеки — 1000 ответов.')
    item.id=file?id():editing||id()
    if(file){
      if(!file.type.startsWith('audio/')||file.size>5242880)throw Error('Выберите аудио до 5 МБ.')
      await audioDB('readwrite',s=>s.put(file,item.id))
      item.audio=true
    }else if(prev?.audio){
      if($('drop').checked||prev.a!==item.a){
        if(!$('drop').checked&&!confirm('Текст изменился. Удалить старую озвучку?'))return
      }else item.audio=true
    }
    const old=db.book
    db.book=prev?old.map(x=>x===prev?item:x):[item,...old]
    if(!save()){
      db.book=old
      if(file)await audioDB('readwrite',s=>s.delete(item.id))
      return
    }
    if(prev?.audio&&(file||!item.audio))await audioDB('readwrite',s=>s.delete(prev.id))
    edit();renderBook();notify('Ответ сохранён')
  }catch(err){notify(err.message)}
}
$('search').oninput=renderBook
$('onlyClips').onchange=renderBook
$('backup').onclick=async()=>{
  $('backup').disabled=true
  try{download('linia-library',await makeArchive(db.book,audioDB))}
  catch(e){notify(e.message)}
  finally{$('backup').disabled=false}
}
$('cancel').onclick=()=>edit()
$('download').onclick=()=>download('linia-faq',db.book.map(({q,a,steps})=>({q,a,steps})))
$('import').onclick=async()=>{
  $('import').disabled=true
  try{
    if(recorder.active())throw Error('Сначала завершите запись.')
    const f=$('file').files[0]
    const replace=$('replace').checked
    const incoming=await readArchive(f,parseBook)
    const old=db.book
    const seen=new Set()
    const mark=q=>q.toLowerCase().replaceAll('ё','е').replace(/[^а-яa-z0-9]+/g,' ').trim()
    const remember=q=>q.split('|').forEach(part=>seen.add(mark(part)))
    if(!replace)old.forEach(x=>remember(x.q))
    const audio=[],list=[]
    for(const row of incoming){
      if(!replace&&row.q.split('|').some(v=>seen.has(mark(v))))continue
      remember(row.q)
      const item={id:id(),q:row.q,a:row.a,steps:row.steps}
      if(row.blob){audio.push([item.id,row.blob]);item.audio=true}
      list.push(item)
    }
    if(!list.length)throw Error('Новых вопросов нет. Существующие ответы не менялись.')
    if(list.length+(replace?0:old.length)>1000)throw Error('Лимит библиотеки — 1000 ответов.')
    const info='Добавится ответов: '+list.length+' · записей: '+audio.length+' · пропущено повторов: '+(incoming.length-list.length)
    $('importInfo').textContent=info
    if(!confirm(info+(replace?'\nСтарая библиотека и её записи будут заменены.':'')+'\nПродолжить?'))return
    if(audio.length)await audioDB('readwrite',s=>{for(const [key,blob] of audio)s.put(blob,key)})
    db.book=replace?list:[...list,...old]
    if(!save()){
      db.book=old
      if(audio.length)await audioDB('readwrite',s=>{for(const [key] of audio)s.delete(key)})
      return
    }
    if(replace)await audioDB('readwrite',s=>{for(const x of old)if(x.audio)s.delete(x.id)})
    $('file').value='';$('replace').checked=false
    edit();renderBook()
    $('importInfo').textContent='Добавлено реплик: '+list.length
    notify('Библиотека сохранена')
  }catch(e){notify(e.message)}
  finally{$('import').disabled=false}
}

let active=false,started=0,turns=[],pending,selected=0,busy=false
const cfg=db.cfg,synth=window.speechSynthesis
let reservedCalls=0
cfg.mask??=true
cfg.semantic??=true
const desktop=location.protocol!=='file:'
cfg.neural??=false
$('myVoice').hidden=!desktop
const castProfiles=new Map([...$('castName').options].map(option=>[option.value,{
  reference:option.value,name:option.textContent,speed:.97,prosody:{engine:'direct',quick:true,style:'adaptive'}
}]))
const cast=()=>desktop&&castProfiles.get(cfg.castVoice)
let castRequest
function castStatus(){
  $('castOff').hidden=!cast()
  $('castStatus').textContent=cast()?'Выбран голос для рабочего места и телефонии · '+cast().name+'. Личный образец не используется.':
    'Для смены голоса создайте фразу и выберите понравившийся вариант.'
}
function clearCast(){
  const node=$('castAudio')
  castRequest?.abort();castRequest=null
  node.pause()
  if(node.src)URL.revokeObjectURL(node.src)
  node.removeAttribute('src');node.hidden=true
  $('castRender').disabled=false
  $('castApply').disabled=true
  $('castInfo').textContent='Локальный синтез без личной записи.'
}
$('voiceCast').hidden=!desktop
if(cast())$('castName').value=cfg.castVoice
castStatus()
$('castName').onchange=$('castLine').oninput=clearCast
$('castRender').onclick=async()=>{
  if(active||phoneActive||phoneBusy||studio?.active()||preparingVoice)return notify('Дождитесь окончания разговора или обработки голоса.')
  clearCast()
  const text=$('castLine').value.trim(),info=$('castInfo'),profile=castProfiles.get($('castName').value)
  if(!text)return info.textContent='Введите фразу.'
  const request=castRequest=new AbortController(),start=performance.now()
  $('castRender').disabled=true
  info.textContent='Создаю речь на компьютере…'
  try{
    const r=await fetch('/speak',{method:'POST',headers:{'Content-Type':'application/json'},
      signal:AbortSignal.any([request.signal,AbortSignal.timeout(85000)]),
      body:JSON.stringify({text,reference:profile.reference,speed:profile.speed,prosody:{...profile.prosody,fresh:true}})})
    if(!r.ok||r.headers.get('X-Linia-Voice')!=='direct')throw Error()
    const blob=await r.blob()
    if(request.signal.aborted)return
    if(blob.size<10000)throw Error()
    $('castAudio').src=URL.createObjectURL(blob)
    $('castAudio').hidden=false
    $('castApply').disabled=false
    info.textContent=profile.name+' · вся фраза за '+((performance.now()-start)/1000).toFixed(2).replace('.',',')+' с. Нажмите ▶ для прослушивания.'
  }catch{if(!request.signal.aborted)info.textContent='Голос недоступен. Проверьте модуль студийных голосов и перезапустите «Линию».'}
  finally{if(castRequest===request){castRequest=null;$('castRender').disabled=false}}
}
function switchCast(enable){
  if(active||phoneActive||phoneBusy||studio?.active()||preparingVoice)return notify('Смените голос после завершения работы линии.')
  if(enable&&$('castApply').disabled)return
  const old={...cfg}
  if(enable){
    if(!cast())cfg.beforeCast={ownEnabled:!!cfg.ownEnabled,neural:!!cfg.neural,sound:!!cfg.sound}
    cfg.castVoice=$('castName').value
    cfg.ownEnabled=cfg.neural=false;cfg.sound=true
  }else{
    cfg.ownEnabled=!!cfg.beforeCast?.ownEnabled
    cfg.neural=!!cfg.beforeCast?.neural
    cfg.sound=!!cfg.beforeCast?.sound
    delete cfg.beforeCast;delete cfg.castVoice
  }
  if(!save()){delete cfg.castVoice;delete cfg.beforeCast;Object.assign(cfg,old);return}
  $('ownEnabled').checked=cfg.ownEnabled;$('neural').checked=cfg.neural;$('sound').checked=cfg.sound
  if(enable)$('demoOwn').checked=$('ownPhone').checked=$('phoneClips').checked=false
  $('castAudio').pause();stopSound();prepared.reset();preparedStatus();castStatus()
}
$('castApply').onclick=()=>switchCast(true)
$('castOff').onclick=()=>switchCast(false)
const studio=desktop?voiceStudio($,audioDB,cfg,save,stopSound,notify,clearDemoAudio,variant=>{
  if(variant){delete cfg.castVoice;delete cfg.beforeCast;castStatus()}
  prepared.reset()
  const profile=studio.get()
  const allowed=new Set(prepareTargets())
  for(const [text,clip] of profile?.preparedClips||[])if(allowed.has(text))prepared.keep(profile,text,clip)
  if(variant?.prosody.engine==='direct')prepared.keep(studio.get(),variant.text,variant.audio)
  preparedStatus()
}):null
const voiceRestart='Запущена прежняя версия сервера. В области уведомлений возле часов нажмите правой кнопкой на «Линию» → «Остановить сервер и выйти». Затем откройте «Линию» с ярлыка. Сохранённый образец останется в браузере.'
let warmSupported=false,warmingVoice=false
async function loadSpeaker(){
  const profile=cast()||(cfg.ownEnabled&&studio?.get())
  if(!warmSupported||warmingVoice||profile?.prosody?.engine!=='direct'||active||phoneActive||phoneBusy)return
  warmingVoice=true
  const msg=$('warmNote')
  msg.hidden=false
  msg.textContent='Загружаю голос на компьютере…'
  try{
    const r=await fetch('/speak',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({op:'warm',reference:profile.reference,prosody:profile.prosody}),signal:AbortSignal.timeout(80000)})
    if(!r.ok)throw Error()
    msg.textContent='Голос загружен. После трёх минут простоя модуль освободит память.'
  }catch{msg.textContent='Предварительная загрузка не удалась. Повторю при озвучке.'}
  finally{
    warmingVoice=false
    setTimeout(()=>{if(!warmingVoice)msg.hidden=true},15000)
  }
}
async function checkStudio(){
  const notice=$('myVoiceNotice')
  let ready=false,multi=false,quick=false
  try{
    const response=await fetch('/modules',{signal:AbortSignal.timeout(6000)})
    if(!response.ok)throw Error()
    const flags=await response.json()
    warmSupported=flags.warmVoice===true
    quick=flags.quickVoice===true
    multi=flags.multiVoice===true
    ready=flags.directVoice===true&&flags.adaptiveVoice===true&&(!studio.get()?.prosody?.windows||multi)&&(!studio.get()?.prosody?.quick||quick)
    notice.textContent=ready?'':flags.directVoice===false
      ?'Не все файлы прямого синтеза установлены. Проверьте раздел «Модули».'
      :voiceRestart
  }catch{notice.textContent='Не удалось проверить голосовые модули. Проверьте локальный сервер «Линии».'}
  if(ready&&!quick)notice.textContent='Чтобы сравнить обычный и быстрый режимы, перезапустите сервер. '+voiceRestart
  notice.hidden=ready&&quick
  studio.setDirect(ready,multi,quick)
  return ready
}
if(studio)void checkStudio()
function leaveCast(){
  if(!cast())return
  delete cfg.castVoice;delete cfg.beforeCast;castStatus();save()
}
$('ownEnabled').addEventListener('change',()=>{if($('ownEnabled').checked)leaveCast()})
$('neural').checked=desktop&&cfg.neural
$('neural').disabled=!desktop
$('neural').onchange=()=>{
  cfg.neural=$('neural').checked
  if(cfg.neural){cfg.ownEnabled=$('ownEnabled').checked=false;leaveCast()}
  save()
}
const searchEnabled=()=>desktop&&cfg.semantic
$('semantic').checked=searchEnabled()
$('semantic').disabled=!desktop
$('pace').value=cfg.pace||'180'
$('tone').value=cfg.tone||'neutral'
$('pace').onchange=()=>{cfg.pace=$('pace').value;save()}
$('tone').onchange=()=>{cfg.tone=$('tone').value;save()}
$('semantic').onchange=()=>{cfg.semantic=$('semantic').checked;save();warmSearch(currentBook())}
let indexSeq=0
async function warmSearch(rows){
  const seq=++indexSeq
  const state=$('semanticStatus')
  if(!searchEnabled()||!rows.length){state.textContent='Поиск по смыслу выключен или библиотека пуста.';return}
  state.textContent='Готовлю локальный поиск по вопросам методички…'
  try{
    const r=await fetch('/index-book',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify(rows.map(({q})=>({q,a:'—'}))),signal:AbortSignal.timeout(90000)})
    if(!r.ok||!(await r.json()).ready)throw Error()
    if(seq===indexSeq)state.textContent='Локальный поиск готов. Перед ответом по похожему вопросу оператор уточнит тему.'
  }catch{if(seq===indexSeq)state.textContent='Индекс пока недоступен. Точные ответы работают. Повторите подготовку, включив поиск заново.'}
}
cfg.callLimit??=10
$('mask').checked=cfg.mask
$('noModel').checked=!!cfg.noModel
$('callLimit').value=cfg.callLimit
for(const key of ['mask','noModel','callLimit']){
  $(key).onchange=()=>{
    if(key==='callLimit'){
      const n=$(key).valueAsNumber
      if(!Number.isInteger(n)||n<0||n>200){$(key).value=cfg.callLimit;return notify('Укажите целое число от 0 до 200.')}
      cfg.callLimit=n
    }else cfg[key]=$(key).checked
    save();mode();renderPlugins()
  }
}
let voices=[],generation=0,player,recognition,speechRequest
function refreshVoices(){
  voices=synth?.getVoices().filter(v=>v.lang.startsWith('ru'))||[]
  $('voice').replaceChildren(new Option('По умолчанию',''),...voices.map(v=>new Option(v.name+(v.localService?' · локальный':''),v.voiceURI)))
  $('voice').value=cfg.voice||''
}
refreshVoices()
synth?.addEventListener('voiceschanged',refreshVoices)
$('rate').value=cfg.rate
$('sound').checked=cfg.sound
$('recognizer').value=location.protocol==='file:'?'browser':cfg.recognizer||'local'
$('recognizer').disabled=location.protocol==='file:'
$('recognizer').onchange=()=>{cfg.recognizer=$('recognizer').value;save()}
$('denoise').disabled=!desktop
$('denoise').checked=desktop&&cfg.denoise!==false
$('denoise').onchange=()=>{cfg.denoise=$('denoise').checked;save()}
$('focusCaller').disabled=!desktop
$('focusCaller').checked=desktop&&cfg.focusCaller===true
$('focusCaller').onchange=()=>{cfg.focusCaller=$('focusCaller').checked;save()}
$('fastTurns').disabled=!desktop
$('fastTurns').checked=desktop&&cfg.fastTurns===true
$('fastTurns').onchange=()=>{cfg.fastTurns=$('fastTurns').checked;save()}
const focusTitle=mode=>({waiting:'Слушаю первые фразы для выделения голоса',active:'Выделяю голос собеседника',fallback:'Выделение голоса отключилось · обычный режим'})[mode]
for(const key of ['rate','voice','sound','light','strong']){
  $(key).onchange=e=>{
    cfg[key]=key==='sound'?e.target.checked:e.target.value
    if(key==='sound'&&!cfg.sound)stopSound()
    if(key==='light'||key==='strong'){
      cfg.modelSelected=true
      $('qwenState').textContent='Выбор изменён. Перед звонком нажмите «Подготовить Qwen».'
    }
    save();mode()
  }
}
function mode(){
  $('mode').textContent=!cfg.noModel&&[$('light').value,$('strong').value].filter(Boolean).length?'Автовыбор модели':'По методичке'
  for(const key of ['light','strong','localRecommended'])$(key).disabled=!!cfg.noModel||location.protocol==='file:'
}
let localName='',localNames=[]
const preferredLocal=()=>[$('light').value,$('strong').value].find(name=>localNames.includes(name))
async function localPower(op){
  if(!localName||$('qwenStart').disabled)return
  $('qwenStart').disabled=$('qwenStop').disabled=true
  if(op==='warm')$('qwenState').textContent='Загружаю Qwen в память…'
  try{
    const r=await fetch('/local-model',{method:'POST',headers:{'Content-Type':'application/json'},
      signal:AbortSignal.timeout(35000),body:JSON.stringify({op,model:preferredLocal()||localName})})
    if(r.status===409)return notify('Сначала завершите разговор на линии.')
    if(!r.ok)throw Error()
    const data=await r.json()
    $('qwenState').textContent=(data.model||preferredLocal()||localName)+' · '+data.state+'. В памяти одна модель. При смене модели первая реплика может задержаться. Выгрузка через три минуты простоя.'
  }catch{$('qwenState').textContent='Qwen недоступна. Сценарии и библиотека работают.'}
  finally{$('qwenStart').disabled=$('qwenStop').disabled=false}
}
$('localRecommended').onclick=()=>{
  if(!localName||cfg.noModel)return notify('Сначала разрешите выбор модели в настройках.')
  if(active||phoneActive)return notify('Сначала завершите разговор.')
  cfg.light=$('light').value=localName
  cfg.strong=$('strong').value=''
  cfg.modelSelected=true
  save();mode()
  void localPower('warm')
}
$('qwenStart').onclick=()=>localPower('warm')
$('qwenStop').onclick=()=>localPower('stop')
async function models(){
  if(location.protocol==='file:'){
    $('provider').textContent='Автономная версия. Для подключения моделей откройте «Линию» с ярлыка на рабочем столе. У версий разные хранилища.'
    for(const k of ['light','strong','refresh'])$(k).disabled=true
    $('mode').textContent='Автономно · по методичке'
    return
  }
  $('refresh').disabled=true
  try{
    const {names,cloud,local,locals}=await (await fetch('/models')).json()
    localName=local||''
    localNames=locals||[local].filter(Boolean)
    $('localPanel').hidden=!localName
    $('provider').textContent=(cloud?'При выборе внешней модели вопросы и фрагменты методички уйдут провайдеру. ':'Обработка на компьютере. ')+(names.length?'Доступно моделей: '+names.length:'Модели не найдены. Готовые ответы работают самостоятельно.')
    $('localSuggestion').textContent=localName?'Для этого ноутбука рекомендована '+localName+'. Готовые ответы берутся из библиотеки. Для остальных тем достаточно одной загруженной модели.':''
    const initial=!cfg.localOffered&&!cfg.light
    const previous=cfg.localOffered&&cfg.light==='Qwen 2.5 · 1,5 млрд · локально'
    if(localName&&!cfg.strong&&!cfg.noModel&&!cfg.modelSelected&&(initial||previous)){
      cfg.light=localName;cfg.localOffered=true;save()
    }
    for(const k of ['light','strong']){
      $(k).replaceChildren(new Option('Отключена',''),...names.map(n=>new Option(n,n)))
      if(names.includes(cfg[k]))$(k).value=cfg[k]
    }
    mode()
    if(!$('plugins').hidden)renderPlugins()
  }catch{notify('Сервер недоступен. Остались локальные ответы.')}
  finally{$('refresh').disabled=false}
}
$('refresh').onclick=models
models()
for(let i=0;i<41;i++){
  const bar=el('i','')
  bar.style.height=5+Math.round(Math.abs(Math.cos(i*.51)*Math.sin(i*.17))*54)+'px'
  bar.style.animationDelay=-i*.17+'s'
  $('wave').append(bar)
}
function state(){
  $('state').textContent=stationPaused?'Звук на паузе':!active?'Готов к разговору':busy?'Подбираю ответ…':$('wave').className?'Отвечаю':recognition?'Слушаю':'На линии'
}
const duringReply=turnListener()
// Routing is deliberately per window, with explicit device IDs. Losing a
// device must never direct customer speech to the default speakers.
let station=null,stationPaused=false,stationOpening=false
const routingKeys=['stationIn','stationOut','stationOn','stationDevices']
function stationMessage(text){$('stationInfo').textContent=text}
$('stationPanel').hidden=!desktop
$('stationDevices').onclick=async()=>{
  if(active||stationOpening)return
  const devices=navigator.mediaDevices
  if(!devices?.enumerateDevices||!HTMLMediaElement.prototype.setSinkId)return stationMessage('Браузер не поддерживает выбор аудиовыхода.')
  if(!confirm('На мгновение открыть микрофон, чтобы браузер показал названия устройств? Звук не записывается.'))return
  $('stationDevices').disabled=true
  try{
    const audio=await devices.getUserMedia({video:false,audio:true})
    audio.getTracks().forEach(t=>t.stop())
    const all=await devices.enumerateDevices()
    if(active)return
    for(const [id,type] of [['stationIn','audioinput'],['stationOut','audiooutput']]){
      const options=all.filter(d=>d.kind===type&&d.label&&d.deviceId&&!['default','communications'].includes(d.deviceId))
      $(id).replaceChildren(new Option('Выберите устройство',''),...options.map(d=>{
        const option=new Option(d.label,d.deviceId)
        option.dataset.group=d.groupId
        return option
      }))
    }
    stationMessage('Выберите разные каналы. Системные настройки Windows не меняются.')
  }catch{stationMessage('Нет доступа к аудиоустройствам. Проверьте разрешение на микрофон.')}
  finally{$('stationDevices').disabled=active}
}
function selectStation(){
  if(!$('stationOn').checked)return true
  const input=$('stationIn').selectedOptions[0],output=$('stationOut').selectedOptions[0]
  if(!input?.value||!output?.value||input.value===output.value||
    input.dataset.group&&input.dataset.group===output.dataset.group){
    stationMessage('Выберите два независимых канала для входа и выхода. Один кабель создаёт эхо.')
    return false
  }
  if(!desktop||!cfg.sound||$('recognizer').value!=='local'||!(cast()||(cfg.ownEnabled?studio?.get():cfg.neural))){
    stationMessage('В «Голос и модели» включите звук, распознавание на компьютере и сохранённый голос или «Дмитрия».')
    return false
  }
  station={input:input.value,output:output.value}
  stationPaused=false
  stationMessage('Подключаю звук…')
  return true
}
function holdStation(message){
  if(!station)return
  stationPaused=true
  pending?.abort();busy=false
  stopSound();stopMic()
  $('holdStation').textContent='Продолжить'
  stationMessage(message||'Звук «Линии» остановлен. Удержание вызова управляется в телефонии.')
  controls();state()
}
async function openStation(greet){
  const current=station
  if(!current||stationOpening)return
  stationOpening=true
  stationPaused=true
  controls()
  try{
    const probe=new Audio()
    await probe.setSinkId(current.output)
    if(current!==station||!active)return
    stationPaused=false
    await localSpeech()
    if(current!==station||!active)return
    if(!recognition||stationPaused)return holdStation('Не удалось подключить вход. Проверьте устройства.')
    $('holdStation').textContent='Пауза звука'
    stationMessage('Вход и выход подключены. Приём и завершение звонка — в телефонии.')
    if(greet)add({text:greeting,route:'Приветствие'})
  }catch{if(current===station)holdStation('Аудиовыход недоступен. Проверьте настройки устройств.')}
  finally{stationOpening=false;controls()}
}
$('holdStation').onclick=()=>stationPaused?openStation(false):holdStation()
navigator.mediaDevices?.addEventListener?.('devicechange',async()=>{
  const current=station
  if(!current)return
  const devices=await navigator.mediaDevices.enumerateDevices().catch(()=>[])
  if(station===current&&(!devices.some(x=>x.deviceId===current.input)||!devices.some(x=>x.deviceId===current.output)))
    holdStation('Устройство отключено. Подача звука остановлена.')
})
async function routePlayer(node,serial){
  if(station){
    const target=station
    await node.setSinkId(target.output)
    if(target!==station||stationPaused)return
  }
  if(serial===generation&&!duringReply.paused&&node===player)await node.play()
}
function resumeSound(){
  duringReply.reset()
  if(player?.paused&&!player.ended)routePlayer(player,generation).catch(()=>notify('Возобновить озвучку не удалось.'))
  else if(synth?.paused)synth.resume()
  state()
}
function stopSound(){
  duringReply.reset()
  generation++
  speechRequest?.abort();speechRequest=null
  if(player){player.pause();URL.revokeObjectURL(player.src);player=null}
  synth?.cancel()
  $('wave').className=''
  $('interrupt').disabled=true
  state()
}
async function speak(text,clip,preview=false,onStart){
  stopSound()
  if(stationPaused||!preview&&!cfg.sound)return
  const serial=generation
  let measured=false
  const startedPlaying=source=>{
    if(serial!==generation||measured)return
    measured=true
    onStart?.(source)
  }
  const done=()=>{if(serial===generation)stopSound()}
  const fail=()=>{if(serial===generation){done();notify('Не удалось озвучить реплику. Проверьте голос или аудиофайл.')}}
  $('wave').className='talking'
  $('interrupt').disabled=false
  state()
  try{
    if((preview||!cast())&&clip&&db.book.find(x=>x.id===clip)?.audio){
      const blob=await audioDB('readonly',s=>s.get(clip))
      if(serial!==generation)return
      if(blob){
        player=new Audio(URL.createObjectURL(blob))
        player.onplaying=()=>startedPlaying('Запись')
        player.onended=done;player.onerror=fail
        await routePlayer(player,serial)
        return
      }
    }
    const own=cast()||(cfg.ownEnabled&&studio?.get())
    if(desktop&&cfg.ownEnabled&&!own){done();notify('Сохранённый образец пока недоступен. Ответ показан текстом.');return}
    if(desktop&&(cfg.neural||own)){
      try{
        const ctrl=speechRequest=new AbortController()
        const quick=own?.prosody?.engine==='direct'
        const chunks=cast()?dialogueParts(text):quick&&prepared.has(own,text)?[text]:speechParts(text,quick)
        const cached=quick&&prepared.has(own,chunks[0])
        const fetchPart=phrase=>own?.prosody?.engine==='direct'?prepared.get(own,phrase,ctrl.signal):fetch('/speak',{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({text:phrase,speed:own?.speed||cfg.rate,reference:own?.reference,prosody:own?.prosody}),
          signal:AbortSignal.any([ctrl.signal,AbortSignal.timeout(own?32000:10500)])})
          .then(r=>r.ok?r.blob():null).catch(()=>null)
        const playPart=async pending=>{
          const audio=await pending
          if(serial!==generation)return
          if(!audio)throw Error()
          player=new Audio(URL.createObjectURL(audio))
          player.onplaying=()=>startedPlaying(cached?'Из памяти':'Синтез')
          const upcoming=chunks.length?fetchPart(chunks.shift()):null
          player.onended=()=>{
            if(serial!==generation)return
            if(!upcoming)return done()
            URL.revokeObjectURL(player.src);player=null
            playPart(upcoming).catch(fail)
          }
          player.onerror=fail
          await routePlayer(player,serial)
        }
        await playPart(fetchPart(chunks.shift()))
        return
      }catch{
        if(serial!==generation)return
        if(player){URL.revokeObjectURL(player.src);player=null}
        if(station){holdStation('Не удалось передать голос в выбранный канал. Проверьте устройства.');return}
        if(own){done();notify('Не удалось озвучить фразу выбранным голосом. Ответ доступен текстом.');return}
        if(preview)notify('Нейроголос недоступен, включена системная озвучка.')
      }
    }
    if(station){holdStation('Для выделенного выхода нужен локальный синтез.');return}
    const parts=speechParts(text)
    const next=i=>{
      if(serial!==generation)return
      if(i>=parts.length)return done()
      const piece=parts[i].trim()
      const u=new SpeechSynthesisUtterance(piece)
      const calm=cfg.tone==='calm',warm=cfg.tone==='warm'
      u.lang='ru-RU';u.rate=Number(cfg.rate)*(calm?0.93:1)
      u.pitch=calm?0.95:warm?(piece.endsWith('?')?1.13:1.06):1
      u.voice=voices.find(v=>v.voiceURI===cfg.voice)||null
      u.onstart=()=>startedPlaying('Голос браузера')
      u.onend=()=>i+1===parts.length?done():setTimeout(()=>next(i+1),calm?250:125)
      u.onerror=fail
      synth.speak(u)
      if(duringReply.paused)synth.pause()
    }
    next(0)
  }catch{fail()}
}
const greeting='Здравствуйте! Я виртуальный оператор. Это учебный звонок. Чем могу помочь?'
const prepared=phraseBuffer(async(profile,text,signal)=>{
  const reply=await fetch('/speak',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({text,speed:profile.speed,reference:profile.reference,prosody:profile.prosody}),
    signal:AbortSignal.any([signal,AbortSignal.timeout(80000)])})
  if(profile.prosody.style==='adaptive'&&reply.headers.get('X-Linia-Adaptive')!=='1')return null
  if(profile.prosody.quick&&reply.headers.get('X-Linia-Quick')!=='1')return null
  if(profile.prosody.windows&&reply.headers.get('X-Linia-Windows')!==String(profile.prosody.windows))return null
  return reply.ok&&reply.headers.get('X-Linia-Voice')==='direct'?reply.blob():null
},96)
let preparingVoice=false,stopPreparing=false
function prepareTargets(){
  const rows=currentBook().filter(x=>x.a)
  return [...new Set([...speechParts(greeting,true),...speechQueue(rows,true,false,80)])].slice(0,80)
}
function preparedStatus(note=''){
  const own=studio?.get()
  const enabled=own?.prosody?.engine==='direct'&&cfg.ownEnabled&&cfg.sound
  $('preparePanel').hidden=!enabled||active
  if(!enabled)return
  const targets=prepareTargets()
  const count=targets.filter(t=>prepared.has(own,t)).length
  $('prepareCount').textContent=note||(count===targets.length?'Голос готов для этих фраз. ':
    preparingVoice?'Подготавливаю звук. ':'')+'Готово '+count+' из '+targets.length+' фрагментов.'
  $('prepareSpeech').textContent=preparingVoice?'Остановить подготовку':'Подготовить голос'
  $('prepareSpeech').disabled=preparingVoice?stopPreparing:count===targets.length
  $('clearPrepared').disabled=preparingVoice||!(count||own.preparedClips?.length)
}
$('clearPrepared').onclick=async()=>{
  if(active||preparingVoice||!studio?.get())return
  try{
    if(!await studio.saveClips(studio.get(),[]))throw Error()
    prepared.reset()
    preparedStatus('Сохранённые ответы очищены. ')
  }catch{notify('Не удалось очистить сохранённые ответы.')}
}
$('prepareSpeech').onclick=async()=>{
  if(preparingVoice){stopPreparing=true;preparedStatus('Останавливаю после текущей фразы…');return}
  const own=studio?.get()
  if(active||!cfg.sound||!cfg.ownEnabled||own?.prosody?.engine!=='direct')return
  if(phoneActive||phoneBusy)return notify('Линия занята. Завершите проверку перед подготовкой.')
  const targets=prepareTargets()
  preparingVoice=true;stopPreparing=false;preparedStatus()
  let failed=false,persisted=true
  const clips=[]
  try{
    for(const text of targets){
      if(stopPreparing||active||phoneActive||studio.get()!==own||$('desk').hidden)break
      const clip=await prepared.get(own,text)
      if(!clip){failed=true;break}
      clips.push([text,clip])
      preparedStatus()
    }
  }finally{
    if(clips.length&&studio.get()===own){
      for(const text of targets.slice(clips.length))if(prepared.has(own,text))clips.push([text,await prepared.get(own,text)])
      try{persisted=await studio.saveClips(own,clips)}catch{persisted=false}
    }
    preparingVoice=false
    preparedStatus(failed?'Не все фразы подготовлены. Попробуйте ещё раз. ':!persisted?'Голос готов только до закрытия окна. ':'')
  }
}
$('testVoice').onclick=()=>speak(greeting,null,true)
$('interrupt').onclick=stopSound
const Speech=window.SpeechRecognition||window.webkitSpeechRecognition
function stopMic(){
  if(duringReply.paused)resumeSound()
  const mic=recognition
  recognition=null
  mic?.abort()
  $('mic').className=''
  $('mic').textContent='Микрофон'
  $('hint').textContent='Можно отвечать текстом. Для голосовой проверки подключите наушники.'
  state()
}
async function localSpeech(){
  let stream,ctx,source,node,id,index=0,sending=false,heard=false,focusMode
  const queue=[]
  const post=async data=>{
    const r=await fetch('/voice',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify(data),signal:AbortSignal.timeout(17000),keepalive:data.op==='stop'})
    if(!r.ok)throw Error('voice')
    return r.json()
  }
  const release=()=>{if(id){post({op:'stop',id}).catch(()=>{});id=null}}
  const mic={abort(){
    if(node)node.port.onmessage=null
    source?.disconnect();node?.disconnect()
    stream?.getTracks().forEach(t=>t.stop())
    ctx?.close().catch(()=>{})
    queue.length=0
    release()
  }}
  recognition=mic
  const current=()=>recognition===mic&&active
  function failure(message){
    if(!current())return
    if(station)holdStation(message)
    else stopMic()
    notify(message)
  }
  async function transmit(){
    if(sending)return
    sending=true
    try{
      while(queue.length&&current()){
        const pcm=btoa(String.fromCharCode(...new Uint8Array(queue.shift())))
        const result=await post({op:'chunk',id,index:index++,pcm})
        if(!current())return
        if(result.focus&&result.focus!==focusMode){
          focusMode=result.focus
          notify(focusTitle(focusMode))
        }
        const action=duringReply.next(result,!$('interrupt').disabled)
        if(action==='pause'){
          if(player&&!player.paused)player.pause()
          if(synth?.speaking&&!synth.paused)synth.pause()
          $('state').textContent='Слушаю собеседника'
          continue
        }
        if(action==='continue'){resumeSound();continue}
        if(result.text&&!heard){heard=true;stopSound()}
        if(result.final){
          heard=false
          if(result.text)ask(result.text,result)
        }else if(result.text)$('hint').textContent='Слышу · '+result.text
      }
    }catch{failure('Поток речи прервался. Включите микрофон снова или продолжите текстом.')}
    finally{sending=false}
  }
  $('mic').textContent='Выключить';$('mic').className='live'
  $('hint').textContent='Подключаю микрофон…'
  try{
    ctx=new AudioContext({sampleRate:16000})
    await ctx.resume()
    if(!current())return
    stream=await navigator.mediaDevices.getUserMedia({video:false,audio:station?
      {deviceId:{exact:station.input},channelCount:1,echoCancellation:false,noiseSuppression:false,autoGainControl:false}:
      {channelCount:1,echoCancellation:true,noiseSuppression:true}})
    if(!current()){stream.getTracks().forEach(t=>t.stop());return}
    stream.getAudioTracks()[0].onended=()=>failure('Микрофон отключён.')
    $('hint').textContent='Загружаю локальное распознавание…'
    await ctx.audioWorklet.addModule('/capture.mjs')
    if(!current())return
    const session=await post({op:'start',denoise:cfg.denoise!==false,focus:cfg.focusCaller===true,fast:cfg.fastTurns===true})
    focusMode=session.focus
    id=session.id
    if(!current()){release();return}
    if(session.busy)return failure('Локальный микрофон занят другим диалогом. Повторите через 15 секунд.')
    if(!id)throw Error('voice')
    node=new AudioWorkletNode(ctx,'mono-capture')
    node.port.onmessage=event=>{
      if(!current())return
      if(queue.length>=20)return failure('Распознавание не успевает за звуком. Перезапустите микрофон.')
      queue.push(event.data);transmit()
    }
    source=ctx.createMediaStreamSource(stream)
    source.connect(node);node.connect(ctx.destination)
    $('hint').textContent=['Слушаю на этом компьютере',session.dual&&'двойная проверка',session.vad&&'определение речи',session.denoise&&'фильтр шума',focusTitle(focusMode),session.fast&&'короткие паузы'].filter(Boolean).join(' · ')
    state()
  }catch(e){
    failure(e.name==='NotAllowedError'?'Микрофон не разрешён. Можно продолжить текстом.':
      'Локальное распознавание недоступно. Проверьте микрофон и перезапустите «Линию».')
  }
}
window.addEventListener('pagehide',stopMic)
$('mic').onclick=()=>{
  if(recognition)return stopMic()
  if($('recognizer').value==='local')return localSpeech()
  if(!Speech)return notify('Распознавание недоступно в браузере. Введите текст.')
  if(!confirm('Служба распознавания браузера может отправлять звук на внешний сервер. Включить микрофон для теста?'))return
  const mic=new Speech()
  mic.lang='ru-RU';mic.continuous=true;mic.interimResults=true
  mic.onspeechstart=()=>{if(recognition===mic)stopSound()}
  mic.onresult=e=>{
    if(recognition!==mic)return
    let final='',draft=''
    for(let i=e.resultIndex;i<e.results.length;i++){
      const r=e.results[i]
      if(r.isFinal)final+=' '+r[0].transcript
      else draft+=r[0].transcript
    }
    $('hint').textContent=draft||'Слушаю…'
    if(final.trim())ask(final.trim())
  }
  mic.onerror=e=>{if(recognition===mic){stopMic();notify(e.error==='no-speech'?'Не расслышал. Включите микрофон снова.':'Микрофон или распознавание недоступны. Можно продолжить текстом.')}}
  mic.onend=()=>{if(recognition===mic)stopMic()}
  recognition=mic
  try{mic.start();$('mic').className='live';$('mic').textContent='Выключить';$('hint').textContent='Слушаю…';state()}
  catch{stopMic();notify('Микрофон недоступен.')}
}

function tokens(list){
  return list.reduce((sum,t)=>sum+(t.input||0)+(t.output||0),0)
}
function time(s){
  return [Math.floor(s/60),s%60].map(v=>String(v).padStart(2,'0')).join(':')
}
function elapsed(){return Math.floor((Date.now()-started)/1000)}
setInterval(()=>{if(active)$('clock').textContent=time(elapsed())},500)
function add(t,requestTime){
  turns.push(t)
  const bubble=el('div','',t.user?'bubble client':'bubble')
  bubble.append(el('small',t.user?'Клиент':'Оператор · '+t.route),el('p',t.text))
  if(t.uncertain)bubble.append(el('small','Распознано неуверенно · требуется уточнение'))
  if(t.diagnosis?.used?.length||t.diagnosis?.baseTried||t.diagnosis?.skipped?.length){
    const d=t.diagnosis,skipped=(d.baseTried?1:0)+(d.skipped?.length||0)
    bubble.append(el('small',[d.used?.length?'Предложено шагов · '+d.used.length:'',skipped?'Уже пробовали · '+skipped:'',d.exhausted?'Нужны новые сведения':''].filter(Boolean).join(' · ')))
  }
  if(t.topics?.length)bubble.append(el('small','Осталось вопросов после текущего · '+t.topics.length))
  if(t.trace?.length)bubble.append(el('small',t.trace.join(' → ')+' · '+tokens([t])+' ток.'+(t.partial?' (неполные данные)':'')))
  $('messages').append(bubble)
  $('messages').scrollTop=$('messages').scrollHeight
  $('tokens').textContent=tokens(turns)+' токенов'+(turns.some(t=>t.partial)?' *':'')+(reservedCalls?' · учтено запросов '+reservedCalls:'')
  if(!t.user)speak(t.text,t.clip,false,source=>{
    if(!Number.isFinite(requestTime))return
    t.playMs=Math.max(0,Math.round(performance.now()-requestTime))
    t.playSource=source
    bubble.append(el('small',source+' · выбор ответа '+t.decisionMs+' мс · до начала звука '+Math.max(0,t.playMs-t.decisionMs)+' мс · всего '+t.playMs+' мс'))
    $('messages').scrollTop=$('messages').scrollHeight
  })
}
function currentBook(){return $('support').checked?supportBook(db.book):db.book}
function chips(){
  const qs=currentBook().slice(0,2).map(x=>x.q.split('|')[0])
  const last=active&&turns.at(-1)
  const choices=last?.diagnosis?.choices||(last?.solution?['Помогло','Не помогло']:['Плохо слышно','Перезвоните'])
  $('chips').replaceChildren(...[...qs,...choices].map(q=>button(q,()=>{
    if(!active&&$('stationOn').checked)return notify('Сначала запустите разговор с выбранными аудиоканалами.')
    if(!active)begin()
    ask(q)
  })))
}
let manual=false
$('summary').oninput=()=>manual=true
async function ask(text,recognition){
  if(!active||stationPaused||!text.trim())return
  const requestTime=performance.now()
  pending?.abort()
  stopSound()
  const controller=pending=new AbortController()
  const pilot=$('support').checked
  const book=currentBook()
  const p=hearingCheck(text,recognition,turns)||supportFeedback(text,turns,book)||plan(text,book,turns)
  add({text,user:true,confidence:recognition?.confidence,uncertain:recognition?.uncertain})
  if(!manual)$('summary').value=turns.filter(t=>t.user).map(t=>t.uncertain?'[неразборчиво]':t.text).join(' · ').slice(-1900)
  busy=true;state()
  let r=p
  if(!p.answer){
    const light=$('light').value,strong=$('strong').value
    const remaining=cfg.noModel||(!light&&!strong)?0:cfg.callLimit?Math.max(0,Math.min(2,cfg.callLimit-reservedCalls)):2
    r={...reserve,trace:[cfg.noModel?'Модели отключены':remaining<=0?'Лимит запросов исчерпан':'Нет доступного ответа']}
    if((searchEnabled()||remaining>0)&&p.candidates.length){
      reservedCalls+=remaining
      try{
        const result=await fetch('/reply',{method:'POST',headers:{'Content-Type':'application/json'},
          signal:AbortSignal.any([controller.signal,AbortSignal.timeout(11500)]),
          body:JSON.stringify({plan:p,light,strong,remaining,mask:cfg.mask,book:searchEnabled()&&!p.branch?book.map(({q,a})=>({q,a})):null})})
        if(!result.ok)throw Error()
        r=await result.json()
        if(!controller.signal.aborted)reservedCalls-=remaining-(r.requests??remaining)
        r.clip=book.find(x=>x.a===r.answer)?.id
      }catch{r={...reserve,trace:['Сервер недоступен'],partial:true}}
    }
  }
  if(controller.signal.aborted)return
  busy=false;state()
  r=refineReply(resolveDiagnosis(p,r),turns)
  const solution=!!r.solution||(pilot||book.some(x=>x.a===r.answer&&x.steps?.length))&&['Библиотека','Лёгкая','Сильная'].includes(r.route)
  add({...r,solution,text:r.answer,decisionMs:Math.round(performance.now()-requestTime)},requestTime)
  if(solution)$('hint').textContent='Ответ помог? Скажите «Помогло» или «Не помогло».'
  else if(pilot)$('hint').textContent=r.status?'Завершите разговор, чтобы сохранить итог.':'Ответьте на уточняющий вопрос, чтобы продолжить диагностику.'
  chips()
  if(r.status||pilot||r.diagnosis)$('status').value=r.status||'В работе'
}
$('send').onsubmit=e=>{
  e.preventDefault()
  const v=$('line').value.trim()
  $('line').value=''
  ask(v)
}
function contacts(){
  $('contact').replaceChildren(...db.contacts.map((c,i)=>new Option(c.name,String(i))))
  $('contact').value=String(selected)
}
const fields=['name','note','summary','status']
function sync(){
  const c=db.contacts[selected]
  fields.forEach(k=>c[k]=$(k).value)
  c.name=c.name.trim()||'Без имени'
  contacts()
  return save()
}
function fill(){
  const c=db.contacts[selected]
  fields.forEach(k=>$(k).value=k==='status'&&c[k]==='Наставнику'?'В работе':c[k])
  $('messages').replaceChildren()
  const box=el('div','','empty')
  box.append(el('h2','Проверьте оператора'),el('p','Начните разговор или выберите готовый вопрос внизу. Здесь появятся реплики и источник каждого ответа.'))
  $('messages').append(box)
  $('clock').textContent='00:00'
  $('tokens').textContent='0 токенов'
}
$('contact').onchange=()=>{
  const next=Number($('contact').value)
  sync();selected=next;contacts();fill()
}
$('new').onclick=()=>{
  sync()
  selected=db.contacts.push({name:'Новый контакт',note:'',summary:'',status:'Без результата'})-1
  contacts();fill();save();$('name').select()
}
function controls(){
  preparedStatus()
  for(const k of ['contact','new','miss','support'])$(k).disabled=active
  for(const k of ['mic','submit','line','keepOpen'])$(k).disabled=!active
  for(const key of routingKeys)$(key).disabled=active||stationOpening
  $('holdStation').hidden=!station
  $('holdStation').disabled=stationOpening
  if(station){
    $('mic').disabled=true
    for(const k of ['submit','line'])$(k).disabled=stationPaused||stationOpening
  }
  $('start').textContent=active?'Завершить':'Начать разговор'
  $('start').className=active?'danger':'primary'
  $('save').textContent=active?'Сохранить итог и завершить':'Сохранить карточку'
  state()
}
function begin(){
  if(stationOpening||!selectStation())return
  stopPreparing=true
  sync()
  if(!cfg.noModel&&preferredLocal())void localPower('warm')
  void warmSearch(currentBook())
  reservedCalls=0
  active=true;started=Date.now();turns=[];manual=false
  $('status').value='Без результата';$('summary').value=''
  $('messages').replaceChildren()
  $('clock').textContent='00:00'
  controls()
  if(station)void openStation(true)
  else add({text:greeting,route:'Приветствие'})
  chips()
  $('line').focus()
}
function finish(status){
  const seconds=active?elapsed():0
  if(!active){turns=[];$('summary').value=''}
  pending?.abort()
  if(station)stationMessage('Разговор завершён. Каналы отключены.')
  station=null;stationPaused=false
  active=false;busy=false;stopSound();stopMic()
  if(status)$('status').value=status
  $('line').value=''
  $('clock').textContent=time(seconds)
  const row=Object.fromEntries(fields.map(k=>[k,$(k).value]))
  if($('support').checked&&status!=='Недозвон'&&turns.some(t=>t.user)){
    row.status=status==='В работе'?status:classifyTicket(turns,row.status)
    $('status').value=row.status
    row.ticket='IT-'+id().slice(0,8).toUpperCase()
    row.closed=['Успех','Отказ'].includes(row.status)
    row.task=row.status==='Перезвонить'?'Перезвонить':row.closed?'':'Продолжить диагностику'
  }
  const sourceCard=db.contacts[selected]?.card
  const record={...row,seconds,at:Date.now(),turns,card:sourceCard?.name===row.name?sourceCard:undefined}
  db.logs.unshift(record)
  controls();chips()
  if(sync()){
    notify((row.ticket||'В журнале')+' · '+row.status)
    if(record.ticket&&$('autoCRM').checked)deliver(record)
  }
  if(status==='Недозвон')fill()
}
$('save').onclick=()=>{if(active)finish();else if(sync())notify('Карточка сохранена')}
$('start').onclick=()=>active?finish():begin()
$('miss').onclick=()=>finish('Недозвон')
$('keepOpen').onclick=()=>finish('В работе')

function visibleLogs(){
  const phrase=$('findLog').value.toLowerCase().trim()
  const status=$('outcome').value
  const channel=$('logSource').value
  return db.logs.filter(x=>{
    const outcome=x.status==='Наставнику'?'В работе':x.status
    if($('queue').checked&&(outcome!=='В работе'||x.closed))return false
    if(status&&outcome!==status)return false
    if(channel&&channel!==(x.demo?'demo':x.note==='AudioSocket'?'phone':'desk'))return false
    return !phrase||[x.name,x.summary,x.ticket,x.note,...x.turns.map(t=>t.text)].some(v=>v?.toLowerCase().includes(phrase))
  })
}
function openCallback(x){return !x.demo&&!x.closed&&x.status==='Перезвонить'}
function renderAgenda(rows){
  const queue=rows.filter(openCallback).sort((a,b)=>(a.callbackAt||Infinity)-(b.callbackAt||Infinity))
  $('agenda').hidden=!queue.length
  const list=$('callbackList')
  list.replaceChildren()
  $('calendar').disabled=!queue.some(x=>x.callbackAt)
  $('calendar').onclick=()=>download('linia-calls',callbackCalendar(queue),true)
  for(const x of queue){
    const row=el('div','','row tools')
    const input=el('input','')
    input.setAttribute('aria-label','Перезвонить · '+x.name)
    input.type='datetime-local'
    if(x.callbackAt){
      const d=new Date(x.callbackAt)
      input.value=new Date(x.callbackAt-d.getTimezoneOffset()*60000).toISOString().slice(0,16)
    }
    const label=x.callbackAt?(x.callbackAt<Date.now()?'Срок прошёл':'Запланировано')+' · '+x.callbackId.slice(0,8):'Выберите время'
    const set=button(x.callbackAt?'Перенести':'Запланировать',()=>{
      const when=new Date(input.value).getTime()
      if(!Number.isFinite(when)||when<=Date.now())return notify('Выберите дату и время в будущем.')
      const previous=x.callbackAt
      x.callbackAt=when
      x.callbackId??=id()
      if(!save()){x.callbackAt=previous;return}
      logs()
    })
    const done=button('Выполнено',()=>{
      x.closed=true
      if(!save()){x.closed=false;return}
      logs()
    })
    row.append(el('strong',x.name),el('small',(x.ticket||new Date(x.at).toLocaleString('ru-RU'))+' · '+label),input,set,done)
    list.append(row)
  }
}
function logs(){
  const target=$('logs')
  const rows=visibleLogs()
  renderAgenda(rows)
  const totals=rows.flatMap(x=>x.turns)
  $('stats').replaceChildren()
  for(const [label,value] of [
    ['Попытки',rows.length],['Успехи',rows.filter(x=>x.status==='Успех').length],
    ['Разговоры, мин:сек',time(rows.reduce((s,x)=>s+x.seconds,0))],
    ['Вход / выход, токены',totals.reduce((s,t)=>s+(t.input||0),0)+' / '+totals.reduce((s,t)=>s+(t.output||0),0)+(totals.some(t=>t.partial)?' *':'')]
  ]){
    const block=el('article','')
    block.append(el('small',label),el('b',value))
    $('stats').append(block)
  }
  target.replaceChildren()
  if(totals.some(t=>t.partial))target.append(el('p','* Часть вызовов не вернула статистику. Показаны только известные токены.'))
  if(!rows.length)target.append(el('p','Пока нет записей.'))
  rows.forEach(x=>{
    const d=el('details','')
    d.append(el('summary',[new Date(x.at).toLocaleString('ru-RU'),x.name,x.status+(x.closed?' (закрыто)':''),time(x.seconds),tokens(x.turns)+' ток.'].join(' · ')))
    if(x.summary)d.append(el('p',x.summary))
    if(x.note)d.append(el('p','Примечание · '+x.note))
    x.turns.forEach(t=>{
      d.append(el('p',(t.user?'Клиент':t.route)+(t.uncertain?' (неуверенно)':'')+' — '+t.text))
      if(t.acknowledged)d.append(el('small','Собеседник поддакивал · ответ продолжен'))
      if(t.trace?.length)d.append(el('small',t.trace.join(' → ')+' · '+tokens([t])+' ток.'))
      if(t.playMs!=null)d.append(el('small',t.playSource+' · от получения текста до воспроизведения '+t.playMs+' мс'))
      if(t.decisionMs!=null)d.append(el('small','Выбор ответа · '+t.decisionMs+' мс'+(t.voiceMs==null?'':' · '+t.voiceSource+' · '+t.voiceMs+' мс')))
      if(t.responseMs!=null)d.append(el('small','От распознавания до первого аудиопакета · '+t.responseMs+' мс · '+(t.voiceSource||(t.recorded?'Запись':'Синтез'))))
      if(t.pauseMs!=null)d.append(el('small','От конца фразы до звука ответа ≈ '+t.pauseMs+' мс. Из них на распознавание ≈ '+t.recognitionMs+' мс.'))
    })
    if(x.card?.key&&x.card.name===x.name&&x.status!=='Без результата'){
      d.append(el('small','Карточка · '+x.card.site+' · '+x.card.key))
      d.append(button('Скопировать итог для CRM',async()=>{
        const when=x.callbackAt?'Перезвонить · '+new Date(x.callbackAt).toLocaleString('ru-RU'):''
        const comment=[x.ticket,when,x.status,x.summary].filter(Boolean).join(' · ')
        if(comment.length>1200)return notify('Итог длиннее 1200 символов. Перенесите краткий комментарий вручную.')
        try{
          await navigator.clipboard.writeText(JSON.stringify({type:'linia-result-v1',callbackAt:x.callbackAt,site:x.card.site,key:x.card.key,name:x.name,status:x.status,comment}))
          notify('Вставьте итог в панель расширения на исходной карточке.')
        }catch{notify('Буфер обмена недоступен.')}
      }))
    }
    if(x.ticket)d.append(el('small',(x.demo?'Контрольный звонок':'IT-пилот')+' · '+x.ticket))
    if(['В работе','Наставнику'].includes(x.status)){
      const unresolved=x.turns.findIndex(t=>t.route==='Резерв'||t.route==='Конфликт')
      const question=unresolved>0?x.turns[unresolved-1]:null
      if(question?.user)d.append(button('Добавить вопрос в библиотеку',()=>{
        if($('question').value&&!confirm('Открыть вопрос вместо текущего черновика?'))return
        edit();show('book');$('question').value=question.text.slice(0,300);$('answer').focus()
      }))
    }
    if((!x.ticket||x.demo)&&(x.task||['В работе','Наставнику','Перезвонить'].includes(x.status)))d.append(button(x.closed?'Вернуть в работу':'Закрыть обращение',()=>{
      x.closed=!x.closed
      if(!save()){x.closed=!x.closed;return}
      logs()
    }))
    target.append(d)
  })
}
$('queue').onchange=logs
$('outcome').replaceChildren(new Option('Все итоги',''),...[...$('status').options].map(o=>new Option(o.text,o.value)))
$('findLog').oninput=logs
$('outcome').onchange=$('logSource').onchange=logs
$('resetLog').onclick=()=>{
  $('outcome').value=$('logSource').value=$('findLog').value=''
  $('queue').checked=false;logs()
}
$('csv').onclick=()=>download('linia-summary',csvReport(visibleLogs()))
$('export').onclick=()=>download('linia-log',visibleLogs())
let phoneTimer,phoneBusy=false,phoneActive=false
let lineState,ackTickets=[]
let demoKey
function clearDemoAudio(){
  demoKey=null
  $('sampleDialogueAudio').pause()
  $('sampleDialogueAudio').removeAttribute('src')
  $('sampleDialogueSave').removeAttribute('href')
  $('sampleDialogueAudio').hidden=$('sampleDialogueSave').hidden=true
  $('sampleState').textContent=''
  const node=$('demoAudio')
  node.pause()
  if(node.src)URL.revokeObjectURL(node.src)
  node.removeAttribute('src')
  node.hidden=true
  $('demoAudioInfo').textContent=''
}
async function loadDemoAudio(){
  const key=demoKey
  try{
    const res=await fetch('/phone',{method:'POST',headers:{'Content-Type':'application/json'},
      signal:AbortSignal.timeout(6000),body:JSON.stringify({op:'listenDemo',previewId:key})})
    if(!res.ok||res.headers.get('content-type')!=='audio/wav')throw Error()
    const clip=await res.blob()
    if(key!==demoKey)return
    $('demoAudio').src=URL.createObjectURL(clip)
    $('sampleDialogueAudio').src=$('sampleDialogueSave').href=$('demoAudio').src
    $('sampleDialogueAudio').hidden=$('sampleDialogueSave').hidden=false
    $('demoAudio').hidden=false
    $('demoAudioInfo').textContent='Учебный разговор готов · 8 кГц. Нажмите ▶, чтобы послушать. Звук хранится в памяти окна до следующего запуска или перезагрузки.'
  }catch{
    if(key===demoKey)$('demoAudioInfo').textContent='Аудио проверки недоступно. Запустите проверку повторно.'
  }finally{if(key===demoKey)demoKey=null}
}
const batchNames={waiting:'Ожидает',active:'На линии',unknown:'Проверьте в АТС',missed:'Нет ответа',done:'Завершено'}
$('direction').onchange=()=>{
  const outbound=$('direction').value==='out'
  const duty=$('direction').value==='duty'
  $('countLabel').hidden=outbound||duty
  $('hoursLabel').hidden=$('dutyHelp').hidden=!duty
  $('batchHelp').hidden=$('ariInfo').hidden=duty
  $('batchStart').textContent=duty?'Начать смену':'Начать очередь'
  $('destinations').hidden=!outbound
  phoneControls()
}
function dutyStats(d){
  const values=[...(d.recentPauses||[])].sort((a,b)=>a-b)
  const percentile=p=>values[Math.ceil(p*values.length)-1]??null
  return {
    'Медиана паузы, мс':percentile(.5),'95% пауз до, мс':percentile(.95),
    'Принято':d.received,'Решено':d.resolved,'В работе':d.open??d.escalated??0,
    'Перебиваний':d.interruptions||0,'Сбоев':d.faults,
    'Подготовка ответа, мс':d.replies?Math.round(d.totalMs/d.replies):null,
    'Пауза с распознаванием, мс':d.pauses?Math.round(d.pauseTotalMs/d.pauses):null,
    'Пауза до 1 с, %':d.pauses?Math.round(100*d.pauseFast/d.pauses):null,
    'Восстановлений распознавания':d.recoveries||0,
    'Неразборчивых фраз':d.uncertain??null
  }
}
function showDuty(d){
  $('dutyPanel').hidden=!d
  if(!d)return
  const stamp=t=>new Date(t).toLocaleString('ru-RU',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'})
  const now=Date.now(),end=d.ended||now,elapsed=Math.max(0,end-d.since)
  $('dutyTitle').textContent=d.finished?'Последняя смена':'Входящая смена'
  $('dutyPeriod').textContent='Начало '+stamp(d.since)+' · по плану до '+stamp(d.until)+
    (d.ended?' · завершена '+stamp(d.ended):d.finished?'':' · осталось '+Math.max(0,Math.ceil((d.until-now)/60000))+' мин')
  $('dutyProgress').max=d.until-d.since
  $('dutyProgress').value=Math.min(elapsed,d.until-d.since)
  $('dutyNumbers').replaceChildren(...Object.entries(dutyStats(d)).map(([label,value])=>{
    const tile=el('div','')
    tile.append(el('small',label),el('b',value??'—'))
    return tile
  }))
  $('dutyDetails').textContent='В разговоре '+Math.floor(d.seconds/60)+' мин '+d.seconds%60+' с. '+
    (d.replies?'Замеров от распознавания до первого пакета ответа — '+d.replies+'. Самая долгая подготовка — '+d.maxMs+' мс.':'Задержка появится после разговора с ответом.')+
    (d.pauses?' Пауза включает распознавание и начало озвучки. Измерено '+d.pauses+', максимум '+d.pauseMaxMs+' мс. Задержка сети не учитывается.':'')+
    (lineState.duty?' В списке ниже до 20 последних звонков.':'')
  if(d.recentPauses?.length)$('dutyDetails').textContent+=' Медиана и 95-й процентиль по последним '+d.recentPauses.length+' замерам.'
  const recent=d.incidents?.at(-1)
  if(recent)$('dutyDetails').textContent+=' Последний сбой · '+stamp(recent.at)+' · '+recent.state+(recent.connected?' во время разговора.':' до соединения.')
  $('dutyNotice').textContent=d.reason||(d.retryAt?'Повторный запуск через '+Math.max(0,Math.ceil((d.retryAt-now)/1000))+' с. Сбоев подряд — '+d.consecutive:
    now>=d.until?'Завершаем приём. Новых звонков не будет.':'')
}
$('dutyExport').onclick=()=>{
  const d=lineState?.duty||lineState?.lastDuty
  if(!d)return
  download('linia-shift-'+d.since,{
    'Начало':new Date(d.since).toISOString(),'Плановый конец':new Date(d.until).toISOString(),
    'Фактический конец':d.ended?new Date(d.ended).toISOString():null,'Состояние':d.reason||(d.finished?'Завершена':'Идёт'),
    'Последние сбои':d.incidents||[],...dutyStats(d),'Разговоры, с':d.seconds,'Замеров от распознавания до отправки звука':d.replies||0,
    'Максимальная подготовка, мс':d.replies?d.maxMs:null,
    'Замеров паузы':d.pauses||0,'Максимальная пауза, мс':d.pauses?d.pauseMaxMs:null
  })
}
function showBatch(info){
  if(!info)return
  lineState=info
  if(info.duty&&!info.duty.finished&&$('direction').value!=='duty'){
    $('direction').value='duty'
    $('dutyHours').value=String(Math.round((info.duty.until-info.duty.since)/3600000))
    $('direction').onchange()
  }
  showDuty(info.duty||info.lastDuty)
  $('ariInfo').textContent=info.canDial?'Разрешено номеров · '+info.approved.length+' · исключено после отказа · '+info.blocked:'Для исходящих настройте Asterisk ARI и разрешённые внутренние номера.'
  $('batchState').textContent=info.duty&&!info.duty.finished?'Входящая смена':info.duty?'Смена завершена':
    info.jobs.length?'Ожидают · '+info.waiting+' / '+info.jobs.length:'Нет активной очереди'
  $('crmInfo').textContent=info.canWrite?'Сервер рабочей CRM · '+info.crmHost:'Рабочая CRM не подключена. Доступны журнал и локальная база.'
  $('batchCRM').options[2].disabled=!info.canWrite
  $('batchRetry').hidden=!info.failures
  $('batchRetry').textContent='Повторить отправку в CRM · '+info.failures
  if($('destList').dataset.numbers!==info.approved.join(',')){
    $('destList').dataset.numbers=info.approved.join(',')
    $('destList').replaceChildren()
    for(const n of info.approved){
      const label=el('label','','row'),box=el('input','')
      box.type='checkbox';box.value=n
      label.append(box,el('span','Внутренний '+n))
      $('destList').append(label)
    }
  }
  $('batchJobs').replaceChildren(...info.jobs.map((x,i)=>{
    const row=el('div','','row between')
    row.append(el('span',(i+1)+' · '+(x.number?'Внутренний '+x.number:'Входящий')),
      el('small',[batchNames[x.state],x.outcome].filter(Boolean).join(' · ')))
    return row
  }))
  $('batchWarning').textContent=info.storageError?'Хранилище очереди недоступно. Проверьте свободное место и права доступа.':
    info.failures?'Не все заявки переданы. Проверьте подключение CRM и повторите отправку.':
    info.backlog?'Ожидают подтверждения сохранения · '+info.backlog:''
}
function receiveBatch(rows){
  const ack=[]
  let changed=false
  for(const row of rows){
    const prior=db.logs.find(x=>x.ticket===row.ticket)
    if(!prior){db.logs.unshift(row);changed=true}
    else if(row.delivered&&!prior.delivered){prior.delivered=row.delivered;prior.awaiting=false;changed=true}
    const entry=prior||row
    if(row.delivered&&!row.remote&&!entry.crmId){entry.crmId=row.delivered;changed=true}
    if(!row.awaiting)ack.push(row.ticket)
  }
  if((changed||ack.length)&&save())ackTickets=ack
  if(changed){
    if(!$('log').hidden)logs()
    if(!$('pilot').hidden)renderPilot()
  }
}
function phoneControls(){
  const lock=phoneBusy||phoneActive||!lineState||lineState.storageError
  $('batchStart').disabled=lock||($('direction').value==='out'&&!lineState?.canDial)
  $('batchResume').disabled=lock||!!lineState?.duty||!lineState?.waiting
  $('batchResume').hidden=$('direction').value==='duty'&&!lineState?.waiting||!!lineState?.duty
  $('batchRefresh').disabled=phoneBusy
  $('batchRetry').disabled=phoneBusy||lineState?.syncing
  for(const k of ['direction','batchCount','batchCRM','dutyHours'])$(k).disabled=lock
  $('phoneClips').disabled=phoneBusy||phoneActive
  $('prepareDemo').disabled=$('demoOwn').disabled=phoneBusy||phoneActive
  $('phoneStart').disabled=$('phoneTest').disabled=phoneBusy||phoneActive
  $('phoneStop').disabled=phoneBusy||!(lineState?.running??phoneActive)
  $('lineAlert').hidden=!(lineState?.running??phoneActive)
  $('lineAlert').disabled=phoneBusy
  $('lineAlert').textContent=lineState?.duty&&!lineState.duty.finished?'Остановить смену':'Остановить очередь'
}
async function seedLineVoice(settings,op){
  if(settings.prosody?.engine!=='direct'||!settings.reference)return
  const sample=studio?.get()
  if(!sample?.preparedClips?.length||sample.reference!==settings.reference||
     sample.speed!==settings.speed||sample.prosody.style!==settings.prosody.style||
     !!sample.prosody.quick!==!!settings.prosody.quick)return
  const test=op==='test'
  const topics=test?supportExamples.filter(x=>x.q.includes('уведомления')):settings.book
  const allowed=new Set(speechQueue(topics,true,test,test?20:80))
  const rows=[]
  let bytes=0
  for(const [text,blob] of sample.preparedClips){
    if(!allowed.has(text)||!blob?.size||bytes+blob.size>7200000)continue
    bytes+=blob.size
    rows.push({id:text,audio:true,blob})
  }
  if(!rows.length)return
  const pcm=await phoneRecordings(rows,async(_,fn)=>fn({get:text=>rows.find(x=>x.id===text).blob}))
  if(studio.get()===sample)settings.readyAudio=pcm.map(({index,pcm})=>({text:rows[index].id,pcm}))
}
async function phoneRequest(op,personalDemo=false,trial=null){
  if(phoneBusy||location.protocol==='file:')return
  clearTimeout(phoneTimer)
  let settings={}
  if(op==='test'){
    if(trial)Object.assign(settings,trial)
    else if(personalDemo||$('demoOwn').checked){
      const sample=studio?.get()
      if(!sample)return notify('Сначала сохраните свой образец в разделе «Голос и модели» → «Мой голос».')
      if(sample.prosody?.engine==='direct'&&!await checkStudio())return notify($('myVoiceNotice').textContent)
      if(!personalDemo&&!confirm('Синтезировать ответы виртуального оператора по вашему образцу для одной локальной проверки?'))return
      settings.reference=sample.reference
      settings.speed=sample.speed
      settings.prosody=sample.prosody
      if(personalDemo){
        if(studio.active()||active||preparingVoice)return notify('Завершите текущую запись или подготовку.')
        settings.prosody={engine:'direct',quick:true,style:'adaptive',windows:sample.prosody?.windows||1}
        settings.speed=Math.min(1.05,Math.max(.92,sample.speed||.98))
      }
    }
    if(!settings.reference&&cast())Object.assign(settings,cast())
    clearDemoAudio()
    settings.prepareDemo=!trial&&(personalDemo||$('prepareDemo').checked)
    settings.previewId=demoKey=id()
    $('demoAudioInfo').textContent=settings.name?'Готовлю проверку · '+settings.name:settings.reference?'Готовлю проверку по вашему образцу…':'Готовлю проверку с голосами Windows…'
  }
  if(['start','batch','resume','duty'].includes(op)){
    const items=supportBook(db.book)
    const book=items.map(({q,a,steps})=>({q,a,steps}))
    if(!book.length)return notify('Сначала добавьте примеры в IT-пилоте или загрузите свою методичку.')
    settings={book,light:cfg.noModel?'':$('light').value,strong:cfg.noModel?'':$('strong').value,limit:cfg.callLimit,mask:cfg.mask,
      pace:Number($('pace').value),neural:cfg.neural,speed:cfg.rate,semantic:searchEnabled(),remote:op!=='start'&&$('batchCRM').value==='remote',
      lab:op==='start'?$('autoCRM').checked:$('batchCRM').value==='lab'}
    if($('ownPhone').checked){
      const sample=studio?.get()
      if(sample?.prosody?.engine==='direct'&&!await checkStudio())return notify($('myVoiceNotice').textContent)
      if(!sample||!confirm('Использовать синтез по вашему образцу для всей очереди? При каждом звонке прозвучит представление виртуального оператора.'))return
      settings.reference=sample.reference
      settings.speed=sample.speed
      settings.prosody=sample.prosody
    }
    if(!settings.reference&&cast())Object.assign(settings,cast())
    if(op==='duty'){
      settings.hours=Number($('dutyHours').value)
    }else if(op==='resume'){
      settings.numbers=lineState.jobs.filter(j=>j.state==='waiting').map(j=>j.number)
      settings.expected=settings.numbers.join(',')
    }else if(op==='batch'){
      if($('direction').value==='out'){
        settings.numbers=[...$('destList').querySelectorAll('input:checked')].map(x=>x.value)
        if(!settings.numbers.length||settings.numbers.length>30)return notify('Выберите от 1 до 30 номеров.')
      }else{
        if(!$('batchCount').reportValidity())return
        settings.numbers=Array($('batchCount').valueAsNumber).fill(null)
      }
    }
    const replace=op!=='resume'&&lineState?.waiting
    if(op!=='start'||replace){
      const nums=settings.numbers||[null]
      const description=op==='duty'?'Принимать звонки с тестовой АТС в течение '+settings.hours+' ч. Исходящего набора нет.':
        nums[0]?'Набрать согласованные внутренние номера по одному — '+nums.join(', '):'Принять входящих звонков — '+nums.length
      const destination=settings.remote?'Рабочая CRM · '+lineState.crmHost:settings.lab?'Локальная Django CRM':'Только журнал'
      if(!confirm([description,destination,replace?'Оставшиеся задания предыдущей очереди будут заменены.':'',
        'Закрытие окна не останавливает очередь. Начать?'].filter(Boolean).join('\n')))return
      settings.replaceQueue=!!replace
    }
    if($('phoneClips').checked){
      phoneBusy=true;phoneControls()
      $('phoneState').textContent='Подготовка записей…'
      try{
        settings.clips=await phoneRecordings(items,audioDB)
        if(!settings.clips.length)throw Error('В методичке пилота нет записей. Снимите отметку или добавьте озвучку.')
      }catch(e){
        $('phoneState').textContent='Запуск отменён'
        $('phoneInfo').textContent=e.name==='Error'?e.message:'Не удалось подготовить запись. Проверьте формат или отключите свои записи.'
        phoneBusy=false;phoneControls()
        return
      }
    }
  }
  if(['start','batch','resume','duty'].includes(op))clearDemoAudio()
  phoneBusy=true;phoneControls()
  if(!['status','ack'].includes(op))$('phoneState').textContent=op==='stop'?'Остановка…':'Подготовка…'
  try{
    if(['start','test','duty','batch','resume'].includes(op)){
      try{await seedLineVoice(settings,op)}catch{delete settings.readyAudio}
      settings.denoise=cfg.denoise!==false
      settings.focus=cfg.focusCaller===true
      settings.fast=op==='test'?$('demoFast').checked:cfg.fastTurns===true
    }
    const res=await fetch('/phone',{method:'POST',headers:{'Content-Type':'application/json'},
      signal:AbortSignal.timeout(30000),body:JSON.stringify({op,...settings,tickets:op==='ack'?ackTickets:[]})})
    if(res.status===409){if(op==='test')clearDemoAudio();notify((await res.json()).error);phoneActive=true;return}
    if(!res.ok)throw Error()
    const {turns=[],state,active:inCall,record,interruptions=0,test,line,filters}=await res.json()
    ackTickets=[]
    showBatch(line)
    if(line?.results?.length)receiveBatch(line.results)
    phoneActive=inCall
    $('phoneState').textContent=state
    if(demoKey){
      const measured=turns.filter(t=>Number.isFinite(t.pauseMs))
      const mean=key=>Math.round(measured.reduce((sum,t)=>sum+(t[key]||0),0)/measured.length)
      const timing=measured.length?' · средняя пауза '+mean('pauseMs')+' мс, распознавание '+mean('recognitionMs')+' мс, выбор '+mean('decisionMs')+' мс, озвучка '+mean('voiceMs')+' мс':''
      $('sampleState').textContent=state+' · '+turns.length+' реплик'+(filters?.restored?' · из памяти '+filters.restored:'')+(record?' · '+record.status:'')+timing
    }
    if(demoKey&&!inCall){
      if(test&&state==='Разговор завершён')void loadDemoAudio()
      else clearDemoAudio()
    }
    const box=$('phoneTurns')
    if(box.childElementCount!==turns.length||box.dataset.interruptions!==String(interruptions)||box.dataset.first!==(turns[0]?.text||'')){
      box.dataset.first=turns[0]?.text||''
      box.dataset.interruptions=String(interruptions)
      box.hidden=!turns.length
      box.replaceChildren(...turns.map(t=>el('p',(t.user?'Клиент':'Линия')+(t.interrupted?' (прервано)':'')+(t.uncertain?' (неуверенно)':'')+' — '+t.text)))
      box.scrollTop=box.scrollHeight
    }
    const latest=turns.findLast(t=>t.responseMs!=null)
    const timing=latest?' · Подготовка ответа '+latest.responseMs+' мс'+(latest.pauseMs!=null?' · Вместе с распознаванием ≈ '+latest.pauseMs+' мс':''):''
    const soundInfo=[filters?.dual&&'Vosk + T-one',filters?.vad&&'Silero',filters?.denoise&&'Фильтр шума',focusTitle(filters?.focus),filters?.fast&&'Короткие паузы',turns.some(t=>t.uncertain)&&'Уточнений из-за связи · '+turns.filter(t=>t.uncertain).length].filter(Boolean)
    $('phoneInfo').textContent=[...soundInfo,turns.length?('Перебивания · '+interruptions+timing+(record?' · Итог · '+record.status:'')+(test?' · Проверка не входит в показатели пилота.':'')):''].filter(Boolean).join(' · ')
    if(record&&(!line||test)&&!db.logs.some(x=>x.ticket===record.ticket)){
      db.logs.unshift(record)
      if(!save())db.logs.shift()
      else if(!test&&$('autoCRM').checked)deliver(record)
      if(!$('log').hidden)logs()
      if(!$('pilot').hidden)renderPilot()
    }
  }catch{
    $('phoneState').textContent='Нет ответа сервера'
    $('phoneInfo').textContent='Проверьте запуск новой версии «Линии».'
  }finally{
    phoneBusy=false;phoneControls()
    if(phoneActive||ackTickets.length)phoneTimer=setTimeout(()=>phoneRequest(ackTickets.length?'ack':'status'),1000)
  }
}
$('sampleDialogue').onclick=()=>phoneRequest('test',true)
$('castCall').onclick=()=>{
  if(active||phoneActive||phoneBusy||studio?.active()||castRequest||preparingVoice||running)return notify('Завершите текущую обработку или разговор.')
  const trial=castProfiles.get($('castName').value)
  if(!trial)return
  show('connect',true)
  if($('connect').hidden)return
  $('phoneTest').scrollIntoView?.({block:'center'})
  return phoneRequest('test',false,trial)
}
$('batchStart').onclick=()=>phoneRequest($('direction').value==='duty'?'duty':'batch')
$('lineAlert').onclick=()=>phoneRequest('stop')
$('batchResume').onclick=()=>phoneRequest('resume')
$('batchRetry').onclick=()=>phoneRequest('retry')
$('batchRefresh').onclick=()=>phoneRequest('status')
$('phoneBlock').hidden=location.protocol==='file:'
for(const op of ['test','start','stop']){
  $('phone'+op[0].toUpperCase()+op.slice(1)).onclick=()=>phoneRequest(op)
}
$('moduleFiles').hidden=location.protocol==='file:'
$('moduleFiles').ontoggle=async()=>{
  if(!$('moduleFiles').open)return
  const list=$('moduleResults')
  list.textContent='Читаю список компонентов…'
  try{
    const response=await fetch('/modules',{signal:AbortSignal.timeout(3000)})
    if(!response.ok)throw Error()
    const flags=await response.json()
    list.replaceChildren()
    list.append(el('small','Ускоренное распознавание Vosk'+(flags.fast?' · файлы найдены':' · не хватает файлов'),flags.fast?'badge':'optional'))
    list.append(el('small','Синтез по образцу · '+(flags.voiceDevice==='gpu'?'последняя фраза на NVIDIA':flags.voiceDevice==='cpu'?'последняя фраза на процессоре':flags.cudaVoice?'ускорение NVIDIA настроено, ожидание синтеза':'процессор'),flags.voiceDevice==='gpu'?'badge':'optional'))
    for(const [key,title] of Object.entries({vad:'Определение речи Silero',denoise:'Фильтр шума DPDFNet',focus:'Выделение собеседника VoxLock',second:'Второй распознаватель T-one',qwen:'Локальная модель Qwen',semantic:'Поиск E5',ranker:'Уточнение MiniLM',narrator:'Нейроголос Дмитрий',ownVoice:'Перенос тембра',directVoice:'Прямой синтез по образцу',vosk:'Распознавание Vosk',speech:'Телефонная озвучка',crm:'Django CRM',extension:'Панель браузера'})){
      list.append(el('small',title+(flags[key]?' · файлы найдены':' · не хватает файлов'),flags[key]?'badge':'optional'))
    }
  }catch{list.textContent='Не удалось получить сведения. Перезапустите приложение через значок в области уведомлений.'}
}
let offlineRevision=0
async function showOffline(){
  const rev=++offlineRevision,output=$('offlineStatus'),list=$('offlineList')
  output.textContent='Читаю настройки…'
  list.replaceChildren()
  if(!desktop){output.textContent='В автономном файле доступны библиотека и текстовые ответы. Для голосовых модулей запустите «Линию» с ярлыка.';return}
  try{
    const res=await fetch('/modules',{signal:AbortSignal.timeout(4500)})
    if(!res.ok)throw Error()
    const flags=await res.json()
    if(rev!==offlineRevision)return
    let needs=0
    const row=(name,ready,detail)=>{
      const line=el('div','','row')
      if(!ready)needs++
      line.append(el('b',name),el('small',ready?'Локально':'Проверьте',ready?'badge':'optional'),el('span',detail))
      list.append(line)
    }
    const local=$('recognizer').value==='local'
    row('Распознавание',local&&flags.vosk,!local?'Выберите распознавание на компьютере.':flags.vosk?'Vosk':'Нет файлов Vosk.')
    const selected=cfg.noModel?[]:[$('light').value,$('strong').value].filter(Boolean)
    const external=selected.some(x=>!localNames.includes(x))
    row('Ответы',!external&&(!selected.length||!!flags.qwen),external?'Выберите локальную Qwen или отключите модели.':selected.length?(flags.qwen?'Qwen на компьютере':'Файлы Qwen не найдены.'):'По методичке, без языковой модели.')
    const own=cfg.ownEnabled&&studio?.get()
    if(!cfg.sound)row('Голос',false,'Звук выключен. Доступны текстовые ответы.')
    else if(cast())row('Голос',!!flags.studioVoices,cast().name+(flags.studioVoices?'':' · требуется перезапуск или проверка модуля'))
    else if(cfg.ownEnabled){
      const direct=own?.prosody?.engine==='direct'
      const available=!!own&&(direct?flags.directVoice&&(!own.prosody.windows||flags.multiVoice)&&(!own.prosody.quick||flags.quickVoice):flags.ownVoice&&flags.narrator)
      row('Голос',available,!own?'Образец не загружен.':available?'Сохранённый образец':'Проверьте модули озвучки и версию сервера.')
    }else if(cfg.neural)row('Голос',flags.narrator,flags.narrator?'Дмитрий':'Модуль озвучки не найден.')
    else{
      const voice=voices.find(v=>v.voiceURI===cfg.voice)
      row('Голос',voice?.localService===true,voice?.localService?voice.name:'Выберите установленный русский голос.')
    }
    const count=currentBook().length
    row('Библиотека',count>0,count?'Доступно ответов · '+count:'Добавьте ответы для выбранного режима.')
    output.textContent=needs?'Требуют внимания · '+needs:'Рабочее место настроено для локального разговора'
  }catch{if(rev===offlineRevision)output.textContent='Локальный сервер недоступен. Откройте «Линию» с ярлыка.'}
}
$('offlineRefresh').onclick=showOffline
$('offlineSettings').onclick=()=>show('models')
function renderPlugins(){
  void showOffline()
  const standalone=location.protocol==='file:'
  const local=cfg.recognizer!=='browser'&&!standalone
  const modelCount=new Set([$('light').value,$('strong').value].filter(Boolean)).size
  $('edition').textContent=standalone?'Автономный файл':'Приложение Windows'
  const cards=[
    ['Запись голоса','Библиотека','Запись с микрофона, прослушивание и привязка к конкретному ответу.','book'],
    ['Перенос методички',db.book.length+' ответов','Импорт из CSV, TSV, JSON и текста. Резервные копии включают аудио.','book'],
    ['Распознавание речи',local?'Выбран Vosk':'Выбран браузер','Настройте распознавание русских реплик и голос ответов.','models'],
    ['Речь на фоне',cfg.focusCaller?'Выделение голоса запрошено':'Обычный режим','VoxLock выделяет собеседника по первым фразам. При сбое разговор продолжится с обычным распознаванием.','models'],
    ['Автовыбор модели',cfg.noModel?'Выключен':modelCount?'Выбрано моделей: '+modelCount:'Модели не выбраны','Простые и сложные вопросы можно направить разным моделям. Готовые реплики расходуют ноль токенов.','models'],
    ['Телефония и очередь',phoneActive?'Сеанс запущен':'Требуется АТС','Входящие через AudioSocket и исходящие на выбранные внутренние номера Asterisk.','connect'],
    ['Локальная Django CRM',$('autoCRM').checked?'Автопередача включена':'Ручная передача','Передача учебных заявок с контролем дублей и повторной отправкой.','pilot'],
    ['Панель браузера','Отдельное расширение','Русские поля, привязка подписей к сайту и проверка изменений перед заполнением.','connect'],
    ['Аналитика и экспорт',db.logs.length+' звонков','Отбор по контакту, фразе, каналу и результату. Таблица без текста разговора или полный JSON.','log'],
    ['Вопросы без ответа','В работе','Откройте частый вопрос из журнала и добавьте проверенный ответ в методичку.','queue'],
    ['Перезвоны','Открыто задач · '+db.logs.filter(openCallback).length,'Выберите время для звонка, перенесите задачу или сохраните расписание для календаря.','callbacks']
  ]
  $('pluginList').replaceChildren()
  for(const [title,tag,description,dest] of cards){
    const unavailable=standalone&&['Телефония и очередь','Локальная Django CRM','Автовыбор модели'].includes(title)
    const panel=el('article','')
    const badge=el('small',unavailable?'Нужна серверная версия':tag,unavailable||/не выбраны|Требуется|Отдельное|Выключен/.test(tag)?'optional':'')
    const open=button(dest==='queue'?'Открыть очередь':'Открыть',()=>{
      if(dest==='queue'){
        $('resetLog').click();$('queue').checked=true;show('log')
      }else if(dest==='callbacks'){
        $('resetLog').click();$('outcome').value='Перезвонить';show('log')
        if($('agenda').hidden)notify('Чтобы создать задачу, завершите разговор с итогом «Перезвонить».')
      }else show(dest)
    })
    open.disabled=unavailable
    panel.append(badge,el('h2',title),el('p',description),open)
    $('pluginList').append(panel)
  }
}
const tabs=document.querySelectorAll('button[data-tab]')
function show(k,startingTrial=false){
  if(k!=='models')$('castAudio').pause()
  if(k!=='models'&&studio?.active()){notify('Сначала завершите запись или обработку образца.');return}
  if(k!=='models'){studio?.stopOther();$('myOriginal').pause();$('myExcerpt').pause();$('myResult').pause();$('myPrevious').pause();$('takeAudio').pause()}
  if(k!=='book'&&recorder.active()){notify('Остановите запись перед переходом.');return}
  if(k!=='book')$('recPreview').pause()
  if(running&&k!=='shift'){notify('Сначала остановите учебную смену.');return}
  if(k!=='desk'&&active){notify('Сначала завершите тестовый звонок.');return}
  if(k!=='connect'){endChecks();$('demoAudio').pause()}
  stopSound()
  tabs.forEach(b=>{
    const current=b.dataset.tab===k
    b.classList.toggle('selected',current)
    $(b.dataset.tab).hidden=!current
  })
  if(k==='log')logs()
  if(k==='plugins')renderPlugins()
  if(k==='desk')preparedStatus()
  else stopPreparing=true
  if(k==='models'&&localName)void localPower('state')
  if(k==='models')void loadSpeaker()
  if(k==='pilot')renderPilot()
  if(k==='connect'&&!startingTrial)phoneRequest('status')
}
tabs.forEach(b=>b.onclick=()=>show(b.dataset.tab))
window.onbeforeunload=e=>{
  if(active||recorder.active()||studio?.active()||lineState?.running){e.preventDefault();e.returnValue=true}
}
let soundStream,screenStream,context,frame,checkNumber=0
function endChecks(){
  checkNumber++
  for(const s of [soundStream,screenStream])s?.getTracks().forEach(t=>t.stop())
  soundStream=screenStream=null
  cancelAnimationFrame(frame)
  context?.close().catch(()=>{})
  context=null
  $('meter').value=0
  $('meterInfo').textContent='Микрофон выключен'
  $('preview').srcObject=null
  $('preview').hidden=true
  $('share').textContent='Выбрать вкладку CRM'
  $('testMic').textContent='Проверить микрофон'
}
window.addEventListener('pagehide',endChecks)
$('testMic').onclick=async()=>{
  const stop=!!soundStream
  endChecks()
  if(stop)return
  const n=checkNumber
  try{
    const stream=await navigator.mediaDevices.getUserMedia({audio:true,video:false})
    if(n!==checkNumber)return stream.getTracks().forEach(t=>t.stop())
    soundStream=stream
    stream.getAudioTracks()[0].onended=endChecks
    context=new AudioContext()
    const analyzer=context.createAnalyser()
    context.createMediaStreamSource(stream).connect(analyzer)
    const buf=new Float32Array(analyzer.fftSize)
    $('testMic').textContent='Выключить микрофон'
    $('meterInfo').textContent='Говорите обычным голосом. Шкала показывает уровень сигнала.'
    function measure(){
      if(n!==checkNumber)return
      analyzer.getFloatTimeDomainData(buf)
      $('meter').value=Math.min(1,Math.sqrt(buf.reduce((s,x)=>s+x*x,0)/buf.length)*6)
      frame=requestAnimationFrame(measure)
    }
    measure()
  }catch{if(n===checkNumber){endChecks();notify('Нет доступа к микрофону. Проверьте разрешение и выбранное устройство.')}}
}
$('share').onclick=async()=>{
  const stop=!!screenStream
  endChecks()
  if(stop)return
  const n=checkNumber
  try{
    const stream=await navigator.mediaDevices.getDisplayMedia({video:{displaySurface:'browser'},audio:false,monitorTypeSurfaces:'exclude',selfBrowserSurface:'exclude',surfaceSwitching:'exclude'})
    const track=stream.getVideoTracks()[0]
    if(n!==checkNumber||track.getSettings().displaySurface!=='browser'){
      stream.getTracks().forEach(t=>t.stop())
      return notify('Для просмотра разрешена только вкладка браузера.')
    }
    screenStream=stream
    track.onended=endChecks
    $('preview').srcObject=stream
    $('preview').hidden=false
    $('share').textContent='Остановить просмотр'
  }catch{if(n===checkNumber)notify('Вкладка не выбрана или просмотр недоступен.')}
}
let importedCard=null
$('payload').oninput=()=>{
  importedCard=null
  $('crmName').value=$('crmNote').value=''
  if(!$('payload').value.trim())return
  try{
    const {name,note,site,key}=JSON.parse($('payload').value)
    if(typeof name!=='string'||typeof note!=='string'||name.length>80||note.length>1200)throw Error()
    if(typeof site==='string'&&site.length<300&&typeof key==='string'&&key&&key.length<=100)importedCard={site,key,name}
    $('crmName').value=name;$('crmNote').value=note
  }catch{notify('Вставьте данные из расширения или заполните поля вручную.')}
}
$('accept').onclick=()=>{
  const name=$('crmName').value.trim()
  if(!name)return notify('Укажите имя или псевдоним.')
  sync()
  selected=db.contacts.push({name,note:$('crmNote').value.trim(),summary:'',status:'Без результата',
    card:importedCard?.name===name?importedCard:undefined})-1
  importedCard=null
  $('payload').value=$('crmName').value=$('crmNote').value=''
  contacts();fill();save();show('desk')
}
if(location.protocol==='file:')$('demoLink').hidden=true
let running=false,runId=0
const jobRows=demoQueue.map(job=>{
  const row=el('div','','entry'),tag=el('small','Ожидает')
  row.append(el('b',job.name+' · '+job.topic),el('br',''),tag)
  $('jobs').append(row)
  return tag
})
function action(text){
  $('actions').append(el('p',text))
  $('actions').scrollTop=$('actions').scrollHeight
}
function stopShift(){
  running=false;runId++
  $('runShift').textContent='Начать новую смену'
}
$('runShift').onclick=async()=>{
  if(running){
    stopShift()
    jobRows.forEach(t=>{if(t.textContent==='В работе')t.textContent='Остановлено'})
    return action('Остановлено. Завершённые карточки сохранены.')
  }
  if(!sync())return
  const current=++runId
  running=true
  $('runShift').textContent='Остановить'
  $('actions').replaceChildren()
  jobRows.forEach(t=>t.textContent='Ожидает')
  for(const [index,job] of demoQueue.entries()){
    const result=simulate(job)
    const row=jobRows[index]
    row.textContent='В работе'
    const startedAt=Date.now()
    action('Карточка открыта · '+job.name+' · '+job.topic)
    for(const line of ['Учебный вызов',...result.turns.map(t=>(t.user?'Клиент: ':'Оператор: ')+t.text)]){
      await new Promise(resolve=>setTimeout(resolve,560))
      if(current!==runId)return
      action(line)
    }
    const card={name:job.name+' · Демо',note:job.topic,status:result.status,summary:result.summary}
    db.contacts.push(card)
    db.logs.unshift({...card,...result,at:Date.now(),seconds:Math.round((Date.now()-startedAt)/1000),demo:true})
    if(!save()){
      db.contacts.pop();db.logs.shift();stopShift()
      row.textContent='Ошибка сохранения'
      return action('Смена остановлена. Не удалось сохранить карточку.')
    }
    contacts()
    row.textContent=result.status+' · '+result.summary
    action('Сохранено · '+result.status+' · '+result.summary)
  }
  stopShift()
  action('Очередь обработана. Все пять карточек доступны в журнале.')
}
const delivering=new Set()
async function deliver(row){
  if(delivering.has(row.ticket)||row.crmId)return
  delivering.add(row.ticket)
  if(!$('pilot').hidden)renderPilot()
  try{
    const {name,summary,status,ticket}=row
    const response=await fetch('/lab-ticket',{method:'POST',headers:{'Content-Type':'application/json'},
      signal:AbortSignal.timeout(30000),body:JSON.stringify({name,summary,status,ticket})})
    if(!response.ok)throw Error()
    const payload=await response.json()
    if(payload.ticket!==ticket||!Number.isInteger(payload.id))throw Error()
    row.crmId=payload.id;row.failed=false
    notify('Django CRM · заявка № '+row.crmId)
  }catch{
    row.failed=true
    notify('Заявка осталась в «Линии». Проверьте запуск новой версии сервера и повторите передачу.')
  }finally{
    delivering.delete(row.ticket);save()
    if(!$('pilot').hidden)renderPilot()
  }
}
function pilotNumbers(){
  const r=pilotReport(db.logs,db.spend)
  $('kpi').replaceChildren()
  for(const [title,value] of [
    ['Обращения',r.total],['Подтверждено без повтора',r.solved],
    ['Доля решений',r.rate===null?'—':r.rate+'%'],['Открыты',r.open],['Повторы',r.repeats]
  ]){
    const node=el('article','')
    node.append(el('small',title),el('b',value))
    $('kpi').append(node)
  }
  $('unitCost').textContent=r.perSolution===null?'Для расчёта нужны расходы и хотя бы одно решение.':r.perSolution.toLocaleString('ru-RU')+' ₽ за подтверждённое решение'
}
function renderPilot(){
  pilotNumbers()
  $('spend').value=db.spend??''
  const list=$('tickets')
  list.replaceChildren()
  for(const x of db.logs.filter(x=>x.ticket&&!x.demo&&(!x.closed||!$('onlyOpen').checked))){
    const d=el('details','')
    const outcome=x.repeated?'Повтор':x.status==='Успех'?'Решено':x.status
    d.append(el('summary',[x.ticket,x.name,outcome,x.closed?'закрыто':'открыто'].join(' · ')))
    d.append(el('small',new Date(x.at).toLocaleString('ru-RU')),el('p',x.summary))
    if(x.task)d.append(el('b',x.task))
    x.turns.forEach(t=>d.append(el('p',(t.user?'Клиент':t.route)+' — '+t.text)))
    const actions=el('div','','row')
    if(x.remote)d.append(el('p',x.delivered?'Передано в рабочую CRM · № '+x.delivered:'Ожидает подтверждения рабочей CRM'))
    else if(x.crmId)d.append(el('p','Передано в локальную Django CRM · № '+x.crmId))
    else if(delivering.has(x.ticket))d.append(el('p','Передаём в локальную CRM…'))
    else if(location.protocol!=='file:'){
      if(x.failed)d.append(el('p','Нет подтверждения приёма в CRM'))
      actions.append(button('Передать в локальную Django CRM',()=>deliver(x)))
    }
    if(x.status==='Успех'&&!x.repeated){
      actions.append(button('Отметить повтор',()=>{
        x.repeated=true;x.closed=false;x.task='Разобрать повторное обращение'
        save();renderPilot()
      }))
    }else if(x.status!=='Отказ'){
      actions.append(button(x.closed?'Вернуть в работу':'Закрыть вручную',()=>{
        x.closed=!x.closed;save();renderPilot()
      }))
    }
    d.append(actions)
    list.append(d)
  }
  if(!list.children.length)list.append(el('p','Обращений пока нет. Нажмите «Начать тест» и завершите диалог после ответа.'))
}
$('onlyOpen').onchange=renderPilot
$('autoCRM').disabled=location.protocol==='file:'
$('spend').onchange=()=>{
  if(!$('spend').reportValidity())return
  db.spend=$('spend').value===''?null:$('spend').valueAsNumber
  save();pilotNumbers()
}
$('report').onclick=()=>download('linia-pilot',{
  type:'Локальный учебный пилот',date:new Date().toISOString(),
  metrics:pilotReport(db.logs,db.spend),
  tickets:db.logs.filter(x=>x.ticket&&!x.demo).map(({ticket,at,status,seconds,closed,repeated})=>({ticket,at,status,seconds,closed,repeated:!!repeated}))
})
$('support').onchange=()=>{
  stopPreparing=true;preparedStatus();chips()
  if($('support').checked&&!currentBook().length)notify('Добавьте методичку или примеры через раздел «IT-пилот».')
}
$('sampleIT').onclick=()=>addExamples(supportExamples)
$('sampleDiagnosis').onclick=()=>addExamples(diagnosticExamples)
function addExamples(source){
  const rows=source.filter(s=>!db.book.some(x=>x.q.split('|').some(q=>s.q.split('|').includes(q))))
  if(!rows.length)return notify('Эти вопросы уже есть в библиотеке.')
  if(rows.length+db.book.length>1000)return notify('Нет места в библиотеке. Лимит — 1000 ответов.')
  db.book.push(...rows.map(x=>({...x,id:id()})))
  if(!save()){db.book.splice(-rows.length);return}
  renderBook();preparedStatus();notify('Добавлено примеров · '+rows.length)
}
$('trySupport').onclick=()=>{
  if(!supportBook(db.book).length)return notify('Сначала добавьте примеры ниже или загрузите свою методичку.')
  $('support').checked=true
  show('desk')
  if($('stationOn').checked)return notify('Для проверки на аудиоканалах нажмите «Начать разговор».')
  begin()
}
contacts();fill();controls();renderBook();show(desktop&&location.hash==='#myVoice'?'models':'desk')
$('bootNotice').hidden=true
if(location.protocol!=='file:')void phoneRequest('status')
