// Actual installed Windows CPU-only model; run manually on the lab computer.
// No microphone, CRM, external provider or real customer information.
import {createAutoLoanLocalFallback} from '../autoloan-local-fallback.mjs'
const runtime=createAutoLoanLocalFallback()
try{
 const started=performance.now(),ready=await runtime.enable()
 console.log(JSON.stringify({ready,prepareMs:Math.round(performance.now()-started)}))
 if(!ready){process.exitCode=2}else{
  for(const text of ['С кем имею честь беседовать?','Есть желание присмотреть себе транспорт','Помогите подобрать подходящую модель','Пока ориентируюсь по бюджету','Приветствую, слышите меня?']){
   const start=performance.now(),selection=await runtime.resolve({text,recognitionCertain:true,fastResult:null})
   console.log(JSON.stringify({text,intent:selection?.intent||null,ms:Math.round(performance.now()-start)}))
  }
 }
}finally{runtime.disable()}
