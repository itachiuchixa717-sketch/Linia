import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import {existsSync} from 'node:fs'
const root=join(process.env.LOCALAPPDATA||'.','LiniaLab')
export const hasNarrator=()=>['piper-vits/sherpa_onnx','piper-files/vits-piper-ru_RU-dmitri-medium/tokens.txt'].every(x=>existsSync(join(root,x)))
export const hasTone=()=>['tone-files/tone_color_extract_model.onnx','tone-files/tone_clone_model.onnx','e5-lib/onnxruntime'].every(x=>existsSync(join(root,x)))
export const hasDirect=()=>existsSync(new URL('./direct.py',import.meta.url))&&[
  'env/Scripts/python.exe','env/Lib/site-packages/vosk/__init__.py','vosk-model-small-ru-0.22/am/final.mdl',
  'e5-lib/onnxruntime','mat-lib/scipy','mat-lib/soundfile.py','mat-lib/num2words','mat-lib/typing_extensions.py',
  ...['onnx/infer_onnx.py','ncm_tts/phonemizer.py','voxceleb_CAM++_LM.onnx','dictionary/accents_nn.json.gz','dictionary/yo_words.json.gz',
    'nn/nn_accent/model.onnx','nn/nn_accent/vocab.txt','onnx/stage2_aux.npz',
    ...['stage1_enc','stage2_prefix','stage2_blocks','cfm_cond','cfm_step','vocos'].map(name=>'onnx/'+name+'.onnx')
  ].map(path=>'mat-v2/'+path)
].every(path=>existsSync(join(root,path)))
let lastDevice=null
export function synthesisDevice(){return lastDevice}
function createPipeline(script,available=hasNarrator,timeout=9000){
let epoch=0
let child,idle,pause=0,inflight,tail=Promise.resolve(),count=0
function close(){
  if(script==='direct.py')lastDevice=null
  epoch++
  clearTimeout(idle)
  child?.kill()
  child=null
  inflight?.('!')
}
process.once('exit',close)
function speak(job){
  if(!available()||pause>Date.now())throw Error('Голос недоступен')
  clearTimeout(idle)
  if(!child){
    const proc=child=spawn(join(root,'env/Scripts/python.exe'),['-I','-X','utf8',fileURLToPath(new URL(script,import.meta.url))],
      {windowsHide:true,stdio:['pipe','pipe','ignore']})
    const failed=()=>{if(child===proc){pause=Date.now()+30000;close()}}
    proc.once('error',failed);proc.once('exit',failed);proc.stdin.on('error',failed)
    createInterface({input:proc.stdout}).on('line',line=>{if(child===proc)inflight?.(line)})
  }
  return new Promise((ok,no)=>{
    const deadline=setTimeout(()=>{pause=Date.now()+30000;close()},timeout)
    inflight=line=>{
      clearTimeout(deadline);inflight=null
      idle=setTimeout(close,180000);idle.unref()
      if(script==='direct.py'&&/^(gpu|cpu):/.test(line)){
        lastDevice=line.slice(0,3)
        line=line.slice(4)
      }
      if(job.warm&&line==='cmVhZHk=')return ok(true)
      if(line.length<20||line.length>12500000)return no(Error('Нет звука'))
      ok(Buffer.from(line,'base64'))
    }
    child.stdin.write(JSON.stringify(job)+'\n')
  })
}
return {close,async run(data){
  if(count>=4)throw Error('Озвучка занята')
  count++
  const revision=epoch
  const job=tail.then(()=>{
    if(revision!==epoch)throw Error('Озвучка отменена')
    return speak(data)
  })
  tail=job.catch(()=>{})
  try{return await job}finally{count--}
}}
}
const base=createPipeline('narrate.py'),personal=createPipeline('tone.py',hasTone,16000)
const direct=createPipeline('direct.py',hasDirect,75000)
export function warmVoice(reference,windows=1){
  if(typeof reference!=='string'||(reference.length<470400&&!/^studio:(male|female):[0-9]{1,6}$/.test(reference))||reference.length>5500000||
    ![1,2,3].includes(windows)||(windows>1&&reference.length!==windows*470400))throw Error('Неверный образец')
  return direct.run({reference,windows,warm:true})
}
export const forgetVoice=()=>{personal.close();direct.close()}
export const closeNarrators=()=>{forgetVoice();base.close()}
export function voiceSettings(options){
  const bound=(value,min,max,base)=>Number.isFinite(value)?Math.min(max,Math.max(min,value)):base
  return {shift:bound(options?.shift,-3,3,0),range:bound(options?.range,75,125,100)}
}
export async function narrate(text,speed=1,phone=false,reference,prosody){
  if(typeof text!=='string'||!text.trim()||text.length>2500)throw Error('Озвучка недоступна')
  if(prosody?.engine==='direct'){
    if(typeof reference!=='string'||!reference||reference.length>5500000)throw Error('Нет образца')
    const style=['adaptive','happy'].includes(prosody.style)?prosody.style:'neutral'
    const rate=Math.max(.85,Math.min(1.15,Number(speed)||1))
    const windows=prosody.windows??1
    if(![1,2,3].includes(windows)||(windows>1&&reference.length!==windows*470400))throw Error('Неверные фрагменты образца')
    return direct.run({text,speed:rate,phone,reference,style,windows,quick:prosody.quick===true,fresh:prosody.fresh===true})
  }
  if(reference&&(!hasTone()||typeof reference!=='string'||reference.length>5500000))throw Error('Нет образца')
  const source=await base.run({text,speed:Math.max(.7,Math.min(1.4,Number(speed)||1)),phone:phone&&!reference})
  if(!reference)return source
  return personal.run({source:source.toString('base64'),reference,phone,...voiceSettings(prosody)})
}

// Public demo. Only a user-triggered preview may use it, never a live call.
export async function cloudPreview({op,text,mode,excerpt,confirm},signal){
  const omni=op==='omni-preview'
  const host=omni?'https://k2-fsa-omnivoice.hf.space/gradio_api/':'https://qwen-qwen3-tts.hf.space/gradio_api/'
  if(typeof text!=='string'||!text.trim()||text.length>300||
    (omni ? confirm!==op||excerpt!==undefined||!['female','male'].includes(mode)
      : confirm!=='qwen-preview'||!['design','sample'].includes(mode)))throw Error('input')
  const request=async(path,options={})=>{
    const r=await fetch(host+path,{...options,signal,redirect:'error',credentials:'omit'})
    if(!r.ok)throw Error('cloud '+r.status)
    return r
  }
  const post=async(path,data)=>(await request(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({data})})).json()
  let action='generate_voice_design'
  let args=[text,'Russian','Спокойный молодой мужчина, носитель русского языка. Естественная разговорная речь без дикторского пафоса. Тёплый голос, живые вопросы, уверенные объяснения.']
  if(omni){
    action='_design_fn'
    args=[text,'Russian',32,2,true,1,null,true,true,mode==='female'?'Female / 女':'Male / 男',...Array(5).fill('Auto')]
  }else if(mode==='sample'){
    if(typeof excerpt!=='string'||excerpt.length!==470400)throw Error('sample')
    const pcm=Buffer.from(excerpt,'base64')
    if(pcm.length!==352800)throw Error('sample')
    const header=Buffer.alloc(44)
    header.write('RIFF');header.writeUInt32LE(36+pcm.length,4);header.write('WAVEfmt ',8)
    header.writeUInt32LE(16,16);header.writeUInt16LE(1,20);header.writeUInt16LE(1,22)
    header.writeUInt32LE(22050,24);header.writeUInt32LE(44100,28);header.writeUInt16LE(2,32)
    header.writeUInt16LE(16,34);header.write('data',36);header.writeUInt32LE(pcm.length,40)
    const form=new FormData()
    form.append('files',new Blob([header,pcm],{type:'audio/wav'}),'sample.wav')
    const [path]=await (await request('upload',{method:'POST',body:form})).json()
    if(!/^\/tmp\/gradio\/[a-f0-9]+\/sample\.wav$/.test(path))throw Error('upload')
    args=[{path,orig_name:'sample.wav',meta:{_type:'gradio.FileData'}},'',text,'Russian',true,'1.7B']
    action='generate_voice_clone'
  }
  const {event_id}=await post('call/'+action,args)
  if(!/^[a-f0-9]{32}$/.test(event_id))throw Error('event')
  const event=await request('call/'+action+'/'+event_id)
  let stream=''
  for await(const part of event.body){
    stream+=Buffer.from(part).toString()
    if(stream.length>65536)throw Error('size')
    if(stream.includes('event: error'))throw Error('quota')
    const match=/event: complete\r?\ndata: (.+)\r?\n/.exec(stream)
    if(!match)continue
    const [result]=JSON.parse(match[1])
    if(!/^\/tmp\/gradio\/[a-f0-9]+\/audio\.wav$/.test(result?.path))throw Error('result')
    const audio=await request('file='+result.path)
    let size=0
    const chunks=[]
    for await(const data of audio.body){
      size+=data.length
      if(size>5242880)throw Error('size')
      chunks.push(data)
    }
    const wav=Buffer.concat(chunks)
    if(wav.length<10000||wav.toString('ascii',0,4)!=='RIFF'||wav.toString('ascii',8,12)!=='WAVE')throw Error('audio')
    return wav
  }
  throw Error('incomplete')
}
