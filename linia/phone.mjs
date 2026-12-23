import {createServer,createConnection} from 'node:net'
import {randomBytes} from 'node:crypto'
import {execFile} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {recognizer} from './voice.mjs'
import {narrate} from './narrate.mjs'
import {planNetworkTurn,clarifyUncertainNetwork} from './network-dialogue.mjs'
import {turnListener,dialogueParts} from './public/engine.mjs'
import {plan,reserve,parseBook,supportExamples,supportFeedback,classifyTicket,resolveDiagnosis,refineReply,hearingCheck,speechParts,speechQueue} from './public/engine.mjs'

const host='127.0.0.1'
const welcome='Здравствуйте! Я виртуальный оператор первой линии. Это тестовый звонок. Чем помочь?'
const quiet=Buffer.alloc(320)
// At most one local synthesis in flight per utterance. This has no access to
// the socket or CRM. Only the final decision is allowed to consume the result.
export function earlySpeech(render){
  let draft,previous=''
  return {
    observe(text,pick){
      if(draft||!text||text.length>220||text.length<5){previous='';return}
      if(previous!==text){previous=text;return}
      const line=pick(text)
      if(!line)return
      draft={text,line,audio:render(line).catch(()=>null)}
    },
    finish(result){
      const candidate=draft
      draft=null;previous=''
      return result.final&&!result.uncertain&&candidate?.text===result.text?candidate:null
    }
  }
}
// Measure until the first non-silent packet, including the recognition delay.
// The PBX/network and the caller's playback device are outside this clock.
export function machineGreeting(text,recognition={},outgoing=false,turns=[]){
  if(!outgoing||recognition.uncertain||turns.some(t=>t.user&&!t.uncertain))return false
  const phrase=text.toLowerCase().replaceAll('ё','е').replace(/[^а-я0-9 ]/g,' ').replace(/\s+/g,' ').trim()
  if(!phrase||/не звон|не перезвон|уберите мой номер|не надо звон/.test(phrase))return false
  return /^(?:(?:здравствуйте|к сожалению|вы позвонили|внимание|в данный момент) )?(?:(?:набранный вами |вызываемый |данный )?абонент (?:временно |сейчас )?(?:недоступен|не доступен|не отвечает|находится вне зоны)|(?:вас приветствует |это |вы позвонили на )?(?:голосовая почта|голосовую почту|автоответчик)(?: абонента| оставьте|$)|(?:пожалуйста )?оставьте (?:ваше |свое |голосовое )?сообщение после (?:звукового )?сигнала|после (?:звукового )?сигнала (?:вы можете |пожалуйста )?остав(?:ьте|ить) (?:свое |голосовое )?сообщение)(?: |$)/.test(phrase)
}
// Incoming AudioSocket PCM is 8 kHz mono. A sustained rise may freeze
// playback briefly, but only the recognizer may cancel a reply or change state.
export function speechHold(){
  let total=0,power=0,loud=0,quiet=0,armed=true,until=0,floor=100
  return {
    feed(pcm,now,playing){
      for(let i=0;i<pcm.length;i+=2){
        power+=pcm.readInt16LE(i)**2
        if(++total<160)continue
        const level=Math.sqrt(power/total)
        total=power=0
        if(level>Math.max(520,floor*3)){
          loud++;quiet=0
          if(loud===3&&armed){
            armed=false
            if(playing)until=now+160
          }
        }else{
          loud=0
          floor=.94*floor+.06*level
          if(++quiet>=10)armed=true
        }
      }
    },
    held(now){return now<until},
    release(){until=0}
  }
}
export function voiceOnset(frame){
  let power=0
  for(let i=0;i<frame.length;i+=2)power+=frame.readInt16LE(i)**2
  return power>frame.length/2*110**2
}
export function trimIntro(pcm){
  // Skip leading TTS padding, keeping at least 40 ms before onset.
  for(let offset=0;offset<Math.min(pcm.length,8000);offset+=320){
    if(voiceOnset(pcm.subarray(offset,offset+320)))return pcm.subarray(Math.max(0,offset-640))
  }
  return pcm
}
// Only mix packets from the synthetic client. The PBX path has no recorder.
function demoWave(frames){
  const pcm=Buffer.concat(frames)
  const h=Buffer.alloc(44)
  h.write('RIFF');h.writeUInt32LE(36+pcm.length,4);h.write('WAVEfmt ',8)
  h.writeUInt32LE(16,16);h.writeUInt16LE(1,20);h.writeUInt16LE(1,22)
  h.writeUInt32LE(8000,24);h.writeUInt32LE(16000,28);h.writeUInt16LE(2,32);h.writeUInt16LE(16,34)
  h.write('data',36);h.writeUInt32LE(pcm.length,40)
  return Buffer.concat([h,pcm])
}
export function packet(type,pcm=Buffer.alloc(0)){
  const out=Buffer.allocUnsafe(3+pcm.length)
  out[0]=type;out.writeUInt16BE(pcm.length,1);pcm.copy(out,3)
  return out
}
export function unpack(handle){
  let pending=Buffer.alloc(0)
  return data=>{
    pending=Buffer.concat([pending,data])
    while(pending.length>=3){
      const size=pending.readUInt16BE(1)
      if(size>3200)throw Error('Oversize')
      if(pending.length<3+size)break
      handle(pending[0],pending.subarray(3,3+size))
      pending=pending.subarray(3+size)
    }
  }
}
export function upsample(frame){
  const out=Buffer.alloc(frame.length*2)
  for(let i=0;i<frame.length;i+=2){
    const sample=frame.readInt16LE(i)
    out.writeInt16LE(sample,2*i)
    out.writeInt16LE((sample+(i+2<frame.length?frame.readInt16LE(i+2):sample))>>1,2*i+2)
  }
  return out
}
export function speakPcm(text,male=false){
  return new Promise((ok,no)=>{
    const task=execFile(fileURLToPath(new URL('Speak.exe',import.meta.url)),male?['male']:[],
      {encoding:'buffer',timeout:12000,maxBuffer:6400000,windowsHide:true},
      (err,out)=>err||!out.length?no(Error('Нет русского голоса Windows')):ok(out))
    task.stdin.on('error',()=>{})
    task.stdin.end(text,'utf8')
  })
}
export function phoneBridge({port=4177,choose,planTurn=planNetworkTurn}={}){
  let current=null,last=null,preview,previewExpiry
  function clearDemo(){
    clearTimeout(previewExpiry)
    preview=null
  }
  function takeDemo(key){
    if(!preview||preview.key!==key)return
    const bytes=preview.bytes
    clearDemo()
    return bytes
  }
  function report(){
    const x=current||last
    if(!x)return {state:'Линия выключена',active:false}
    return {active:!!current,state:x.state,turns:x.turns,record:x.record,test:x.test,interruptions:x.interruptions,filters:x.filters}
  }
  async function start({test=false,prepareDemo=false,testCase,previewId,book=[],light='',strong='',limit=0,mask=true,clips=[],semantic=false,outgoing,onEnd,pace=180,neural=false,speed=1,reference,prosody,until,shiftAudio,readyAudio,denoise=true,focus=false,fast=false}){
    if(current)throw Error('Завершите предыдущий сеанс')
    if(testCase&&(!test||!Array.isArray(testCase.steps)||testCase.steps.length<1||testCase.steps.length>12||
      testCase.steps.some(text=>typeof text!=='string'||!text.trim()||text.length>500)||typeof testCase.onFrame!=='function'||
      (testCase.render!=null&&typeof testCase.render!=='function')||
      (testCase.clientAudio!=null&&(!Array.isArray(testCase.clientAudio)||testCase.clientAudio.length!==testCase.steps.length||
      testCase.clientAudio.some(a=>!Buffer.isBuffer(a)||!a.length||a.length%2||a.length>320000)))))
      throw Error('Неверные параметры учебного сценария')
    const testWire=testCase?[]:null
    let testAnswer=0
    clearDemo()
    // A verified synthetic reply may require another take on the CPU.
    const demoLimit=reference&&prosody?.engine==='direct'?150000:85000
    const framesForPreview=test&&typeof previewId==='string'&&/^[a-f0-9-]{36}$/.test(previewId)?[]:null
    const library=test?supportExamples.map(x=>({...x})):parseBook(JSON.stringify(book))
    const recordings=new Map()
    let totalBytes=0
    if(!Array.isArray(clips)||clips.length>library.length)throw Error('Записи')
    if(!test)for(const {index,pcm} of clips){
      if(!Number.isInteger(index)||!library[index]||typeof pcm!=='string')throw Error('Запись')
      const buffer=Buffer.from(pcm,'base64')
      totalBytes+=buffer.length
      if(!buffer.length||buffer.length%2||buffer.length>1441600||totalBytes>9600000)throw Error('Длина записи')
      recordings.set(index,buffer)
    }
    library.forEach((item,index)=>{item.id=index})
    let opening=true,worker
    async function openRecognizer(){
      const attempts=until&&!outgoing&&!test?2:1
      for(let attempt=0;attempt<attempts;attempt++){
        worker=recognizer(until?Math.max(140000,until-Date.now()+30000):140000,()=>{
          if(!opening)end(ready?'Распознавание прервалось во время звонка':'Распознаватель недоступен до соединения')
        })
        try{
          const session=await worker.handle({op:'start',denoise,focus,fast})
          if(!session.id)throw Error('Empty session')
          opening=false
          if(attempt)call.recovered=true
          return session
        }catch(error){
          worker.close()
          if(attempt+1>=attempts||current!==call)throw error
          call.state='Восстанавливаю распознавание…'
          await new Promise(resolve=>setTimeout(resolve,900))
          if(current!==call||Date.now()>=until)throw error
        }
      }
    }
    const gap=Buffer.alloc(16*([100,180,320].includes(pace)?pace:180))
    const intro=outgoing?'Здравствуйте! Я виртуальный оператор первой линии. Это внутренний тестовый звонок. Удобно сейчас говорить?':welcome
    const call=current={state:'Подготовка голоса…',turns:[],test:!!test,interruptions:0}
    const turns=call.turns
    const listener=turnListener()
    const hold=fast?speechHold():null
    const server=createServer()
    let socket,client,sendTimer,expiry,id,index=0,ready=false,playing=null,generation=0,chain=Promise.resolve()
    let remaining=Number.isInteger(limit)&&limit>0?limit:Infinity
    let pendingModel,feedback,replyStarted,wordEnded,doNotCall=false,lastActivity=0,silencePrompts=0,thinking=false
    const quick=prosody?.engine==='direct'
    const liveStudio=quick&&reference?.startsWith('studio:')&&!prepareDemo
    if(liveStudio){
      shiftAudio=null
      readyAudio=null
      prosody={...prosody,fresh:true}
    }
    const cache=new Map()
    // Never carry private or generated dialogue across calls.
    const queueItems=library.slice(0,5).map(x=>({...x,audio:recordings.has(x.id)}))
    // The test caller has one topic. Prepare all its branches, regardless of which one is chosen.
    const prefill=speechQueue(test?queueItems.filter(x=>x.q.includes('уведомления')):queueItems,quick,test,!test&&quick&&shiftAudio?80:20)
    const reusable=new Set([intro,'Это помогло?',...prefill])
    if(quick&&Array.isArray(readyAudio)&&readyAudio.length<=80){
      let size=0
      for(const row of readyAudio){
        if(!row||!prefill.includes(row.text)||typeof row.pcm!=='string'||row.pcm.length>1066668)continue
        const pcm=Buffer.from(row.pcm,'base64')
        if(pcm.length<1600||pcm.length%2||pcm.toString('base64')!==row.pcm)continue
        size+=pcm.length
        if(size>2800000)break
        cache.set(row.text,Promise.resolve(trimIntro(pcm)))
      }
    }
    const restored=cache.size
    let following=[],preparing,between=false
    function render(line){
      if(testCase)return (testCase.render??speakPcm)(line).then(trimIntro)
      if(liveStudio)return narrate(line,speed,true,reference,prosody).then(trimIntro)
      if(cache.has(line))return cache.get(line)
      if(shiftAudio?.has(line))return Promise.resolve(shiftAudio.get(line))
      const task=(reference?narrate(line,speed,true,reference,prosody):neural?narrate(line,speed,true).catch(()=>speakPcm(line)):speakPcm(line)).then(trimIntro)
      cache.set(line,task)
      if(shiftAudio&&reusable.has(line))task.then(bytes=>{
        if(bytes.length>800000)return
        shiftAudio.set(line,bytes)
        if(shiftAudio.size>96)shiftAudio.delete(shiftAudio.keys().next().value)
      },()=>{})
      if(cache.size>24+restored)cache.delete(cache.keys().next().value)
      task.catch(()=>{if(cache.get(line)===task)cache.delete(line)})
      return task
    }
    let offset=0,audio=Buffer.alloc(0),queue=0,heard=false,closing=false,started=0,playedReplies=0
    function end(reason){
      if(current!==call)return
      clearInterval(sendTimer);clearTimeout(expiry)
      pendingModel?.abort()
      cache.clear();recordings.clear()
      following=[];preparing=null
      worker?.close()
      server.close()
      client?.destroy()
      if(socket&&!socket.destroyed){socket.end(packet(0));socket.setTimeout(1500,()=>socket.destroy())}
      call.connected=ready
      if(call.machine)reason='Вероятный автоответчик'
      call.fault=!call.machine&&!['Разговор завершён','Соединение завершено','Звонок завершён','Время ожидания истекло'].includes(reason)
      if(turns.some(t=>t.user)||ready&&!test){
        const status=doNotCall?'Отказ':call.machine?'Недозвон':classifyTicket(turns,turns.at(-1)?.status)
        const abnormal=call.fault||status==='В работе'&&reason!=='Разговор завершён'
        call.record={
          ticket:'IT-'+randomBytes(4).toString('hex').toUpperCase(),name:test?'Проверка линии':'Входящая линия',
          note:call.machine?'Вероятный автоответчик':abnormal?'AudioSocket · '+reason:'AudioSocket',
          endReason:reason,doNotCall,summary:call.machine?'Вероятный автоответчик. Сообщение не оставлено.':turns.filter(t=>t.user).map(t=>t.uncertain?'[неразборчиво]':t.text).join(' · ').slice(0,2000),
          at:Date.now(),seconds:Math.round((Date.now()-started)/1000),turns,status,demo:!!test,
          closed:['Успех','Отказ'].includes(status),task:status==='В работе'?'Продолжить диагностику':''
        }
      }
      call.state=reason
      if(framesForPreview?.length&&reason==='Разговор завершён'){
        preview={key:previewId,bytes:demoWave(framesForPreview)}
        previewExpiry=setTimeout(clearDemo,120000)
        previewExpiry.unref()
      }
      delete call.stop
      last=call;current=null
      onEnd?.(call)
    }
    call.stop=()=>end('Остановлено вручную')
    function interrupt(){
      listener.reset()
      hold?.release()
      generation++
      thinking=false;lastActivity=Date.now()
      pendingModel?.abort()
      if(playing||between){
        call.interruptions++
        if(turns.length)turns.at(-1).interrupted=true
        playing=null;closing=false;following=[];preparing=null;between=false;replyStarted=wordEnded=undefined
      }
      call.state='Слушаю'
    }
    function play(pcm,final=false,rest=[]){
      between=false
      following=rest
      const next=rest[0]
      preparing=next?(Buffer.isBuffer(next)?Promise.resolve(next):render(next).catch(()=>null)):null
      thinking=false;lastActivity=Date.now()
      offset=0;playing=pcm;closing=final;call.state='Оператор отвечает'
    }
    const early=earlySpeech(render)
    const isSolution=r=>!!r.solution||['Библиотека','Лёгкая','Сильная'].includes(r.route)
    function spokenAnswer(r,clip){
      const followup=liveStudio&&!clip?(r.diagnosis?'Теперь работает?':'Получилось?'):'Это помогло?'
      return isSolution(r)&&!r.answer.trim().endsWith('?')?r.answer+' '+followup:r.answer
    }
    function answerParts(r,line){
      const text=isSolution(r)&&feedback?r.answer:line
      if(!liveStudio)return speechParts(text,quick||fast)
      if(fast){
        const pieces=speechParts(text,true)
        // Start on a full meaningful sentence; keep short lead-ins connected.
        if(pieces.length>1&&pieces[0].length>=20)return pieces
      }
      return dialogueParts(text)
    }
    function previewFirst(text){
      const p=supportFeedback(text,turns,library)||plan(text,library,turns)
      if(!p.answer||p.doNotCall||p.status&& !p.confirmed||p.hold)return
      const r=refineReply(resolveDiagnosis(p,p),turns)
      return answerParts(r,spokenAnswer(r,false))[0]
    }
    async function reply(text,recognition,receivedAt,candidate){
      const began=performance.now()
      const lastWord=Number.isFinite(recognition.trailingMs)?receivedAt-recognition.trailingMs:null
      const serial=++generation
      thinking=true;silencePrompts=0
      call.state='Подбор ответа'
      if(machineGreeting(text,recognition,outgoing,turns)){
        call.machine=true
        return end('Вероятный автоответчик')
      }
      const heardUnclear=hearingCheck(text,recognition,turns)
      const prior=heardUnclear&&turns.findLast(t=>!t.user&&!t.connection&&!t.hold&&t.route!=='Пауза')
      const networkClarification=heardUnclear&&!prior?.solution&&!prior?.diagnosis?.choices?.length?
        clarifyUncertainNetwork(text,recognition,turns):null
      let p=networkClarification||heardUnclear||(outgoing&&turns.length===1&&/^(нет|неудобно|нет спасибо)$/i.test(text)?
        {route:'Сценарий',answer:'Понял, завершаю звонок. Всего доброго.',status:'Отказ',doNotCall:true}:
        outgoing&&turns.length===1&&/^(да|удобно|да удобно)$/i.test(text)?
        {route:'Сценарий',answer:'Спасибо. Какой у вас вопрос?'}:null)
      if(!p&&planTurn){
        const controller=pendingModel=new AbortController()
        try{
          p=await planTurn(text,turns.slice(),{signal:controller.signal})
        }catch(error){
          if(controller.signal.aborted)return
          throw error
        }finally{if(pendingModel===controller)pendingModel=null}
        if(current!==call||serial!==generation)return
      }
      p ||=supportFeedback(text,turns,library)||plan(text,library,turns)
      if(p.doNotCall)doNotCall=true
      turns.push({user:true,text,uncertain:recognition.uncertain,confidence:recognition.confidence})
      let r=p
      if(!p.answer){
        r=reserve
        if(!test&&choose&&(semantic||(light||strong)&&remaining>0)){
          const reserved=light||strong?Math.min(remaining,2):0
          remaining-=reserved
          const controller=pendingModel=new AbortController()
          try{
            r=await choose(p,light,strong,{remaining:reserved,mask,signal:controller.signal,book:semantic?library:null})
          }catch{
            if(controller.signal.aborted)return
            r={...reserve,partial:true}
          }finally{if(pendingModel===controller)pendingModel=null}
          remaining+=reserved-(r.requests??reserved)
        }
      }
      if(current!==call||serial!==generation)return
      r=refineReply(resolveDiagnosis(p,r),turns)
      const solution=isSolution(r)
      let clip
      if(solution){
        const matches=library.filter(item=>item.a===r.answer)
        const key=r.clip??(matches.length===1?matches[0].id:undefined)
        clip=recordings.get(key)
      }
      const line=spokenAnswer(r,clip)
      const parts=clip?[clip]:answerParts(r,line)
      if(clip&&!feedback&&line!==r.answer)parts.push('Это помогло?')
      if(solution&&feedback&&line!==r.answer)parts.push(Buffer.concat([gap,feedback]))
      const first=parts.shift()
      const decided=performance.now()
      const decisionMs=Math.round(decided-began)
      const voiceSource=Buffer.isBuffer(first)?'Запись':cache.has(first)||shiftAudio?.has(first)?'Из памяти':'Синтез'
      const ahead=candidate?.line===first?await candidate.audio:null
      if(current!==call||serial!==generation)return
      const pcm=ahead||(Buffer.isBuffer(first)?first:await render(first))
      if(current!==call||serial!==generation)return
      turns.push({...r,text:line,solution,askedResult:line!==r.answer,recorded:!!clip,decisionMs,voiceSource,overlapped:!!ahead,voiceMs:Math.round(performance.now()-decided)})
      if(testCase)testAnswer++
      replyStarted=began
      wordEnded=lastWord
      if(lastWord!==null)turns.at(-1).recognitionMs=Math.max(0,Math.round(began-lastWord))
      play(pcm,!!r.status,parts)
    }
    async function promptSilence(){
      const serial=++generation
      thinking=true
      const final=silencePrompts++>0
      const text=final?'Сейчас вас не слышно. Завершаю разговор. Всего доброго.':'Вы меня слышите? Повторите, пожалуйста, вопрос.'
      const pcm=await render(text)
      if(serial!==generation||current!==call)return
      turns.push({text,route:'Пауза'})
      play(pcm,final)
    }
    function inbound(type,payload){
      if(current!==call)return
      if(type===0||type===255)return end('Соединение завершено')
      if(type===1&&payload.length===16&&!ready){
        if(until&&Date.now()>=until)return end('Время ожидания истекло')
        if(outgoing&&payload.toString('hex')!==outgoing.replaceAll('-',''))return end('Идентификатор звонка не совпал')
        ready=true;started=Date.now()
        turns.push({route:'Приветствие',text:intro})
        play(greeting)
        clearTimeout(expiry)
        expiry=setTimeout(()=>end('Лимит длительности звонка'),test?demoLimit:600000)
        return
      }
      if(type===3&&payload.length===1)return
      if(type!==16||!ready||!payload.length||payload.length%2)throw Error('Формат')
      // When VAD is unavailable let the recognizer distinguish words from loud noise.
      hold?.feed(payload,performance.now(),!!playing&&!listener.paused)
      audio=Buffer.concat([audio,upsample(payload)])
      while(audio.length>=3200){
        const receivedAt=performance.now()-(audio.length-3200)/32
        const pcm=audio.subarray(0,3200).toString('base64')
        audio=audio.subarray(3200)
        if(++queue>30)throw Error('Перегрузка')
        chain=chain.then(async()=>{
          queue--
          if(current!==call)return
          const r=await worker.handle({op:'chunk',id,index:index++,pcm})
          if(current!==call)return
          call.filters.focus=r.focus
          if(r.speech===null)call.filters.vad=false
          const action=listener.next(r,!!playing||thinking)
          const candidate=r.final?early.finish(r):null
          if(!r.final&&(liveStudio||fast&&!testCase)&&!r.uncertain&&!recordings.size&&!thinking&&!between&&(!playing||turns.at(-1)?.route==='Приветствие')){
            early.observe(r.text,previewFirst)
          }
          if(action==='pause'){hold?.release();call.state='Слушаю собеседника';return}
          if(action==='continue'){
            hold?.release()
            if(r.text&&!turns.at(-1)?.user)turns.at(-1).acknowledged=true
            call.state=playing?'Оператор отвечает':'Подбор ответа'
            return
          }
          if(r.text&&!heard){heard=true;interrupt()}
          // Noise alone must not cancel an in-flight response.
          if(r.final){
            heard=false
            if(r.text){
              const replyId=generation+1
              reply(r.text,r,receivedAt,candidate).catch(()=>{
                // A failed late render from a cancelled turn must not end the new turn.
                if(current===call&&generation===replyId)end('Не удалось подготовить ответ')
              })
            }
          }
        }).catch(()=>end('Распознавание прервалось'))
      }
    }
    let greeting
    let stageName='Подготовка голоса'
    function guarded(promise,message){
      return promise.catch(error=>{if(current===call)end(message);throw error})
    }
    try{
      const deferListener=test&&prepareDemo
      const [initial,voice,prompt]=await Promise.all([deferListener?null:guarded(openRecognizer(),'Не удалось запустить распознавание'),
        guarded(render(intro),'Не удалось озвучить приветствие'),test||liveStudio?null:guarded(render('Это помогло?'),'Не удалось озвучить вопрос о результате')])
      if(current!==call)return
      greeting=voice;feedback=prompt
      call.filters={restored}
      if(deferListener){
        const origin=performance.now()
        stageName='Подготовка ответов'
        for(const [i,part] of prefill.entries()){
          if(current!==call)return
          call.state='Подготовка ответов · '+(i+1)+' из '+prefill.length
          await render(part)
        }
        if(current!==call)return
        call.filters.prepareMs=Math.round(performance.now()-origin)
      }
      const session=initial||await guarded(openRecognizer(),'Не удалось запустить распознавание')
      if(current!==call)return
      id=session.id
      Object.assign(call.filters,{vad:session.vad,denoise:session.denoise,dual:session.dual,focus:session.focus,fast:session.fast})
      stageName='Открытие телефонного порта'
      server.on('connection',s=>{
        if(socket||current!==call)return s.destroy()
        if(until&&Date.now()>=until){s.destroy();return end('Время ожидания истекло')}
        socket=s
        server.close()
        s.setNoDelay(true)
        const read=unpack(inbound)
        s.on('data',bytes=>{try{read(bytes)}catch{end('Неподдерживаемый формат звука')}})
        s.on('error',()=>end('Ошибка связи'));s.on('close',()=>end('Звонок завершён'))
        s.setTimeout(12000,()=>end('Звук не поступает'))
        let due=0
        sendTimer=setInterval(()=>{
          if(!ready||s.destroyed||current!==call)return
          const now=performance.now()
          if(now<due)return
          if(!test&&!playing&&!thinking&&!heard&&Date.now()-lastActivity>(turns.at(-1)?.hold?45000:14000)){
            const promptId=generation+1
            promptSilence().catch(()=>{if(current===call&&generation===promptId)end('Не удалось подготовить ответ')})
          }
          due=Math.max(due+20,now-20)
          if(s.writableLength>32000)return end('Канал занят')
          const frame=Buffer.alloc(320)
          const audible=playing&&!listener.paused&&!hold?.held(now)
          if(audible){
            if(!offset&&replyStarted!=null){
              turns.at(-1).responseMs=Math.round(performance.now()-replyStarted)
              replyStarted=undefined
            }
            playing.copy(frame,0,offset,offset+320)
            if(wordEnded!=null&&voiceOnset(frame)){
              turns.at(-1).pauseMs=Math.round(performance.now()-wordEnded)
              wordEnded=undefined
            }
            offset+=320
          }
          if(testWire){
            if(testWire.length>=256)return end('Учебный клиент отстаёт')
            testWire.push(audible?testAnswer:0)
          }
          s.write(packet(16,frame))
          if(playing&&offset>=playing.length){
            playing=null
            if(preparing){
              const serial=generation
              between=true;thinking=true
              preparing.then(pcm=>{
                if(current!==call||serial!==generation)return
                if(!pcm)return end('Не удалось продолжить озвучку')
                play(pcm,closing,following.slice(1))
              })
              return
            }
            wordEnded=undefined
            if(turns.at(-1)?.route!=='Приветствие')playedReplies++
            lastActivity=Date.now()
            if(closing)return end('Разговор завершён')
            call.state='Слушаю'
          }
        },6)
      })
      await new Promise((ok,no)=>{server.once('error',no);server.listen(test?0:port,host,ok)})
      if(current!==call){server.close();return}
      call.state=test?'Проверяю телефонный канал':outgoing?'Ожидание ответа сотрудника':until?'Смена · жду входящий звонок':'Ожидание одного входящего звонка'
      expiry=setTimeout(()=>end('Время ожидания истекло'),until?Math.max(0,until-Date.now()):outgoing?35000:120000)
      if(!test&&!liveStudio){
        void (async()=>{
          for(const part of prefill.slice(0,quick?(shiftAudio?80:16):4)){
            if(current!==call||ready)break
            try{await render(part)}catch{break}
          }
        })()
      }
      if(test){
        const samples=[],rephrases=new Map()
        const caller=reference?.startsWith('studio:male:')?'studio:female:108':'studio:male:42'
        const clientVoice=text=>narrate(text,1,true,caller,{engine:'direct',quick:true,style:'adaptive',fresh:true})
        const requests=testCase?.steps??(liveStudio?['Не приходят уведомления.','Нет, не помогло.','У меня в браузере.','Помогло.']:
          ['Как включить уведомления?','Не помогло','В браузере','Помогло'])
        const alternatives=['Как включить уведомления?','Ничего не изменилось.','В браузере на компьютере.','Теперь всё работает.']
        for(const [i,text] of requests.entries()){
          if(current!==call)return
          const sample=testCase?.clientAudio?.[i]??(liveStudio?await clientVoice(text):await speakPcm(text))
          samples.push(sample)
          if(liveStudio&&!testCase)rephrases.set(sample,alternatives[i])
        }
        if(current!==call)return
        client=createConnection({host,port:server.address().port})
        client.on('error',()=>end('Не удалось подключить тестовый канал'))
        client.on('connect',()=>client.write(packet(1,randomBytes(16))))
        let stage=0,pos=0,frames=0,repeatCount=0,waitingForRepeat=false
        const send=unpack((type,replyFrame)=>{
          if(type!==16||current!==call)return
          frames++
          let block=quiet, clientTurn=0
          const outputTurn=testWire?testWire.shift()??0:0
          // A simulated caller can rephrase without bypassing speech recognition.
          // Do not advance to "помогло" if a previous reply was never heard.
          if(!testCase&&!waitingForRepeat&&stage>0&&pos===0&&playedReplies===stage&&turns.at(-1)?.connection){
            if(++repeatCount>2)return end('Проверка прервана. Речь не удалось разобрать.')
            const last=samples[stage-1],retry=rephrases.get(last)
            samples.splice(stage,0,last)
            if(retry){
              waitingForRepeat=true
              clientVoice(retry).then(pcm=>{
                if(current!==call)return
                samples[stage]=pcm
                rephrases.set(pcm,requests[alternatives.indexOf(retry)])
                waitingForRepeat=false
              }).catch(()=>end('Не удалось озвучить уточнение клиента'))
            }
          }
          const readyForFirst=testCase?frames>5&&!playing&&!between:frames>75
          if(!waitingForRepeat&&stage<samples.length&&(stage===0?readyForFirst:playedReplies>=stage)){
            clientTurn=stage+1
            block=Buffer.alloc(320)
            samples[stage].copy(block,0,pos,pos+320);pos+=320
            if(pos>=samples[stage].length){stage++;pos=0}
          }
          if(framesForPreview&&replyFrame.length===320&&framesForPreview.length<demoLimit/20){
            const mix=Buffer.alloc(320)
            for(let i=0;i<320;i+=2){
              const sample=replyFrame.readInt16LE(i)+block.readInt16LE(i)
              mix.writeInt16LE(Math.max(-32768,Math.min(32767,sample)),i)
            }
            framesForPreview.push(mix)
          }
          if(testCase){
            try{testCase.onFrame({input:block,output:replyFrame,clientTurn,outputTurn,at:performance.now()})}
            catch{return end('Не удалось записать учебную звуковую петлю')}
            if(stage===samples.length&&playedReplies>=stage)return end('Разговор завершён')
          }
          client.write(packet(16,block))
        })
        client.on('data',send)
      }
    }catch(e){end(e.code==='EADDRINUSE'?'Занят телефонный порт':stageName+' · ошибка запуска')}
  }
  return {start,report,takeDemo,clearDemo,stop(){current?.stop()}}
}
