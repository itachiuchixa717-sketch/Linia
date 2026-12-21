import {spawn} from 'node:child_process'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
export function sendTicket({ticket,name,summary,status}){
  if(![ticket,name,summary,status].every(x=>typeof x==='string')||
    !/^IT-[A-F0-9]{8}$/.test(ticket)||name.length>80||summary.length>2000)throw Error('Invalid ticket')
  return new Promise((resolve,reject)=>{
    const dir=join(process.env.LOCALAPPDATA,'LiniaLab')
    const child=spawn(join(dir,'env','Scripts','python.exe'),['-I','-X','utf8',fileURLToPath(new URL('lab_bridge.py',import.meta.url))],
      {cwd:join(dir,'django-crm'),windowsHide:true,timeout:25000,stdio:['pipe','pipe','ignore']})
    let result=''
    child.stdout.on('data',x=>result+=x)
    child.on('error',reject)
    child.stdin.on('error',reject)
    child.once('close',code=>{
      try{
        const r=JSON.parse(result)
        if(code!==0||r.ticket!==ticket||!Number.isInteger(r.id))throw Error()
        resolve(r)
      }catch{reject(Error('CRM not ready'))}
    })
    child.stdin.end(JSON.stringify({ticket,name,summary,status}))
  })
}
