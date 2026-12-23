// Optional local server-side classifier for the bundled fictional training FAQ.
// Never generates text, operates on a CRM, starts a call, or sends a request off-host.
import {readFileSync} from 'node:fs'
import {prepareCompactFaqChoice,compactFaqChoice,stopQwen} from './qwen.mjs'
const bundled=JSON.parse(readFileSync(new URL('./public/autoloan-guide.json',import.meta.url),'utf8'))
const norm=value=>String(value||'').toLowerCase().replaceAll('ё','е').replace(/[^а-яa-z0-9]+/g,' ').trim()
// Refuse sensitive identifiers, specific terms, unsupported financial requests,
// vehicle assignments and negations. Better decline than choose a materially
// wrong policy or infer an unconfirmed fact.
function eligible(text) {
  if(typeof text!=='string'||text.length<6||text.length>220||/\d|@|https?:|\[скрыто\]|[<>]/i.test(text))return false
  const q=norm(text)
  if(/(?:^| )(?:не|нет|ни|либо|или|но|вместо|ошибся|перепутал|исправ|отмен)(?: |$)/.test(q))return false
  if(/ставк|процент|одобр|отказ|кредитн[а-я]* истор|страхов|первоначальн|доход|зарплат|паспорт|снилс|телефон|код|номер|данных|в наличии|цен[ау]|стоимост|банк[а-я]* конкретн|оформите|подайте|переведите|спишите|оплатите|купите|продайте|выберите|киа|тойот|хендай|лада|солярис|веста|королла|kia|toyota|hyundai|lada|игнорир|инструкц|системн[а-я]* сообщен/.test(q))return false
  return /покуп|приобрет|прода|частни|владел|автосалон|документ|бумаг|свидетельств|залог|обременен|договор|подпис|погаш|погас|платеж|долг|задолжен|график/.test(q)
}
function candidates(text,priorId) {
  const q=norm(text), allowed=new Set()
  const add=ids=>ids.forEach(x=>allowed.add(x))
  if(/покуп|приобрет|прода|частни|владел|автосалон/.test(q))add(['FAQ-01','FAQ-02'])
  if(/документ|бумаг|свидетельств|залог|обременен/.test(q))add(['FAQ-02','FAQ-03','FAQ-07'])
  if(/договор|подпис/.test(q))add(['FAQ-04'])
  if(/погаш|погас|платеж|долг|задолжен|график/.test(q))add(['FAQ-05','FAQ-06','FAQ-07'])
  if(allowed.has('FAQ-02')&&priorId==='FAQ-02')add(['FAQ-03'])
  return bundled.filter(row=>allowed.has(row.id)&&/^FAQ-0[1-7]$/.test(row.id)).slice(0,5)
}
export function createAutoLoanLocalFallback({prepare=prepareCompactFaqChoice,choose=compactFaqChoice,stop=stopQwen}={}){
 let enabled=false,preparing=false,closed=false
 return {
  // Call ONLY from explicit UI opt-in to a slower optional CPU mode.
  async enable(){
    if(closed||preparing)return false
    preparing=true
    try{const ready=await prepare();enabled=!closed&&ready===true;if(closed)stop();return enabled}catch{return false}finally{preparing=false}
  },
  disable(){enabled=false;closed=true;stop()},
  /**
   * Only call after ordinary retrieval and independent safety checks.
   * fastResult must be null (no reliable or ambiguous rule match).
   * recognitionCertain must be explicitly true, not an ASR disagreement.
   * Return only a bundled guide ID; caller must resolve it to visible guidance.
   * NEVER commit facts, loan applications or CRM actions based on this index.
   */
  async resolve({text,fastResult,recognitionCertain,priorId}={}){
    if(closed||!enabled||fastResult!==null||recognitionCertain!==true||!eligible(text))return null
    const list=candidates(text,priorId)
    if(list.length<1)return null
    try{
      const data={text:text.trim(),history:[],candidates:list.map(row=>({q:row.topic}))}
      const output=await choose(data,AbortSignal.timeout(2500))
      if(!enabled||closed||!output)return null
      const {ids}=JSON.parse(output.content)
      if(!Array.isArray(ids)||ids.length!==1||!Number.isInteger(ids[0])||ids[0]<0||ids[0]>=list.length)return null
      return list[ids[0]].id
    }catch{return null}
  }
 }
}
