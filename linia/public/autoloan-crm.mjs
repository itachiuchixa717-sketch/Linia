import {startCall,handleTurn,cardFor,redactDemo} from './autoloan.mjs'
const norm=s=>String(s||'').toLowerCase().replaceAll('ё','е').replace(/[^а-яa-z0-9]+/g,' ').trim()
const allowedModels=new Set(['Toyota Corolla','Kia K5','Lada Vesta','Hyundai Solaris'])
const validText=(v,n=100)=>typeof v==='string'&&v.trim()&&v.length<=n&&redactDemo(v)===v
export function parseDemoDb(text){
 if(typeof text!=='string'||text.length>100000)throw Error('Максимальный размер учебной базы — 100 КБ.')
 const d=JSON.parse(text)
 if(!Array.isArray(d.clients)||!Array.isArray(d.vehicles)||!d.clients.length||d.clients.length>30||!d.vehicles.length||d.vehicles.length>30)throw Error('Нужны массивы clients и vehicles.')
 const ids=new Set(),models=new Set()
 const clients=d.clients.map(c=>{
  if(!/^DEMO-CRM-[0-9]{3}$/.test(c.id)||ids.has(c.id)||!validText(c.name)||!allowedModels.has(c.viewedModel)||!allowedModels.has(c.currentModel)||!Array.isArray(c.history)||c.history.length>30||!c.history.every(x=>validText(x,180))||!Array.isArray(c.preferences)||c.preferences.length>8||!c.preferences.every(x=>validText(x,80)))throw Error('Некорректная вымышленная запись клиента.')
  ids.add(c.id);return {id:c.id,name:c.name,viewedModel:c.viewedModel,currentModel:c.currentModel,history:[...c.history],preferences:[...c.preferences]}
 })
 const vehicles=d.vehicles.map(v=>{
  if(!allowedModels.has(v.model)||models.has(v.model)||!validText(v.kind)||!validText(v.gear)||!validText(v.equipment,180))throw Error('Некорректная строка учебного каталога.')
  models.add(v.model);return {model:v.model,kind:v.kind,gear:v.gear,equipment:v.equipment,availability:'Учебный пример, фактическое наличие неизвестно'}
 })
 return {clients,vehicles,classification:'Учебная база, не реальные клиенты и не ассортимент.'}
}
const append=(call,action,detail)=>call.actionLog.push({order:call.actionLog.length+1,action,detail})
export function startCrmCall(id,db,journal=[]){
 const seed=db.clients.find(c=>c.id===id)
 if(!seed)throw Error('В учебной базе нет такого ID.')
 const saved=journal.find(x=>x.id===id&&x.currentCard)
 const prior=saved?.currentCard||seed
 const call=startCall(seed.id,seed.name,prior)
 call.catalog=structuredClone(db.vehicles);call.actionLog=[]
 append(call,'CRM_LOOKUP','Найдена учебная карточка '+id)
 append(call,'CRM_READ','Просмотрено '+prior.viewedModel+'; текущий интерес '+prior.currentModel)
 return call
}
export function handleCrmTurn(call,text,guide){
 if(!call.actionLog)return handleTurn(call,text,guide)
 if(call.ended)throw Error('Разговор завершён.')
 const input=redactDemo(String(text).trim()),q=norm(input)
 if(!input||input.length>1000)throw Error('Введите реплику до 1000 символов.')
 const before=JSON.stringify(call.interest),beforeContact=call.contactPreference?.preference
 // Address vehicle info requests only from the loaded catalog, not real dealership stock.
 if(/(?:расскажите|какая коробка|какое оснащение|какая комплектация|какого типа|что есть|в наличии|есть ли|проверить наличие)/.test(q)&&!/(?:оформите|оплатите|скрыто|досрочн|залог|частного продавца|не звоните|перестаньте звонить|неудобно|поздно.*звон|мне неинтересно|я занят|перезвоните)/.test(q)){
  const model=call.catalog.find(v=>q.includes(norm(v.model)))||(!/(?:kia|toyota|hyundai|lada|киа|тойота|хендай|лада)/.test(q)?call.catalog.find(v=>v.model===call.interest.currentModel):null)
  call.turns.push({speaker:'client',text:input})
  let reply
  if(model){
   append(call,'CATALOG_LOOKUP',model.model)
   reply='В учебном каталоге '+model.model+' — '+model.kind.toLowerCase()+', коробка передач '+model.gear.toLowerCase()+', оснащение: '+model.equipment.toLowerCase()+'. Фактическое наличие нужно проверить у продавца.'
  }else{
   append(call,'CATALOG_MISS','Совпадение по модели не найдено')
   reply='В загруженной учебной базе этой модели нет. Уточните модель или выберите другую.'
  }
  const r={speaker:'operator',text:reply,source:null,action:'Проверить фактические данные у продавца.',escalated:false};call.turns.push(r);return r
 }
 // Next action is a local CRM note, never a real booking or financial operation.
 if(/(?:зафиксируйте|отметьте|запишите) (?:что|просьбу)? ?(?:хочу|нужно|планирую|желаю) (?:посмотреть|уточнить наличие|обсудить)/.test(q)&&!q.includes('скрыто')){
  call.turns.push({speaker:'client',text:input});call.localNext='Уточнить у продавца интерес клиента к '+call.interest.currentModel+'; реальная запись не назначена.'
  append(call,'CRM_NEXT_ACTION',call.localNext)
  const r={speaker:'operator',text:'Отметил ваш интерес к '+call.interest.currentModel+' и запрос на уточнение у продавца.',source:null,action:call.localNext,escalated:false};call.turns.push(r);return r
 }
 const result=handleTurn(call,text,guide)
 if(JSON.stringify(call.interest)!==before&&call.contactPreference?.preference===beforeContact)append(call,'CRM_UPDATE','Текущий интерес: '+call.interest.currentModel+'; сохранена история предыдущего просмотра.')
 if(call.contactPreference?.preference&&call.contactPreference.preference!==beforeContact)append(call,'CRM_CONTACT_PREFERENCE',call.contactPreference.preference)
 if(result.source)append(call,'FAQ_LOOKUP',result.source)
 return result
}
export function crmCardFor(call,options={}){
 const card=cardFor(call,options)
 if(call.actionLog){card.actionLog=structuredClone(call.actionLog);if(call.localNext)card.nextAction=call.localNext+' '+card.nextAction}
 return card
}
export function recordSave(call){
 if(call.actionLog&&!call.actionLog.some(x=>x.action==='CRM_SAVE'))append(call,'CRM_SAVE','Карточка подготовлена к сохранению в локальный журнал.')
}

// Resolve disagreement by testing both interpretations on isolated copies.
// Only equivalent, non-escalated, read-only answers qualify. No real turn is
// applied while checking; material edits, cancellations and dates stay guarded.
export function readOnlyConsensus(call,a,b,guide){
 if(!call||call.ended||!a||!b)return false
 try{
   const safePattern=/(?:\b[0-9]+\b|не |нет |отмен|закры|перезвон|позвон|запиш|запис|отмет|измен|выбрал|поменял|теперь|подпис|оплат|платеж|платёж|сумм|ставк|адрес|номер|паспорт|завтра|сегодня)/iu
   if(safePattern.test(a)||safePattern.test(b))return false
   const x=structuredClone(call),y=structuredClone(call)
   const before=JSON.stringify({...call,turns:[],actionLog:[]})
   const r1=handleCrmTurn(x,a,guide),r2=handleCrmTurn(y,b,guide)
   const clean=z=>JSON.stringify({...z,turns:[],actionLog:[]})
   return !!r1.text&&!r1.escalated&&!r2.escalated&&!r1.action&&!r2.action&&r1.text===r2.text&&r1.source===r2.source&&clean(x)===before&&clean(y)===before
 }catch{return false}
}
