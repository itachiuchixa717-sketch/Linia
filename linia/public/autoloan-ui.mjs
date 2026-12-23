import {wireLiveMic,wireVoicePrepare} from './live-mic.mjs'
import {parseDemoDb,startCrmCall,handleCrmTurn,crmCardFor,recordSave,readOnlyConsensus} from './autoloan-crm.mjs'
import {parseGuide,startCall,handleTurn,cardFor,saveLocalCard,chooseRecording} from './autoloan.mjs'
import {handleSemanticTurn} from './autoloan-semantic-turn.mjs'
import {demoCases} from './autoloan-cases.mjs'
const $=id=>document.getElementById(id)
const storage='linia-autoloan-education-journal-v4'
let guide=[],call=null,journal=[],db=null,semanticReady=false,turnPending=false
try{const cached=JSON.parse(localStorage.getItem(storage)||'[]');if(Array.isArray(cached))journal=cached.filter(x=>typeof x.id==='string'&&x.id.startsWith('DEMO-')&&x.loanApplicationCreated===false&&x.realContactScheduled===false)}catch{}
const node=(tag,text,klass)=>{const element=document.createElement(tag);element.textContent=text;if(klass)element.className=klass;return element}
const ready=()=>guide.length>0
function controls(){
  const active=!!call&&!call.ended
  $('clientText').disabled=!active||turnPending;$('sendTurn').disabled=!active||turnPending
  $('saveCall').disabled=!call
  $('newCall').disabled=!ready();$('newCrmCall').disabled=!ready()||!db;$('runCase').disabled=!ready();$('runAll').disabled=!ready()
}
function renderCard(card,target){
  target.replaceChildren()
  for(const [label,value] of [
    ['Номер',card.id],['Клиент',card.client],['Тип',card.mode],['Статус',card.status],['Тема',card.topic],['Итог',card.summary],
    ['Источники методички',card.sources.map(x=>x.id+' · '+x.topic+(x.sourceUrl?' · '+x.sourceUrl:'' )).join('; ')||'Нет подтверждённых пунктов'],
    ['Следующее действие',card.nextAction],['Неотвеченные вопросы',card.unresolved.join('; ')||'Нет'],
    ['Заявка на кредит создана','Нет'],['Реальная связь запланирована','Нет']
  ]){target.append(node('h3',label),node('p',value))}
  if(card.contactPreference)target.append(node('h3','Предпочтение связи'),node('p',card.contactPreference))
  if(card.previousCard&&card.currentCard){
    target.append(node('h3','Карточка до звонка'),node('p','Просмотрено: '+card.previousCard.viewedModel+'; текущий интерес: '+card.previousCard.currentModel),
      node('h3','Карточка после звонка'),node('p','Просмотрено: '+card.currentCard.viewedModel+'; текущий интерес: '+card.currentCard.currentModel),
      node('p','Предпочтения: '+(card.currentCard.preferences.join('; ')||'Не указаны')),node('p','История: '+card.currentCard.history.join('; ')))
  }
  if(card.actionLog?.length){target.append(node('h3','Действия оператора'));for(const a of card.actionLog)target.append(node('p',a.order+'. '+a.action+' · '+a.detail))}
  const details=node('details','');details.append(node('summary','Со слов клиента'),node('p',card.facts.join('\n')||'Пока ничего'));target.append(details)
}
function render(){
  $('dialogue').replaceChildren()
  if(call){
    $('callStatus').textContent=call.ended?'Учебный звонок завершён':'Учебный входящий звонок · '+call.caseId
    for(const turn of call.turns){
      const li=node('li','',turn.speaker==='client'?'bubble client':'bubble')
      li.append(node('small',turn.speaker==='client'?'Клиент':'Виртуальный оператор'+(turn.source?' · '+turn.source:'')),node('p',turn.text))
      $('dialogue').append(li)
    }
    renderCard(crmCardFor(call),$('cardPreview'))
  }
  $('journal').replaceChildren()
  if(!journal.length)$('journal').append(node('p','Карточек пока нет.'))
  for(const card of journal){
    const details=node('details','')
    details.append(node('summary',card.id+' · '+card.topic+' · '+card.status))
    const content=node('div','');renderCard(card,content);details.append(content);$('journal').append(details)
  }
  controls()
  updateRecording()
}
function save(){
  if(!call)return
  call.ended=true
  recordSave(call)
  journal=saveLocalCard(journal,crmCardFor(call,{finish:true}))
  try{localStorage.setItem(storage,JSON.stringify(journal));$('savedStatus').textContent='Учебная карточка обновлена в локальном журнале.'}
  catch{$('savedStatus').textContent='Карточка готова, но браузер не разрешил постоянное сохранение. Скачайте JSON.'}
  render()
}
function setGuide(text,label){
  const next=parseGuide(text)
  if(call&&!call.ended)throw Error('Сначала завершите текущий разговор.')
  guide=next
  $('guideStatus').textContent=label+' · '+guide.length+' пунктов • только учебный режим'
  $('guidePreview').textContent=guide.map(x=>x.id+' · '+x.topic+'\n'+(x.sourceUrl?x.sourceUrl+' · '+x.sourceDate+'\n':'')+x.answer+'\nСледующий шаг: '+x.nextStep).join('\n\n')
  controls()
  updateRecording()
}
async function defaultGuide(){
  try{const response=await fetch('/autoloan-guide.json');if(!response.ok)throw Error('Методичка недоступна');setGuide(await response.text(),'Загружена методичка по публичным условиям Т-Банка')}
  catch(e){$('guideStatus').textContent=e.message}
}
$('defaultGuide').onclick=()=>void defaultGuide()
$('guideFile').onchange=async e=>{
  const file=e.target.files[0];if(!file)return
  try{if(file.size>100000)throw Error('Максимальный размер файла: 100 КБ.');setGuide(await file.text(),'Загружена пользовательская учебная методичка')}
  catch(err){$('guideStatus').textContent='Не загружено: '+err.message}
  e.target.value=''
}
for(const c of demoCases){const option=node('option',c.label);option.value=c.caseId;$('caseChoice').append(option)}
function runCase(c){
  if(call&&!call.ended)save()
  call=startCall(c.caseId,c.name,c.existingCard)
  for(const line of c.lines)handleTurn(call,line,guide)
  save()
}
$('runCase').onclick=()=>runCase(demoCases.find(c=>c.caseId===$('caseChoice').value))
$('runAll').onclick=()=>{for(const c of demoCases)runCase(c)}
$('newCall').onclick=()=>{
  if(call&&!call.ended&&!confirm('Завершить текущий учебный разговор и создать новый?'))return
  if(call&&!call.ended)save()
  call=startCall('DEMO-CALL-'+Date.now().toString(36).toUpperCase(),'Новый учебный клиент')
  $('savedStatus').textContent=''
  render();$('clientText').focus()
}
$('clientForm').onsubmit=async e=>{
  e.preventDefault()
  try{await submitTurn($('clientText').value,{recognitionCertain:true});}
  catch(err){$('callStatus').textContent=err.message}
}
$('saveCall').onclick=save
$('exportCards').onclick=()=>{
  const url=URL.createObjectURL(new Blob([JSON.stringify(journal,null,2)],{type:'application/json'}))
  const link=document.createElement('a');link.href=url;link.download='linia-autoloan-demo-cards.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),2000)
}


// Only play a recording when *all* actual workflow turns and source IDs agree.
let recordings=[],compact=[]
function updateRecording(){
 const player=$('callAudio'),label=$('audioStatus')
 const match=chooseRecording(call,recordings,compact)
 const allowed=!!match
 const source=allowed?'/'+match.file:''
 if(player.getAttribute('src')!==source){player.pause();if(source)player.setAttribute('src',source);else player.removeAttribute('src');player.load()}
 player.hidden=!allowed
 label.textContent=allowed?'Предварительно озвученная симуляция этого сценария · '+Math.round(match.duration_s)+' сек. Два синтетических голоса. Не живой звонок.':'Запустите один из трёх исходных сценариев. Для изменённой методички или собственного разговора готовой записи нет.'
}
async function loadRecordings(){
 try{const r=await fetch('/audio-report.json');if(r.ok)recordings=(await r.json()).calls||[]}catch{}
 try{const r=await fetch('/compact-meta.json');if(r.ok)compact=await r.json()}catch{}
 updateRecording()
}
void loadRecordings()

function installDb(text){
 db=parseDemoDb(text);$('crmClient').replaceChildren()
 for(const c of db.clients){const o=node('option',c.id+' · '+c.currentModel);o.value=c.id;$('crmClient').append(o)}
 $('dbStatus').textContent=db.clients.length+' учебных клиентов · '+db.vehicles.length+' моделей. Данные не реальные.'
 $('catalogPreview').textContent=db.vehicles.map(v=>v.model+' · '+v.kind+' · '+v.gear+' · '+v.equipment).join('\n')
 controls()
}
$('dbFile').onchange=async e=>{const f=e.target.files[0];if(!f)return;try{if(f.size>100000)throw Error('Размер файла превышает 100 КБ.');installDb(await f.text())}catch(err){$('dbStatus').textContent=err.message}}
$('newCrmCall').onclick=()=>{
 if(call&&!call.ended)save()
 call=startCrmCall($('crmClient').value,db,journal);$('savedStatus').textContent='';render();$('clientText').focus()
}
async function loadDb(){try{const r=await fetch('/autoloan-db.json');if(!r.ok)throw Error('Учебная база недоступна');installDb(await r.text())}catch(e){$('dbStatus').textContent=e.message}}
wireVoicePrepare({button:$('prepareVoice'),status:$('prepareStatus')})
$('prepareSemantic').onclick=async()=>{
 if($('prepareSemantic').disabled)return
 $('prepareSemantic').disabled=true;$('semanticStatus').textContent='Подготавливаю компактный локальный ИИ…'
 try{const r=await fetch('/semantic-prepare',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}',signal:AbortSignal.timeout(40000)});semanticReady=r.ok&&(await r.json()).ready===true}catch{semanticReady=false}
 $('semanticStatus').textContent=semanticReady?'Локальный ИИ готов. Используется только для непонятных реплик.':'Локальный ИИ недоступен. Обычный режим продолжает работать.'
 $('prepareSemantic').disabled=false
}
async function submitTurn(text,{recognitionCertain=false,isCurrent=()=>true,signal}={}){
 if(!call||call.ended)throw Error('Сначала начните разговор по учебной карточке.')
 if(turnPending)throw Error('Предыдущая реплика ещё обрабатывается.')
 const target=call,capturedGuide=guide,current=()=>call===target&&guide===capturedGuide&&isCurrent()
 $('micRecovery').textContent='';$('clientText').value=''
 turnPending=true;controls()
 try{
  const result=await handleSemanticTurn(target,text,capturedGuide,{recognitionCertain,isCurrent:current,choose:semanticReady?async value=>{
   const abort=signal?AbortSignal.any([signal,AbortSignal.timeout(2600)]):AbortSignal.timeout(2600)
   const r=await fetch('/semantic-choose',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text:value,recognitionCertain}),signal:abort})
   if(!r.ok)return null
   return (await r.json()).selection
  }:null})
  if(!result||!current())return ''
  if(target.ended)save();else render()
  return result.text
 }finally{turnPending=false;controls()}
}

wireLiveMic({button:$('micButton'),manualButton:$('manualMic'),playButton:$('playMicReply'),status:$('micStatus'),readOnlyConsensus:(a,b)=>readOnlyConsensus(call,a,b,guide),onTiming:t=>{$('micTiming').textContent='Последняя реплика: ожидание тишины '+t.endpointMs+' мс · распознавание '+(t.asrMode==='stream'?'потоковое ':'пакетное ')+t.asrMs+' мс · решение '+t.decisionMs+' мс · первый синтез '+t.ttsMs+' мс · до запуска звука ~'+t.firstPlaybackMs+' мс.'},shouldContinue:()=>!!call&&!call.ended,beforeStart:async()=>{
 if(!ready())throw Error('Методичка ещё загружается. Попробуйте через секунду.')
 if(!call||call.ended){
   call=db?startCrmCall($('crmClient').value,db,journal):startCall('DEMO-CALL-'+Date.now().toString(36).toUpperCase(),'Новый учебный клиент')
   render()
 }
 // Only the explicit Start action reaches this hook. The backend checks the
 // lifetime of existing workers and skips inference when they are already warm.
 // Until it confirms readiness, wireLiveMic must not open the microphone.
 $('micStatus').textContent='Подготавливаю локальные модели до начала разговора. Микрофон выключен; можно остановить.'
 const prepared=await fetch('/live-prepare',{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:new Uint8Array(0),signal:AbortSignal.timeout(100000)})
 if(!prepared.ok||!(await prepared.json()).prepared)throw Error('Не удалось подготовить голосовые модели. Повторите запуск или используйте текст.')
},onUncertain:({text,alternate})=>{if(call&&!call.ended){$('clientText').value=text;$('micRecovery').textContent='Варианты распознавания: '+text+(alternate?' / '+alternate:'')+'. Можно повторить голосом или исправить текст и отправить.'}},sendText:submitTurn})
fetch('/live-status').then(r=>r.json()).then(c=>$('micStatus').textContent=c.asr&&c.tts?'Локальные модели готовы к запуску. Начните разговор, затем нажмите кнопку микрофона.':'Локальные модели не установлены; продолжите текстом или прослушайте готовые звонки.').catch(()=>$('micStatus').textContent='Локальный звук недоступен; продолжите текстом.')
render();void defaultGuide();void loadDb()
