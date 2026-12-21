import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import {existsSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {topicCompatible} from './public/engine.mjs'
const root=join(process.env.LOCALAPPDATA||'.','LiniaLab')
export const hasRanker=()=>['rerank-files/tokenizer.json','rerank-files/model_quint8_avx2.onnx'].every(x=>existsSync(join(root,x)))
export const hasSearch=()=>['env/Scripts/python.exe','e5-lib/onnxruntime','e5-lib/tokenizers',
  'e5-files/model_quantized.onnx','e5-files/tokenizer.json'].every(x=>existsSync(join(root,x)))
let worker,pending,idle,paused=0,prepared='',building='',revision=0
function close(){
  clearTimeout(idle)
  worker?.kill()
  worker=null;prepared='';building='';revision++
  pending?.(null)
}
process.once('exit',close)
function run(questions,text='',complex=false){
  if(pending||Date.now()<paused||!hasSearch())return Promise.resolve(null)
  clearTimeout(idle)
  if(!worker){
    const proc=worker=spawn(join(root,'env/Scripts/python.exe'),['-I','-X','utf8',fileURLToPath(new URL('semantic.py',import.meta.url))],
      {windowsHide:true,stdio:['pipe','pipe','ignore']})
    const failed=()=>{if(proc===worker){paused=Date.now()+30000;close()}}
    proc.once('error',failed);proc.once('exit',failed);proc.stdin.on('error',failed)
    createInterface({input:proc.stdout}).on('line',line=>{
      if(proc!==worker)return
      try{pending?.(JSON.parse(line))}catch{failed()}
    })
  }
  return new Promise(resolve=>{
    const timeout=setTimeout(close,18000)
    pending=value=>{
      pending=null;clearTimeout(timeout)
      idle=setTimeout(close,900000);idle.unref()
      resolve(value)
    }
    worker.stdin.write(JSON.stringify({questions,text,complex})+'\n')
  })
}
const key=questions=>createHash('sha256').update(JSON.stringify(questions)).digest('hex')
const titles=book=>book.map(x=>x.q.split('|')[0].trim()||x.q)
export async function prepare(book){
  const questions=titles(book)
  const hash=key(questions)
  if(prepared===hash)return true
  if(building===hash)return false
  const serial=++revision
  building=hash
  try{
    for(let i=0;i<questions.length;i+=16){
      if(serial!==revision||!await run(questions.slice(i,i+16)))return false
      await new Promise(ok=>setImmediate(ok))
    }
    if(serial!==revision)return false
    prepared=hash
    return true
  }finally{if(serial===revision)building=''}
}
export async function matchQuestion(data,book,signal){
  if(!book?.length||signal?.aborted)return
  const questions=titles(book)
  if(prepared!==key(questions)&&book.length>16){
    if(!building)void prepare(book)
    return
  }
  let timeout
  const scores=await Promise.race([run(questions,data.text,data.complex),new Promise(ok=>{timeout=setTimeout(ok,1100)})])
  clearTimeout(timeout)
  if(!scores?.length||signal?.aborted)return
  const ranked=scores.filter(x=>Number.isFinite(x[2])).sort((a,b)=>b[2]-a[2])
  const verified=ranked.length>0&&ranked[0][2]>1&&(!ranked[1]||ranked[0][2]-ranked[1][2]>2)
  if(verified)scores.unshift(...scores.splice(scores.indexOf(ranked[0]),1))
  const [[index,score]]=scores
  const best=book[index]
  if(!best||score<0.82)return
  const next=scores.find(([i])=>book[i].a!==best.a)
  const lead=next?score-next[1]:1
  const near=scores.filter(([,s])=>s>=0.82).map(([i])=>book[i])
  data.candidates=[...new Map([...near.slice(0,2),...data.candidates].map(x=>[x.q,{q:x.q,a:x.a}])).values()].slice(0,5)
  if(!verified&&(data.complex||score<0.88||lead<0.025||ranked.length))return
  if(data.text.length<6||/\d|(?:^|\s)(не|нет|без)(?:\s|$)/i.test(data.text))return
  const topic=questions[index].replace(/[.?!…]+$/u,'')
  if(!topicCompatible(data.text,best.q))return
  if(book.some((x,i)=>questions[i]===questions[index]&&x.a!==best.a))return
  return {route:'Уточнение',trace:verified?['E5','MiniLM']:['E5'],answer:'Правильно понимаю, ваш вопрос — «'+topic+'»?',clarify:{q:best.q,a:best.a},requests:0}
}
