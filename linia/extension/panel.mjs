import {card,verifyUpdate} from './card.mjs'
import {plan,parseBook,supportFeedback,reserve,refineReply,resolveDiagnosis} from './engine.mjs'
const $=id=>document.getElementById(id)
const say=(text,error=false)=>{ $('msg').textContent=text;$('msg').dataset.error=String(error) }
const titles={callback:'Время перезвона',key:'Номер обращения',name:'Имя клиента',note:'Примечание',status:'Статус',issue:'Описание'}
let target,site,frameDoc,view,review,labels={},busy=false,paused=true,book=[],turns=[]
for(const [k,text] of Object.entries(titles)){
  const label=document.createElement('label')
  label.textContent=text
  const input=document.createElement('input')
  input.id='map-'+k;input.maxLength=80
  label.append(input);$('fields').append(label)
}
const outcomes=['В работе','Успех','Перезвонить','Отказ','Недозвон']
for(const [i,title] of outcomes.entries()){
  const label=document.createElement('label')
  const input=document.createElement('input')
  input.id='outcome'+i;input.maxLength=80;input.placeholder=title
  label.textContent=title;label.append(input);$('outcomes').append(label)
}
function mapStatus(status){
  const wanted=labels.statusNames?.[status]||status
  return view?.options.filter(x=>x===wanted).length===1?wanted:''
}
function cancel(){
  review=null;$('review').hidden=true;$('diff').textContent=''
}
function reset(){
  cancel()
  view=null;turns=[]
  for(const key of ['ref','who','note','answer'])$(key).textContent=''
  $('speak').disabled=true
  $('callbackAt').value='';$('callbackBox').hidden=true
  $('status').replaceChildren()
  $('saveCard').checked=false
  $('saveCard').disabled=true
  $('resultImport').value=$('question').value=$('draft').value=''
  speechSynthesis.cancel()
}
function pause(text){
  paused=true;reset()
  $('pause').textContent='Подключить'
  say(text)
}
function render(next){
  if(view&&JSON.stringify(view)===JSON.stringify(next))return
  const prior=view
  reset()
  view=next
  $('who').textContent=next.name||'Имя не найдено'
  $('ref').textContent=[next.key,next.status].filter(Boolean).join(' · ')
  $('note').textContent=[next.issue,next.note].filter(Boolean).join('\n')||'Примечание пустое или недоступно'
  $('question').value=next.issue.slice(0,700)
  $('status').replaceChildren(new Option('Оставить как есть',''),...next.options.map(s=>new Option(s,s)))
  $('status').disabled=!next.canStatus
  $('callbackBox').hidden=!next.canCallback
  $('saveCard').disabled=!next.canSave
  const misses=next.missing.map(k=>titles[k]).join(', ')
  say((prior?'Карточка изменилась. Черновик сброшен. ':'')+(misses?'Проверьте поля: '+misses:'Карточка распознана'))
}
async function exec(action,change){
  const [tab]=await chrome.tabs.query({currentWindow:true,active:true})
  if(tab?.id!==target||!tab.url||new URL(tab.url).origin!==site)throw Error('Сменились вкладка или сайт. Подключите заново.')
  const dest={tabId:target}
  if(action==='apply')dest.documentIds=[frameDoc]
  const [r]=await chrome.scripting.executeScript({target:dest,func:card,args:[action,site,labels,change??null]})
  if(!r?.result)throw Error('Не удалось прочитать страницу')
  if(r.result.error)throw Error(r.result.error)
  if(action==='read'){
    if(frameDoc&&frameDoc!==r.documentId)reset()
    frameDoc=r.documentId
  }
  return r.result
}
async function check(manual=false){
  if(paused||busy||document.hidden)return
  busy=true
  try{
    const next=await exec('read')
    if(!paused)render(next)
    if(manual&&!paused)say('Поля перечитаны. Проверьте соответствие карточке.')
  }catch{pause('Нет доступа к активной карточке. Откройте расширение на нужной вкладке.')}
  finally{busy=false}
}
async function connect(){
  if(busy)return
  try{
    const [t]=await chrome.tabs.query({currentWindow:true,active:true})
    const u=new URL(t.url)
    if(!((u.protocol==='https:')||(['http://127.0.0.1:4179','http://127.0.0.1:4180'].includes(u.origin))))throw Error()
    target=t.id;site=u.origin
    $('site').textContent=u.host
    labels=(await chrome.storage.local.get(site))[site]||{}
    for(const k of Object.keys(titles))$('map-'+k).value=labels[k]||''
    outcomes.forEach((s,i)=>$('outcome'+i).value=labels.statusNames?.[s]||'')
    frameDoc=null;paused=false
    $('pause').textContent='Остановить'
    await check()
  }catch{pause('Откройте расширение в разрешённой CRM по HTTPS или на локальном стенде.')}
}
$('pause').onclick=()=>paused?connect():pause('Чтение остановлено')
$('refresh').onclick=()=>paused?connect():check(true)
$('map').onclick=async()=>{
  if(paused||busy)return say('Подключите карточку')
  labels=Object.fromEntries(Object.keys(titles).map(k=>[k,$('map-'+k).value.trim()]))
  labels.statusNames=Object.fromEntries(outcomes.map((s,i)=>[s,$('outcome'+i).value.trim()]))
  await chrome.storage.local.set({[site]:labels})
  reset();await check()
}
$('open').onclick=async()=>{
  if(paused||busy)return
  try{await exec('open');await check()}
  catch(e){say(e.message,true)}
}
$('copy').onclick=async()=>{
  if(!view?.name)return say('Сначала укажите поле имени')
  try{
    await navigator.clipboard.writeText(JSON.stringify({name:view.name.slice(0,80),note:[view.issue,view.note].filter(Boolean).join('\n').slice(0,1200),site,key:view.key}))
    say('Вставьте в «Линия → Подключение».')
  }catch{say('Не удалось скопировать',true)}
}

$('faq').onchange=async()=>{
  try{
    const f=$('faq').files[0]
    if(!f||f.size>3000000)throw Error('Выберите файл JSON до 3 МБ')
    book=parseBook(await f.text())
    $('count').textContent='Ответов до закрытия панели: '+book.length
  }catch(e){say(e.message,true)}
}
$('ask').onsubmit=e=>{
  e.preventDefault()
  const text=$('question').value.trim()
  if(!view||!text)return say('Подключите карточку и введите реплику')
  cancel()
  const p=supportFeedback(text,turns,book)||plan(text,book,turns)
  const r=refineReply(resolveDiagnosis(p,p.answer?p:reserve),turns)
  turns.push({user:true,text},{...r,text:r.answer,solution:!!r.solution||r.route==='Библиотека'})
  $('answer').textContent=r.answer
  $('speak').disabled=false
  $('question').value=''
  $('draft').value=turns.filter(t=>t.user).map(t=>t.text).join(' · ').slice(0,1200)
  const outcome=r.status||'В работе'
  if(outcome!=='Перезвонить')$('callbackAt').value=''
  $('status').value=mapStatus(outcome)
  say(r.status?'Рекомендация · '+r.status:'Диалог продолжается. Уточните результат у клиента.')
}
$('speak').onclick=()=>{
  if(!view||!$('answer').textContent)return
  speechSynthesis.cancel()
  const phrase=new SpeechSynthesisUtterance($('answer').textContent)
  phrase.lang='ru-RU'
  speechSynthesis.speak(phrase)
}
$('resultImport').oninput=()=>{
  cancel()
  const raw=$('resultImport').value.trim()
  if(!raw)return
  $('callbackAt').value=$('draft').value=$('status').value=''
  $('saveCard').checked=false
  try{
    const x=JSON.parse(raw)
    if(paused||!view?.key||x.type!=='linia-result-v1'||x.site!==site||x.key!==view.key||
       !view.name||x.name!==view.name||!outcomes.includes(x.status)||typeof x.comment!=='string'||x.comment.length>1200)
      throw Error()
    if(view.canCallback&&x.status==='Перезвонить'&&Number.isSafeInteger(x.callbackAt)&&x.callbackAt>Date.now()){
      const at=new Date(x.callbackAt)
      $('callbackAt').value=new Date(at.getTime()-at.getTimezoneOffset()*60000).toISOString().slice(0,16)
    }
    $('draft').value=x.comment
    $('status').value=mapStatus(x.status)
    $('resultImport').value=''
    say($('status').value?'Итог перенесён в черновик. Проверьте изменения.':'Выберите соответствующий статус вручную · '+x.status)
  }catch{say('Не удалось сверить итог и открытую карточку. Проверьте сайт, номер и имя.',true)}
}
$('draft').oninput=cancel
$('callbackAt').oninput=cancel
$('status').onchange=()=>{cancel();$('callbackAt').value=''}
$('saveCard').onchange=cancel
$('preview').onclick=()=>{
  cancel()
  if(!view||(!view.name&&!view.key))return say('Не удалось определить клиента',true)
  const status=$('status').value,comment=$('draft').value.trim()
  const callback=view.canCallback?$('callbackAt').value:''
  if(callback&&Date.parse(callback)<=Date.now())return say('Укажите будущее время.',true)
  if(!status&&!comment&&!callback)return say('Выберите статус или добавьте комментарий')
  if(comment&&!view.canNote)return say('Нет доступного поля комментария. Настройте подпись или очистите черновик.',true)
  const save=$('saveCard').checked&&view.canSave
  review={before:view,status,comment,save,callback}
  $('apply').textContent=save?'Заполнить и сохранить карточку':'Подтвердить заполнение'
  $('diff').textContent=[view.key,view.name,callback&&('Перезвон · '+(view.callback||'не назначен')+' → '+callback),status&&('Статус: '+view.status+' → '+status),comment&&('Добавить: '+comment),save?'Будет нажата кнопка сохранения формы.':''].filter(Boolean).join('\n')
  $('review').hidden=false
}
$('apply').onclick=async()=>{
  if(!review||busy||paused)return say('Проверьте изменения заново')
  busy=true
  const change=review
  cancel()
  try{
    const result=await exec('apply',change)
    if(paused)return
    await new Promise(resolve=>setTimeout(resolve,result.submitted?850:250))
    if(paused)return
    const updated=await exec('read')
    if(paused)return
    if(!verifyUpdate(change,updated))return pause('После заполнения поля изменились или открылась другая карточка. Проверьте результат вручную. Повторного нажатия не будет.')
    reset()
    render(updated)
    say(result.submitted?'Нажато «Сохранить». Значения на экране совпали. Подтверждение сервера проверьте в CRM.':
      'Поля перечитаны и совпадают с черновиком. Сохраните карточку в CRM.')
  }catch(e){pause('Не удалось подтвердить результат в той же карточке. '+e.message)}
  finally{busy=false}
}
setInterval(()=>check(),1100)
connect()
