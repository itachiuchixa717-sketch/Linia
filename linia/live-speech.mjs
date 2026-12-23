import {spawn} from 'node:child_process'
import {existsSync} from 'node:fs'
import {join,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createInterface} from 'node:readline'

const moduleDir=dirname(fileURLToPath(import.meta.url))
const MAX_PCM=16000*2*12
const paths=lab=>({
  asr:join(lab,'env','Scripts','python.exe'),
  tts:join(lab,'sil56','env','Scripts','python.exe'),
  vosk:join(lab,'vosk-model-small-ru-0.22','am','final.mdl'),
  silero:join(lab,'sil56','v5_6_ru.pt')
})
function speechWorker(mode,exe,lab){
  let child,pending,ready,timer,expiration
  function stop(reason='speech-worker-stopped'){
    clearTimeout(timer);clearTimeout(expiration)
    const proc=child;child=null;ready=null
    if(pending){const p=pending;pending=null;p.reject(Error(reason))}
    if(proc&&!proc.killed)proc.kill()
  }
  function wait(timeout){
    if(pending)throw Error('speech-worker-busy')
    return new Promise((resolve,reject)=>{
      pending={resolve,reject}
      timer=setTimeout(()=>stop('speech-worker-timeout'),timeout);timer.unref()
    })
  }
  async function boot(){
    if(child)return ready
    const proc=child=spawn(exe,['-I','-X','utf8',join(moduleDir,'live-speech-worker.py'),mode,lab],{
      windowsHide:true,stdio:['pipe','pipe','ignore'],env:{...process.env,CUDA_VISIBLE_DEVICES:'',OMP_NUM_THREADS:'1',MKL_NUM_THREADS:'1',OPENBLAS_NUM_THREADS:'1',NUMEXPR_NUM_THREADS:'1'}
    })
    let err=()=>{if(child===proc)stop('speech-worker-unavailable')}
    proc.once('error',err);proc.once('exit',err);proc.stdin.on('error',err)
    createInterface({input:proc.stdout}).on('line',line=>{
      if(child!==proc||!pending)return
      try{
        const data=JSON.parse(line), p=pending
        pending=null;clearTimeout(timer);p.resolve(data)
      }catch{stop('speech-worker-protocol')}
    })
    ready=wait(45000).then(r=>{if(!r.ready)throw Error('speech-worker-init');return true})
    return ready
  }
  let busy=false
  function release(){
    busy=false
    if(child){expiration=setTimeout(()=>stop(),120000);expiration.unref()}
  }
  async function prepare(){
    if(busy)throw Error('speech-worker-busy')
    busy=true;clearTimeout(expiration)
    try{await boot()}finally{release()}
  }
  async function run(payload){
    if(busy)throw Error('speech-worker-busy')
    busy=true;clearTimeout(expiration)
    try{
      await boot()
      const answer=wait(45000)
      child.stdin.write(JSON.stringify(payload)+'\n')
      const r=await answer
      if(!r.ok)throw Error('speech-worker-inference')
      return r
    }finally{release()}
  }
  return {run,prepare,stop}
}
async function body(req,limit){
  const n=Number(req.headers['content-length']||0)
  if(n>limit)throw Error('oversize')
  let size=0;const chunks=[]
  for await(const b of req){size+=b.length;if(size>limit)throw Error('oversize');chunks.push(b)}
  return Buffer.concat(chunks,size)
}
function json(res,status,value){
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'})
  res.end(JSON.stringify(value))
}
export function createLiveSpeech({origin,lab=join(process.env.LOCALAPPDATA||'','LiniaLab')}={}){
  if(!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin||''))throw Error('loopback origin required')
  const files=paths(lab), availability=()=>({asr:existsSync(files.asr)&&existsSync(files.vosk),tts:existsSync(files.tts)&&existsSync(files.silero)})
  let active=false,preparing=null,closed=false
  const asr=speechWorker('asr',files.asr,lab),tts=speechWorker('tts',files.tts,lab)
  async function handle(req,res){
    const target=new URL(req.url,origin)
    if(!['/live-status','/live-asr','/live-tts','/live-prepare'].includes(target.pathname))return false
    if(req.headers.host!==new URL(origin).host||req.headers['sec-fetch-site']==='cross-site'||(req.headers.origin&&req.headers.origin!==origin)){
      json(res,403,{error:'origin'});return true
    }
    if(req.method==='GET'&&target.pathname==='/live-status'){json(res,200,availability());return true}
    if(req.method!=='POST'||req.headers.origin!==origin||target.pathname==='/live-status'){json(res,403,{error:'origin/method'});return true}
    if(target.pathname==='/live-prepare'){
      if(active){json(res,409,{error:'local speech busy'});return true}
      try{
        await body(req,0)
        const avail=availability()
        if(!avail.asr||!avail.tts||closed){json(res,503,{error:'local speech unavailable'});return true}
        if(!preparing){
          // Explicit preparation only. Sequential initialization avoids model
          // loads contending for CPU. No microphone/audio/text is used here.
          const task=(async()=>{await asr.prepare();if(closed)throw Error('closed');await tts.prepare()})()
          preparing=task.finally(()=>{preparing=null})
        }
        await preparing
        json(res,200,{...avail,prepared:true})
      }catch{if(!res.headersSent)json(res,503,{error:'local speech preparation failed'})}
      return true
    }
    if(active){json(res,409,{error:'local speech busy'});return true}
    active=true
    try{
      const avail=availability()
      if(preparing)await preparing
      if(closed)throw Error('closed')
      if(target.pathname==='/live-asr'){
        if(!avail.asr){json(res,503,{error:'local Vosk unavailable'});return true}
        if(req.headers['content-type']!=='application/octet-stream'){json(res,400,{error:'PCM format'});return true}
        const pcm=await body(req,MAX_PCM)
        if(pcm.length<8000||pcm.length%2){json(res,400,{error:'PCM length'});return true}
        const {text,confidence,uncertain,alternate,dual}=await asr.run({pcm:pcm.toString('base64')})
        json(res,200,{text,confidence,uncertain,alternate,dual})
      }else{
        if(!avail.tts){json(res,503,{error:'local Silero unavailable'});return true}
        const {text}=JSON.parse((await body(req,6000)).toString('utf8'))
        if(typeof text!=='string'||!text.trim()||text.length>800){json(res,400,{error:'reply length'});return true}
        const {wav}=await tts.run({text})
        res.writeHead(200,{'Content-Type':'audio/wav','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'})
        res.end(Buffer.from(wav,'base64'))
      }
    }catch{if(!res.headersSent)json(res,503,{error:'local speech unavailable or invalid input'})}
    finally{active=false}
    return true
  }
  return {handle,close(){closed=true;asr.stop();tts.stop()}}
}
