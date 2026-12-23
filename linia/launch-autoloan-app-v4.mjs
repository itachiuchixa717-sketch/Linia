import {spawn} from 'node:child_process'
import {existsSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
const url='http://127.0.0.1:4183/autoloan'
async function ready(){
 try{const response=await fetch(url,{method:'HEAD',signal:AbortSignal.timeout(700)})
 if(response.headers.get('x-linia-training-demo')!=='autoloan-v4-4183')throw Error('Port 4183 is in use by another application; no service has been stopped.')
 return response.ok
 }catch(e){if(e.message.startsWith('Port 4183'))throw e;return false}
}
try{
 if(!await ready()){
 const p=spawn(process.execPath,[fileURLToPath(new URL('./autoloan-demo-server-v4.mjs',import.meta.url))],{windowsHide:true,detached:true,stdio:'ignore',env:{...process.env,LINIA_LIVE_LAB:process.env.LINIA_LIVE_LAB||join(process.env.LOCALAPPDATA||'','LiniaLab')}});p.unref()
 for(let n=0;n<30;n++){if(await ready())break;await new Promise(r=>setTimeout(r,200))}
 if(!await ready())throw Error('Demo server did not start.')
 }
 if(!process.argv.includes('--check-only')){
 const bases=[process.env.PROGRAMFILES,process.env['PROGRAMFILES(X86)'],process.env.LOCALAPPDATA].filter(Boolean)
 const candidates=bases.flatMap(base=>[base+'\\Google\\Chrome\\Application\\chrome.exe',base+'\\Microsoft\\Edge\\Application\\msedge.exe'])
 const browser=candidates.find(existsSync)
 const p=browser?spawn(browser,['--app='+url],{detached:true,stdio:'ignore'}):spawn('explorer.exe',[url],{detached:true,stdio:'ignore'})
 p.on('error',e=>console.error(e.message));p.unref()
 }
 console.log('Linia demo ready: '+url)
}catch(e){console.error(e.message);process.exitCode=1}
