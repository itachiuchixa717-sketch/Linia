import {readFile,mkdir,writeFile,access} from 'node:fs/promises'
import {resolve,join} from 'node:path'
import {phoneBridge} from '../phone.mjs'
import {createCaseTrace} from './case-audio-trace.mjs'
import {narrate,closeNarrators} from '../narrate.mjs'

const options=new Map()
for(let i=2;i<process.argv.length;i+=2){
  if(!['--cases','--out','--planner','--id','--timeout','--fast','--voice','--extra','--caller','--model-timeout'].includes(process.argv[i])||
      i+1===process.argv.length||options.has(process.argv[i]))throw Error('Проверьте параметры учебного запуска')
  options.set(process.argv[i],process.argv[i+1])
}
const source=options.get('--cases'), destination=options.get('--out'), local=process.env.LOCALAPPDATA
const mode=options.get('--planner')??'baseline', voice=options.get('--voice')??'windows'
const caller=options.get('--caller')??'windows'
const timeout=Number(options.get('--timeout')??70000), fast=options.get('--fast')??'false'
const modelTimeout=Number(options.get('--model-timeout')??2500)
if(!source||!destination||!local||process.env.LINIA_CASE_ISOLATED!=='1'||
   !['baseline','structured','model'].includes(mode)||!['windows'].includes(voice)||!['windows','piper'].includes(caller)||!['false','true'].includes(fast)||
   !Number.isInteger(timeout)||timeout<1000||timeout>85000||
   !Number.isInteger(modelTimeout)||modelTimeout<100||modelTimeout>8000||
   ['LINIA_ARI_URL','LINIA_ARI_USER','LINIA_ARI_PASSWORD','LINIA_CRM_URL','LINIA_CRM_TOKEN','LINIA_CHAT_URL']
      .some(key=>process.env[key]))throw Error('Нужны --cases, --out и изолированное окружение без телефонии/CRM/облака')
await access(new URL('../Speak.exe',import.meta.url))
await access(join(local,'LiniaLab','env','Scripts','python.exe'))
const cases=String(await readFile(source,'utf8')).replace(/^\uFEFF/,'').split(/\r?\n/)
  .filter(line=>line.trim()).map(line=>JSON.parse(line))
const id=options.get('--id')??'net-01', choices=cases.filter(c=>c.id===id)
if(choices.length!==1||!choices[0].steps?.every(s=>typeof s==='string'))throw Error('Ожидался один сценарий с шагами')
const steps=choices[0].steps.slice()
if(options.get('--extra'))steps.push(options.get('--extra'))
const trace=createCaseTrace(steps.length)
let clientAudio
if(caller==='piper'){
  clientAudio=[]
  try{
    for(const text of steps)clientAudio.push(await narrate(text,.96,true))
  }finally{closeNarrators()}
}
const p=mode==='baseline'?null:await import('../network-dialogue.mjs')
const g=mode==='model'?await import('../network-generation.mjs'):null
let modelWarm=false
let stopModel=()=>{}
if(g){
  ;({stopQwen:stopModel}=await import('../qwen.mjs'))
  let warmGuard
  try{
    modelWarm=await Promise.race([
      g.prepareNetworkGenerator({useInstalledModel:true}).then(Boolean).catch(()=>false),
      new Promise(resolve=>{warmGuard=setTimeout(()=>resolve(false),13000)})
    ])
  }finally{clearTimeout(warmGuard);if(!modelWarm)stopModel()}
}
const planResults=[]
const bridge=phoneBridge({planTurn:p?(async(text,turns,{signal})=>{
  const base=p.planNetworkTurn(text,turns)
  if(!base)return null
  if(!g||!modelWarm){
    planResults.push({source:'structured',reason:g?'warm-unavailable':undefined})
    return base
  }
  const generated=await g.generateNetworkTurn(base,{signal,timeoutMs:modelTimeout,useInstalledModel:true})
  if(signal.aborted)return null
  const source=generated?.network?.generation??(generated?.answer&&generated.answer!==base.answer?'generated':'structured-fallback')
  planResults.push({source,reason:generated?.network?.reason})
  return generated?.answer?generated:base
}):undefined})
const absolute=resolve(destination)
await mkdir(absolute,{recursive:false})
let expired=false, timer, startFailed=false
const ended=new Promise(resolve=>{
  timer=setTimeout(()=>{expired=true;bridge.stop();resolve(bridge.report())},timeout)
  bridge.start({test:true,fast:fast==='true',denoise:false,focus:false,
    testCase:{steps,clientAudio,onFrame:frame=>trace.add(frame)},onEnd:()=>resolve(bridge.report())})
    .catch(error=>{startFailed=true;resolve({state:error.message,turns:[]})})
})
const result=await ended
clearTimeout(timer)
stopModel()
const captured=trace.finish()
for(const [kind,bytes] of Object.entries(captured.audio)){
  if(captured.summary.capturedFrames)await writeFile(join(absolute,kind+'.wav'),bytes,{flag:'wx'})
}
const turns=(result.turns??[]).map(t=>({
  role:t.user?'client':'operator',text:t.text,route:t.route,uncertain:t.uncertain,
  recognitionMs:t.recognitionMs,decisionMs:t.decisionMs,voiceMs:t.voiceMs,
  pauseMs:t.pauseMs,interrupted:t.interrupted,plannerIntent:t.network?.intent,
  generation:t.network?.generation,generationReason:t.network?.reason
}))
const evidence={caseId:id, mode,voice,caller,attemptedSteps:steps.length,extraCondition:steps.length>choices[0].steps.length,
  label:'Синтетическая петля AudioSocket, PCM на стороне тестового клиента, не реальная АТС и не динамик',
  requestedFast:fast==='true',actualFast:result.filters?.fast??null,
  completed:!expired&&!startFailed&&result.state==='Разговор завершён',
  state:result.state??null,interruptionCount:result.interruptions??0,
  modelWarm:mode==='model'?modelWarm:null,sources:planResults, metrics:captured.metrics,summary:captured.summary,turns}
await writeFile(join(absolute,'report.json'),JSON.stringify(evidence,null,2)+'\n',{flag:'wx'})
console.log(JSON.stringify({caseId:id,mode,voice,caller,completed:evidence.completed,state:evidence.state,summary:evidence.summary},null,2))
if(!evidence.completed||captured.summary.usableTimings!==steps.length)process.exitCode=2
