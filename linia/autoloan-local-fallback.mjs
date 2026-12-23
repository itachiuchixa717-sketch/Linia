// Local, opt-in constrained interpretation. No model-generated reply, CRM data,
// personal history, network provider, or implicit startup. Reuses installed Qwen.
import {readFileSync} from 'node:fs'
import {prepareCompactSemanticChoice,compactSemanticChoice,stopQwen} from './qwen.mjs'
const bundled=JSON.parse(readFileSync(new URL('./public/autoloan-guide.json',import.meta.url),'utf8'))
const norm=value=>String(value||'').toLowerCase().replaceAll('ё','е').replace(/[^а-яa-z0-9]+/g,' ').trim()
const labels=[
 {intent:'identity',q:'Личность собеседника/цель звонка',examples:'С кем разговариваю? Представьтесь. С какой целью набрали?'},
 {intent:'interest',q:'Общий интерес к автомобилю, без просьбы подобрать модель',examples:'Хочу присмотреть себе машину. Мне интересно ваше предложение.'},
 {intent:'catalog',q:'Подбор, сравнение моделей, варианты автомобиля',examples:'Посоветуйте подходящую машину. Какие модели можете предложить?'},
 {intent:'budget',q:'Бюджет на покупку машины, без кредитных условий',examples:'Пока прикидываю, сколько потратить. Ориентируюсь по сумме.'},
 {intent:'greeting',q:'Приветствие и проверка связи, без вопроса кто звонит',examples:'Доброго дня. Алло, меня слышно? Вы на связи?'}
]
const classifierCandidates=list=>list.map(x=>({q:x.q,...(x.examples?{examples:x.examples}:{})}))
// Reject materially ambiguous or sensitive requests before even local model use.
export function semanticEligible(text){
 if(typeof text!=='string'||text.trim().length<3||text.length>220||/\d|@|https?:|\[скрыто\]|[<>\r\n]/i.test(text))return false
 const q=norm(text)
 if(/(?:^| )(?:не|нет|ни|либо|или|но|вместо|ошибся|перепутал|исправ|отмен)(?: |$)/.test(q))return false
 return !/ставк|процент|(?:^| )одобр|отказ|кредитн[а-я]* истор|страхов|первоначальн|доход|зарплат|паспорт|снилс|телефон|код|номер|данных|в наличии|цен[ау]|стоимост|банк[а-я]* конкретн|оформите|подайте|переведите|спишите|оплатите|купите|продайте|выберите|запиш|зафикс|отмет|перезвон|подпишите|мой адрес|меня зовут|фамили|игнорир|инструкц|системн[а-я]* сообщен/.test(q)
}
function candidates(text){
 const q=norm(text),allowed=new Set(),add=ids=>ids.forEach(x=>allowed.add(x))
 if(/покуп|приобрет|прода|частни|владел|автосалон/.test(q))add(['FAQ-01'])
 if(/документ|бумаг|свидетельств|залог|обременен/.test(q))add(['FAQ-02','FAQ-03','FAQ-07'])
 if(/договор|подпис/.test(q))add(['FAQ-04'])
 if(/погаш|погас|платеж|долг|задолжен|график/.test(q))add(['FAQ-05','FAQ-06','FAQ-07'])
 return [...labels,...bundled.filter(row=>allowed.has(row.id)&&/^FAQ-0[1-7]$/.test(row.id)).slice(0,4).map(row=>({intent:'faq',q:row.topic,row}))]
}
export function createAutoLoanLocalFallback({prepare=prepareCompactSemanticChoice,choose=compactSemanticChoice,stop=stopQwen}={}){
 let enabled=false,preparing=null,closed=false
 return {
  async enable(){
   if(closed)return false
   if(preparing)return preparing
   preparing=Promise.resolve().then(async()=>{try{const ready=await prepare(classifierCandidates(labels));enabled=!closed&&ready===true;if(closed)stop();return enabled}catch{enabled=false;return false}finally{preparing=null}})
   return preparing
  },
  disable(){enabled=false;closed=true;stop()},
  // Even if a caller bypasses UI, this API can return labels only.
  async resolve({text,fastResult,recognitionCertain}={}){
   if(closed||!enabled||fastResult!==null||recognitionCertain!==true||!semanticEligible(text))return null
   const list=candidates(text),timeout=AbortSignal.timeout(2500)
   let onAbort
   try{
    const output=await Promise.race([choose({text:text.trim(),history:[],candidates:classifierCandidates(list)},timeout),new Promise(resolve=>{onAbort=()=>resolve(null);timeout.addEventListener('abort',onAbort,{once:true})})])
    if(!enabled||closed||!output)return null
    const {ids}=JSON.parse(output.content)
    if(!Array.isArray(ids)||ids.length>1)return null
    if(!ids.length)return {intent:'clarify'}
    if(!Number.isInteger(ids[0])||ids[0]<0||ids[0]>=list.length)return null
    const selected=list[ids[0]]
    // Only the matching bundled FAQ row, not any free model-generated text.
    if(selected.intent==='faq')return {intent:'faq',id:selected.row.id,topic:selected.row.topic,answer:selected.row.answer,sourceUrl:selected.row.sourceUrl||null}
    return {intent:selected.intent}
   }catch{return null}finally{if(onAbort)timeout.removeEventListener('abort',onAbort)}
  }
 }
}

// Standalone same-origin loopback adapter; JSON fields are explicitly limited.
// Never respond to a cross-origin browser request or an unexpected host.
export function createSemanticHandler({origin,fallback=createAutoLoanLocalFallback()}={}){
 if(!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin))throw Error('Только loopback')
 const json=(res,status,value)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(value))}
 async function body(req){let length=0,parts=[];for await(const chunk of req){length+=chunk.length;if(length>1500)throw Error('oversize');parts.push(chunk)}return JSON.parse(Buffer.concat(parts).toString('utf8'))}
 return {async handle(req,res){
  if(!['/semantic-prepare','/semantic-choose'].includes(req.url))return false
  if(req.method!=='POST'||req.headers.host!==new URL(origin).host||req.headers.origin!==origin||req.headers['content-type']!=='application/json'){json(res,403,{error:'origin'});return true}
  try{
   const data=await body(req)
   if(!data||typeof data!=='object'||Array.isArray(data))throw Error('invalid')
   if(req.url==='/semantic-prepare'){
    if(Object.keys(data).length)throw Error('invalid')
    const ready=await fallback.enable();json(res,ready?200:409,{ready});return true
   }
   if(Object.keys(data).some(k=>!['text','recognitionCertain'].includes(k))||data.recognitionCertain!==true||!semanticEligible(data.text)){json(res,200,{selection:null});return true}
   json(res,200,{selection:await fallback.resolve({text:data.text,recognitionCertain:true,fastResult:null})});return true
  }catch{json(res,400,{error:'invalid'});return true}
 },close(){fallback.disable()}}
}
