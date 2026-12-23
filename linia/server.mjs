import {createServer} from 'node:http'
import {readFile} from 'node:fs/promises'
import {existsSync} from 'node:fs'
import {join} from 'node:path'
import {spawn} from 'node:child_process'
import {createRouter} from './router.mjs'
import {parseBook,reserve} from './public/engine.mjs'
import {sendTicket} from './lab.mjs'
import {recognizer} from './voice.mjs'
import {dispatcher} from './dispatch.mjs'
import {hasSearch,hasRanker,matchQuestion,prepare} from './semantic.mjs'
import {hasNarrator,narrate,hasTone,hasDirect,forgetVoice,synthesisDevice,cloudPreview,warmVoice} from './narrate.mjs'
import {localModel,localOptions,isLocal,runningModel,installedQwen,prepareQwen,qwenState,stopQwen} from './qwen.mjs'
const voice=recognizer()
process.once('exit',voice.close)

const port=process.argv.includes('--desktop')?4179:4178, host='127.0.0.1:'+port, origin='http://'+host
const route=createRouter()
async function choose(data,light,strong,limits){
  if(data.branch){light=isLocal(light)?light:'';strong=isLocal(strong)?strong:''}
  if(limits.book&&!data.branch){
    const result=await matchQuestion(data,limits.book,limits.signal)
    if(result)return result
  }
  if(!limits.remaining||(!light&&!strong))return {...reserve,requests:0}
  const allowed=[light,strong].every(x=>!x||isLocal(x))?localOptions():await options()
  return route(data,{light:allowed.includes(light)?light:null,strong:allowed.includes(strong)?strong:null},limits.signal,limits)
}
const phone=dispatcher({choose,port})
process.once('exit',()=>phone.stop())
const cloud=!!process.env.LINIA_CHAT_URL
function moduleFiles(){
  const root=process.env.LOCALAPPDATA
  const lab=file=>!!root&&existsSync(join(root,'LiniaLab',file))
  const app=file=>existsSync(new URL(file,import.meta.url))
  const python=lab('env/Scripts/python.exe')
  return {
    qwen:installedQwen(),qwenState:qwenState(),
    vad:lab('audio-packages/silero_vad.onnx')&&lab('piper-vits/sherpa_onnx'),
    denoise:lab('audio-packages/dpdfnet2.onnx')&&lab('piper-vits/sherpa_onnx'),
    focus:python&&['audio-packages/voxlock-1.3.1-py3-none-any.whl','voxlock-v2/enroll.onnx','voxlock-v2/chunk_int8.onnx','e5-lib/onnxruntime','t-one/model.onnx','t-one/tokens.txt'].every(lab),
    fast:lab('vosk-linia-short-turns/am/final.mdl')&&lab('vosk-linia-short-turns/conf/model.conf'),
    second:lab('t-one/model.onnx')&&lab('t-one/tokens.txt')&&lab('piper-vits/sherpa_onnx'),
    voiceDevice:synthesisDevice(),cudaVoice:lab('linia-cuda1244/verified.txt'),warmVoice:hasDirect(),
    studioVoices:hasDirect()&&lab('mat-v2/voice_prior_gmm.npz'),
    semantic:hasSearch(),
    ranker:hasRanker(),
    narrator:hasNarrator(),
    ownVoice:hasTone(),directVoice:hasDirect(),multiVoice:hasDirect(),quickVoice:hasDirect(),adaptiveVoice:hasDirect(),
    vosk:python&&lab('env/Lib/site-packages/vosk/__init__.py')&&lab('vosk-model-small-ru-0.22/am/final.mdl')&&app('voice.py'),
    crm:python&&lab('django-crm/manage.py')&&lab('django-crm/linia-lab.sqlite3')&&app('lab_bridge.py'),
    speech:app('Speak.exe'),
    extension:app('extension/manifest.json')&&app('extension/panel.mjs')
  }
}
async function options(){
  const local=localOptions()
  if(cloud) return [...local,...[process.env.LINIA_LIGHT,process.env.LINIA_STRONG].filter(Boolean)]
  try{
    const r=await fetch('http://127.0.0.1:11434/api/tags',{signal:AbortSignal.timeout(1200),redirect:'error'})
    return [...local,...(await r.json()).models.map(m=>m.name).filter(m=>!m.includes('cloud'))]
  }catch{return local}
}
const staticFiles={'/':['index.html','text/html'],'/style.css':['style.css','text/css'],'/app.mjs':['app.mjs','text/javascript'],'/engine.mjs':['engine.mjs','text/javascript'],'/demo':['demo.html','text/html'],'/demo.mjs':['demo.mjs','text/javascript'],'/autoloan':['autoloan.html','text/html'],'/autoloan.mjs':['autoloan.mjs','text/javascript'],'/autoloan-ui.mjs':['autoloan-ui.mjs','text/javascript'],'/autoloan-cases.mjs':['autoloan-cases.mjs','text/javascript'],'/autoloan-guide.json':['autoloan-guide.json','application/json']}
let cloudBusy=false
const server=createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store')
  res.setHeader('X-Content-Type-Options','nosniff')
  res.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline'; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'")
  const send=(code,v)=>{res.writeHead(code,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(v))}
  if(req.headers.host!==host||req.headers.origin&&req.headers.origin!==origin) return send(403,{})
  try{
    if(req.url==='/network-dialogue.mjs'&&req.method==='GET'){
      const bytes=await readFile(new URL('./network-dialogue.mjs',import.meta.url))
      res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8'});res.end(bytes);return
    }
    if(['/capture.mjs','/addons.mjs'].includes(req.url)&&req.method==='GET'){
      const bytes=await readFile(new URL('./public'+req.url,import.meta.url))
      res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8'});res.end(bytes);return
    }
    if(req.method==='GET'&&Object.hasOwn(staticFiles,req.url)){
      const [file,mime]=staticFiles[req.url]
      const bytes=await readFile(new URL('public/'+file,import.meta.url))
      res.writeHead(200,{'Content-Type':mime+'; charset=utf-8'});res.end(bytes);return
    }
    if(req.method==='GET'&&req.url==='/modules')return send(200,moduleFiles())
    if(req.method==='GET'&&req.url==='/models')return send(200,{cloud,names:await options(),locals:localOptions(),local:installedQwen()?localModel:null})
    if(!['/reply','/lab-ticket','/voice','/phone','/index-book','/speak','/local-model'].includes(req.url)||req.method!=='POST')return send(404,{})
    if(req.headers.origin!==origin||req.headers['content-type']!=='application/json')return send(403,{})
    let body=''
    req.setEncoding('utf8')
    for await(const chunk of req){body+=chunk;if(body.length>(req.url==='/phone'?22000000:req.url==='/speak'?5600000:['/reply','/index-book'].includes(req.url)?3300000:24000))return send(413,{})}
    if(req.url==='/index-book')return send(200,{ready:await prepare(parseBook(body))})
    if(req.url==='/local-model'){
      const {op,model}=JSON.parse(body)
      if(['stop','warm'].includes(op)&&phone.report().active)return send(409,{})
      if(op==='stop'){
        stopQwen()
      }else if(op==='warm')await prepareQwen(model||localModel)
      return send(200,{state:qwenState(),model:runningModel()})
    }
    if(req.url==='/speak'){
      const input=JSON.parse(body)
      if(input.op==='qwen-preview'||input.op==='omni-preview'){
        if(cloudBusy||phone.report().active)return send(409,{})
        cloudBusy=true
        const cancel=new AbortController()
        res.on('close',()=>cancel.abort())
        try{
          const bytes=await cloudPreview(input,AbortSignal.any([cancel.signal,AbortSignal.timeout(105000)]))
          res.writeHead(200,{'Content-Type':'audio/wav'})
          res.end(bytes)
        }catch(e){if(!res.destroyed)send(503,{})}
        finally{cloudBusy=false}
        return
      }
      const {text,speed,reference,forget,prosody}=input
      if(input.op==='warm'){
        if(phone.report().active)return send(409,{})
        try{await warmVoice(reference,prosody?.windows);return send(200,{device:synthesisDevice()})}
        catch{return send(503,{})}
      }
      if(forget){phone.clearDemo();forgetVoice();return send(200,{})}
      try{
        const bytes=await narrate(text,speed,false,reference,prosody)
        res.setHeader('X-Linia-Voice',prosody?.engine==='direct'?'direct':reference?'tone':'base')
        if(prosody?.engine==='direct'&&synthesisDevice())res.setHeader('X-Linia-Device',synthesisDevice())
        if(prosody?.engine==='direct'&&prosody.style==='adaptive')res.setHeader('X-Linia-Adaptive','1')
        if(prosody?.engine==='direct'&&prosody.quick===true)res.setHeader('X-Linia-Quick','1')
        if(prosody?.engine==='direct'&&prosody.fresh===true)res.setHeader('X-Linia-Fresh','1')
        if(prosody?.engine==='direct'&&prosody.windows>1)res.setHeader('X-Linia-Windows',String(prosody.windows))
        res.writeHead(200,{'Content-Type':'audio/wav'})
        return res.end(bytes)
      }catch{return send(503,{})}
    }
    if(req.url==='/phone'){
      const request=JSON.parse(body)
      if(request.op==='listenDemo'){
        const bytes=phone.takeDemo(request.previewId)
        if(!bytes)return send(404,{})
        res.writeHead(200,{'Content-Type':'audio/wav'})
        return res.end(bytes)
      }
      if(['start','batch','resume','duty'].includes(request.op)){
        request.book=parseBook(JSON.stringify(request.book))
        if(request.semantic)void prepare(request.book)
        const selected=[request.light,request.strong].find(isLocal)
        if(selected&&!phone.report().active)void prepareQwen(selected).catch(()=>{})
      }
      try{return send(200,await phone.request(request))}
      catch{return send(409,{error:'Запуск отклонён. Проверьте очередь, список разрешённых номеров и подключение.'})}
    }
    if(req.url==='/voice'){
      try{return send(200,await voice.handle(JSON.parse(body)))}
      catch{return send(503,{error:'Локальное распознавание недоступно'})}
    }
    if(req.url==='/lab-ticket'){
      try{return send(200,await sendTicket(JSON.parse(body)))}
      catch{return send(503,{error:'Локальная Django CRM не приняла заявку'})}
    }
    const {plan,light,strong,remaining,mask,book}=JSON.parse(body)
    const ctrl=new AbortController()
    res.on('close',()=>ctrl.abort())
    const data={text:String(plan.text).slice(0,1000),complex:!!plan.complex,branch:!!plan.branch,
      candidates:parseBook(JSON.stringify(plan.candidates.slice(0,5))),
      history:plan.history.slice(-4).map(x=>({role:x.role==='client'?'client':'assistant',text:String(x.text).slice(0,350)}))}
    const result=await choose(data,light,strong,{remaining,mask:mask!==false,signal:ctrl.signal,book:book?parseBook(JSON.stringify(book)):null})
    send(200,result)
  }catch{if(!res.destroyed)send(400,{error:'Не удалось обработать запрос'})}
})
function openPage(){
  if(process.argv.includes('--open')&&process.platform==='win32')spawn('explorer.exe',[origin],{windowsHide:true})
}
server.on('error',async e=>{
  if(e.code==='EADDRINUSE'){
    try{
      const r=await fetch(origin,{signal:AbortSignal.timeout(2500),redirect:'error'})
      if(r.ok&&(await r.text()).includes('<title>Линия · Учебная CRM</title>')){
        console.log('Linia is already running at '+origin)
        openPage()
        return
      }
    }catch{}
  }
  console.error(e.message)
  process.exitCode=1
})
server.listen(port,'127.0.0.1',()=>{
  console.log('Linia CRM  '+origin+'   Ctrl+C to stop')
  openPage()
})
