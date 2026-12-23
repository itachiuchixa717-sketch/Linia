// Isolated static-only auto-loan demo, deliberately no production API,
// no phone / CRM bridge, no model initialization or file uploads.
import {createServer} from 'node:http'
import {readFile} from 'node:fs/promises'
import {spawn} from 'node:child_process'
const host='127.0.0.1:4180'
const origin='http://'+host
const files={
  '/':['autoloan.html','text/html'],
  '/autoloan':['autoloan.html','text/html'],
  '/style.css':['style.css','text/css'],
  '/autoloan.mjs':['autoloan.mjs','text/javascript'],
  '/autoloan-ui.mjs':['autoloan-ui.mjs','text/javascript'],
  '/autoloan-cases.mjs':['autoloan-cases.mjs','text/javascript'],
  '/autoloan-guide.json':['autoloan-guide.json','application/json']
}
const server=createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store')
  res.setHeader('X-Content-Type-Options','nosniff')
  res.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'self'; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'")
  if(req.headers.host!==host||req.headers.origin&&req.headers.origin!==origin){res.writeHead(403);return res.end()}
  if(req.method!=='GET'||!Object.hasOwn(files,req.url)){res.writeHead(404);return res.end()}
  try{
    const [file,mime]=files[req.url],body=await readFile(new URL('public/'+file,import.meta.url))
    res.writeHead(200,{'Content-Type':mime+'; charset=utf-8'});res.end(body)
  }catch{res.writeHead(404);res.end()}
})
server.on('error',e=>{console.error(e.message);process.exitCode=1})
server.listen(4180,'127.0.0.1',()=>{
  console.log('Linia auto-loan simulation: '+origin+'/autoloan   Ctrl+C to stop')
  if(process.argv.includes('--open')&&process.platform==='win32')spawn('explorer.exe',[origin+'/autoloan'],{windowsHide:true})
})
