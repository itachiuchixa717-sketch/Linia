// Apply only a bounded intent returned by the local classifier. Never insert
// model-produced free text, infer a client fact or perform a CRM action.
import {handleCrmTurn} from './autoloan-crm.mjs'
import {redactDemo} from './autoloan.mjs'
const knownModels=new Set(['Toyota Corolla','Kia K5','Lada Vesta','Hyundai Solaris'])
function groundedReply(call,selection,guide){
 if(!selection||typeof selection!=='object')return null
 switch(selection.intent){
  case 'greeting':return {text:'Здравствуйте! Я вас слышу. Чем могу помочь?'}
  case 'identity':return {text:'Я виртуальный консультант компании «АвтоЛиния». Помогаю подобрать автомобиль и отвечаю на учебные вопросы по покупке. Чем могу помочь?'}
  case 'interest':return {text:'Понял, вас интересует автомобиль. Уже определились с маркой или стоит подобрать варианты вместе?'}
  case 'catalog':{
   const names=[...new Set((call.catalog||[]).map(x=>x.model).filter(x=>knownModels.has(x)))].slice(0,4)
   return {text:names.length?'В учебном каталоге есть примеры: '+names.join(', ')+'. Фактическое наличие неизвестно. Что для вас важнее при выборе?':'Помогу с подбором. Какой тип автомобиля вы рассматриваете и какие характеристики важны?'}
  }
  case 'budget':return {text:'Давайте уточним ориентир по бюджету для подбора. Какой диапазон вам комфортен? Точные цены и условия кредита нужно проверить у продавца и банка.'}
  case 'clarify':return {text:'Уточните, пожалуйста, что вас интересует: подбор автомобиля, покупка или учебная информация о документах?'}
  case 'faq':{
   const item=guide.find(row=>row.id===selection.id&&row.topic===selection.topic&&row.answer===selection.answer&&(row.sourceUrl||null)===(selection.sourceUrl||null))
   return item?{text:item.answer,source:item.id}:null
  }
  default:return null
 }
}
// All deterministic decisions, including ambiguity, rejection and material
// updates, remain synchronous and authoritative. Model is called ONLY if the
// existing decision would append a generic unresolved question.
export function planSemanticTurn(call,text,guide){
 const planned=structuredClone(call),before=JSON.stringify(call)
 const answer=handleCrmTurn(planned,text,guide)
 const miss=answer.escalated===true&&answer.source===null&&planned.unresolved.length===call.unresolved.length+1&&JSON.stringify(planned.interest)===JSON.stringify(call.interest)&&JSON.stringify(planned.contactPreference)===JSON.stringify(call.contactPreference)&&planned.ended===call.ended
 return {planned,before,answer,miss}
}
export async function handleSemanticTurn(call,text,guide,{choose,recognitionCertain=false,isCurrent=()=>true}={}){
 const plan=planSemanticTurn(call,text,guide)
 if(!plan.miss||!choose||!recognitionCertain){Object.assign(call,plan.planned);return plan.answer}
 let selection=null
 try{selection=await choose(text)}catch{}
 if(!isCurrent()||JSON.stringify(call)!==plan.before)return null
 const r=groundedReply(call,selection,guide)
 if(!r){Object.assign(call,plan.planned);return plan.answer}
 // Read-only clarification and answer. No update, next-action, CRM fact or
 // automatic contact even if the classifier made a wrong prediction.
 call.turns.push({speaker:'client',text:redactDemo(text.trim()),smallTalk:true})
 const answer={speaker:'operator',text:r.text,source:r.source||null,action:'',escalated:false}
 call.turns.push(answer);return answer
}
