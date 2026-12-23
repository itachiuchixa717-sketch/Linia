import {mkdirSync,existsSync,readFileSync,renameSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {randomUUID,randomBytes} from 'node:crypto'
import {phoneBridge} from './phone.mjs'
import {sendTicket} from './lab.mjs'

const env=process.env
function endpoint(value){
  if(!value)return
  try{
    const url=new URL(value)
    if(url.username||url.password||url.search||url.hash)return
    if(url.protocol==='https:'||url.protocol==='http:'&&['127.0.0.1','localhost'].includes(url.hostname))
      return url.href.replace(/\/+$/,'')
  }catch{}
}
const ari=endpoint(env.LINIA_ARI_URL)
const crm=endpoint(env.LINIA_CRM_URL)
const approved=[...new Set((env.LINIA_EXTENSIONS||'').split(',').map(s=>s.trim()).filter(x=>/^\d{2,6}$/.test(x)))]
const canDial=!!(ari&&env.LINIA_ARI_USER&&env.LINIA_ARI_PASSWORD&&approved.length)
const canWrite=!!(crm&&env.LINIA_CRM_TOKEN)
function auth(){
  return {Authorization:'Basic '+Buffer.from(env.LINIA_ARI_USER+':'+env.LINIA_ARI_PASSWORD).toString('base64')}
}
async function originate(number,uuid){
  const params=new URLSearchParams({endpoint:'PJSIP/'+number,context:'linia-out',extension:'s',priority:'1',timeout:'25'})
  const result=await fetch(ari+'/channels/'+uuid+'?'+params,{
    method:'POST',redirect:'error',headers:{...auth(),'Content-Type':'application/json'},
    body:JSON.stringify({variables:{LINIA_CALL_ID:uuid}}),signal:AbortSignal.timeout(7000)
  })
  if(!result.ok)throw Error('АТС не подтвердила набор')
}
function hangup(uuid){
  if(!uuid||!canDial)return
  fetch(ari+'/channels/'+uuid,{method:'DELETE',redirect:'error',headers:auth(),signal:AbortSignal.timeout(4000)}).catch(()=>{})
}
async function pushCRM(row){
  const {ticket,status,name,summary,seconds,extension,doNotCall}=row
  if(row.destination==='lab')return (await sendTicket({ticket,status,name,summary})).id
  if(!canWrite||row.destination!==crm)throw Error('Адрес изменён')
  const result=await fetch(crm+'/'+ticket,{
    method:'PUT',redirect:'error',signal:AbortSignal.timeout(8000),
    headers:{Authorization:'Bearer '+env.LINIA_CRM_TOKEN,'Content-Type':'application/json','Idempotency-Key':ticket},
    body:JSON.stringify({ticket,status,name,summary,seconds,extension,doNotCall:!!doNotCall})
  })
  if(!result.ok)throw Error('CRM')
  const data=await result.json()
  if(data.ticket!==ticket||!['number','string'].includes(typeof data.id)||!String(data.id).trim()||String(data.id).length>100)throw Error('Нет подтверждения')
  return String(data.id)
}
export function dispatcher({choose,port,bridge=phoneBridge({choose}),folder=join(env.LOCALAPPDATA||process.cwd(),'LiniaLab')}){
  const path=join(folder,'line-'+port+'.json')
  let data={jobs:[],blocked:[],results:[],notice:''},storageError=false
  let running=false,config,active,timer,attempt=0,syncing=false,ending=false
  function save(){
    try{
      mkdirSync(folder,{recursive:true})
      writeFileSync(path+'.new',JSON.stringify(data),{flush:true})
      renameSync(path+'.new',path)
      return true
    }catch{storageError=true;running=false;return false}
  }
  function closeDuty(reason){
    const d=data.duty
    if(!d||d.finished)return
    d.finished=true
    d.ended=Date.now()
    d.reason=reason
    delete d.retryAt
    data.jobs=data.jobs.filter(x=>x.state!=='waiting')
    data.notice=reason
    running=false
    config=null
    clearTimeout(timer)
  }
  try{
    if(existsSync(path)){
      const old=JSON.parse(readFileSync(path,'utf8'))
      if(!['jobs','blocked','results'].every(k=>Array.isArray(old[k])))throw Error()
      data=old
      let recovered=false
      for(const row of data.results)if(row.destination&&!row.delivered&&row.attempts!==3){
        row.attempts=3;recovered=true
      }
      for(const row of data.jobs)if(row.state==='active'){
        row.state='unknown';recovered=true
        data.notice='Во время звонка сервер был остановлен. Уточните итог в АТС. Повторного набора не будет.'
      }
      if(data.duty&&!data.duty.finished){
        closeDuty('Сервер перезапущен. Сверьте звонки с АТС и начните новую смену вручную.')
        recovered=true
      }
      if(recovered)save()
    }
  }catch{storageError=true}
  const queued=()=>data.jobs.filter(x=>x.state==='waiting')
  const onDuty=()=>data.duty&&data.duty.until>Date.now()&&!data.duty.finished
  const pending=()=>data.results.filter(x=>x.destination&&!x.delivered)
  async function deliver(){
    if(syncing||storageError)return
    syncing=true
    try{
      for(const row of pending()){
        for(;row.attempts<3&&!row.delivered;){
          row.attempts++
          if(!save())return
          try{row.delivered=await pushCRM(row)}
          catch{if(row.attempts<3)await new Promise(ok=>setTimeout(ok,row.attempts*2000))}
          if(!save())return
        }
      }
    }finally{syncing=false}
  }
  function report(){
    const phone=bridge.report()
    const {state}=phone
    return {...phone,active:running||phone.active||syncing,
      state:storageError?'Хранилище очереди недоступно. Запуск заблокирован.':
        phone.active?state:running?(data.duty?.retryAt?'Повторный запуск линии':'Подготовка следующего звонка'):syncing?'Сохранение в CRM':data.notice||state,
      line:{canDial,canWrite,duty:data.duty||null,lastDuty:data.lastDuty||null,approved:canDial?approved.filter(x=>!data.blocked.includes(x)):[],
        crmHost:canWrite?new URL(crm).host:'',blocked:data.blocked.length,waiting:queued().length,
        jobs:data.jobs,failures:pending().filter(x=>x.attempts>=3).length,
        results:[...data.results].sort((a,b)=>Number(!!a.destination&&!a.delivered)-Number(!!b.destination&&!b.delivered))
          .slice(0,20).map(({destination,...row})=>({...row,remote:!!destination&&destination!=='lab',awaiting:!!destination&&!row.delivered})),
        backlog:data.results.length,storageError,syncing,running:running||phone.active}}
  }
  function stop(){
    if(!running&&!active&&!bridge.report().active)return
    running=false;ending=true;clearTimeout(timer)
    hangup(active?.uuid)
    bridge.stop()
    if(!active){
      config=null
      if(data.duty)closeDuty('Смена остановлена вручную')
      else data.notice='Очередь остановлена'
    }
    if(!storageError)save()
  }
  function finish(job,call){
    if(job!==active)return
    active=null
    const missed=call.state==='Время ожидания истекло'
    const fault=!ending&&(!call.record&&!missed||call.fault)
    if(!call.connected&&job.uuid)hangup(job.uuid)
    job.state=ending||fault?'unknown':missed?'missed':'done'
    job.outcome=call.record?.status||call.state
    if(call.record||missed&&job.number){
      const record=call.record?{...call.record}:{ticket:'IT-'+randomBytes(4).toString('hex').toUpperCase(),at:Date.now(),turns:[],
        status:'Недозвон',summary:'Ответ по аудиоканалу не получен.',note:'AudioSocket',seconds:0}
      if(job.number){record.name='Внутренний '+job.number;record.extension=job.number}
      if(job.number&&(record.doNotCall||record.turns.some(t=>t.doNotCall))){
        record.doNotCall=true
        if(!data.blocked.includes(job.number))data.blocked.push(job.number)
      }
      if(record.status!=='Недозвон')record.destination=config.remote?crm:config.lab?'lab':null
      record.attempts=0
      data.results.push(record)
    }
    const duty=data.duty
    let delay=1800
    if(duty){
      if(call.record){
        duty.received++
        duty.seconds+=call.record.seconds||0
        duty.interruptions+=call.interruptions||0
        for(const turn of call.record.turns||[]){
          if(Number.isFinite(turn.pauseMs)&&turn.pauseMs>=0){
            duty.pauses++
            duty.recentPauses??=[]
            duty.recentPauses.push(Math.round(turn.pauseMs))
            if(duty.recentPauses.length>200)duty.recentPauses.shift()
            duty.pauseTotalMs+=turn.pauseMs
            duty.pauseMaxMs=Math.max(duty.pauseMaxMs,turn.pauseMs)
            if(turn.pauseMs<=1000)duty.pauseFast++
          }
          if(turn.user&&turn.uncertain)duty.uncertain++
          if(!Number.isFinite(turn.responseMs)||turn.responseMs<0)continue
          duty.replies++
          duty.totalMs+=turn.responseMs
          duty.maxMs=Math.max(duty.maxMs,turn.responseMs)
          if(turn.responseMs<=1000)duty.fast++
        }
        if(call.record.status==='Успех')duty.resolved++
        if(call.record.status==='В работе')duty.open++
      }
      if(call.recovered)duty.recoveries=(duty.recoveries||0)+1
      if(!ending&&fault){
        duty.faults++
        duty.incidents??=[]
        duty.incidents.push({at:Date.now(),state:String(call.state||'Ошибка линии').slice(0,130),connected:!!call.connected,turns:call.turns?.length||0})
        if(duty.incidents.length>10)duty.incidents.shift()
        duty.consecutive++
        delay=Math.min(30000,2000*2**duty.consecutive)
      }else duty.consecutive=0
      if(!call.record)data.jobs.pop()
      if(data.jobs.length>20)data.jobs=data.jobs.slice(-20)
      if(ending)closeDuty('Смена остановлена вручную')
      else if(!onDuty())closeDuty('Время смены истекло')
      else if(duty.consecutive>=3)closeDuty('Смена остановлена после трёх ошибок подряд. Проверьте АТС и озвучку.')
      else if(data.results.length>=200)closeDuty('Смена остановлена. Подтвердите сохранение результатов в журнале и CRM.')
      else{
        data.jobs.push({number:null,state:'waiting'})
        delay=Math.min(fault?delay:250,Math.max(0,duty.until-Date.now()))
        if(fault)duty.retryAt=Date.now()+delay
      }
    }
    running=!!(!ending&&(duty?!duty.finished:!fault&&!missed)&&queued().length&&data.results.length<200)
    if(!duty)data.notice=ending?'Остановлено вручную':fault||missed?call.state+' · очередь приостановлена':
      queued().length?'Очередь приостановлена':'Очередь завершена'
    if(!save())return
    void deliver()
    if(running)timer=setTimeout(()=>void step(),delay)
    else config=null
  }
  async function step(){
    if(!running||active)return
    if(data.duty&&!onDuty()){
      closeDuty('Время смены истекло');save();return
    }
    if(data.duty)delete data.duty.retryAt
    const job=queued()[0]
    if(!job||job.number&&(!approved.includes(job.number)||data.blocked.includes(job.number))){
      running=false;data.notice='Требуется пересмотр очереди';return
    }
    active=job;job.state='active'
    if(job.number)job.uuid=randomUUID()
    if(!save()){active=null;config=null;return}
    const serial=++attempt
    try{
      await bridge.start({...config,until:data.duty?.until,outgoing:job.uuid,onEnd:call=>finish(job,call)})
      if(active!==job||serial!==attempt||!running)return
      if(job.number)await originate(job.number,job.uuid)
    }catch{
      if(active!==job)return
      bridge.stop()
      if(active===job)finish(job,{state:'Не удалось запустить линию'})
      if(!data.duty)data.notice='Ошибка запуска или набора. Проверьте АТС. Набор не повторяется.'
    }
  }
  async function request(args){
    const {op}=args
    if(op==='stop'){stop();return report()}
    if(op==='status')return report()
    if(storageError)throw Error('Хранилище недоступно')
    if(op==='ack'){
      const ids=new Set(args.tickets)
      const keep=x=>!ids.has(x.ticket)||x.destination&&!x.delivered
      if(data.results.some(x=>!keep(x))){
        data.results=data.results.filter(keep);save()
      }
      return report()
    }
    if(op==='retry'){
      if(!syncing){for(const x of pending())x.attempts=0;void deliver()}
      return report()
    }
    if(running||bridge.report().active||active)throw Error('Линия уже занята')
    if(op==='test'){
      data.notice=''
      if(args.reference!=null&&(typeof args.reference!=='string'||!args.reference||!args.previewId))throw Error('Нет образца')
      void bridge.start({test:true,readyAudio:args.readyAudio,prepareDemo:args.prepareDemo===true,previewId:args.previewId,reference:args.reference,speed:args.speed,prosody:args.prosody,denoise:args.denoise,focus:args.focus===true,fast:args.fast===true})
        .catch(()=>{data.notice='Не удалось запустить проверку'})
      return report()
    }
    if(!['start','batch','resume','duty'].includes(op)||data.results.length>=200)throw Error('Невозможно начать очередь')
    const {book,light,strong,limit,mask,clips,semantic,remote,lab,pace,neural,speed}=args
    if(remote&&(!canWrite||lab))throw Error('CRM недоступна')
    if(op==='resume'){
      if(data.duty||!queued().length||queued().map(j=>j.number).join(',')!==args.expected)throw Error('Очередь изменилась')
    }else{
      if(queued().length&&!args.replaceQueue)throw Error('Остались задания')
      const numbers=op==='batch'?args.numbers:[null]
      if(!Array.isArray(numbers)||numbers.length<1||numbers.length>30)throw Error('Размер очереди')
      if(numbers.some(x=>x!==null)&&(!canDial||numbers.some(x=>!approved.includes(x)||data.blocked.includes(x))||
        new Set(numbers).size!==numbers.length))throw Error('Недоступный номер')
      if(op==='duty'&&(![1,4,8,10,12].includes(args.hours)||args.numbers!=null))throw Error('Проверьте параметры смены')
      if(data.duty?.finished)data.lastDuty=data.duty
      const since=Date.now()
      data.duty=op==='duty'?{since,until:since+args.hours*3600000,received:0,
        resolved:0,open:0,seconds:0,faults:0,consecutive:0,finished:false,
        replies:0,fast:0,totalMs:0,maxMs:0,interruptions:0,
        pauses:0,pauseTotalMs:0,pauseMaxMs:0,pauseFast:0,uncertain:0}:null
      data.jobs=numbers.map(number=>({number,state:'waiting'}))
    }
    config={book,light,strong,limit,mask,clips,semantic,remote,lab,pace,neural,speed,readyAudio:args.readyAudio,shiftAudio:op==='duty'||args.reference?new Map():null,reference:args.reference,prosody:args.prosody,denoise:args.denoise,focus:args.focus===true,fast:args.fast===true}
    ending=false;running=true;data.notice=''
    void step()
    return report()
  }
  return {report,request,stop,takeDemo:key=>bridge.takeDemo(key),clearDemo:()=>bridge.clearDemo()}
}
