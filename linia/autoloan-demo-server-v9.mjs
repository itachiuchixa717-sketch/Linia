// Static-only training demo. No telephony or real CRM.
import {createServer} from 'node:http'
import {createLiveSpeech} from './live-speech.mjs'
import {createSemanticHandler} from './autoloan-local-fallback.mjs'
import {join} from 'node:path'
import {readFile} from 'node:fs/promises'
const host='127.0.0.1:4188',origin='http://'+host
const speech=createLiveSpeech({origin,streaming:true,lab:process.env.LINIA_LIVE_LAB||join(process.env.LOCALAPPDATA||'','LiniaLab')})
const semantic=createSemanticHandler({origin})
const files={
 '/':['autoloan.html','text/html'], '/autoloan':['autoloan.html','text/html'],
 '/style.css':['style.css','text/css'], '/autoloan.mjs':['autoloan.mjs','text/javascript'],
 '/autoloan-ui.mjs':['autoloan-ui.mjs','text/javascript'], '/autoloan-cases.mjs':['autoloan-cases.mjs','text/javascript'],
 '/autoloan-db.json':['autoloan-db.json','application/json'],
 '/live-endpoint.mjs':['live-endpoint.mjs','text/javascript'],
 '/live-mic.mjs':['live-mic.mjs','text/javascript'],
 '/autoloan-crm.mjs':['autoloan-crm.mjs','text/javascript'],
 '/autoloan-semantic-turn.mjs':['autoloan-semantic-turn.mjs','text/javascript'],
 '/autoloan-guide.json':['autoloan-guide.json','application/json'],
 '/audio-report.json':['audio-report.json','application/json'],
 '/compact-meta.json':['compact-meta.json','application/json'],
 '/LINIA-AUTOLOAN-CALL-01.mp3':['LINIA-AUTOLOAN-CALL-01.mp3','audio/mpeg'],
 '/LINIA-AUTOLOAN-CALL-02.mp3':['LINIA-AUTOLOAN-CALL-02.mp3','audio/mpeg'],
 '/LINIA-AUTOLOAN-CALL-03.mp3':['LINIA-AUTOLOAN-CALL-03.mp3','audio/mpeg'],
 '/LINIA-AUTOLOAN-CALL-01.wav':['LINIA-AUTOLOAN-CALL-01.wav','audio/wav'],
 '/LINIA-AUTOLOAN-CALL-02.wav':['LINIA-AUTOLOAN-CALL-02.wav','audio/wav'],
 '/LINIA-AUTOLOAN-CALL-03.wav':['LINIA-AUTOLOAN-CALL-03.wav','audio/wav']
}
const server=createServer(async(req,res)=>{
 res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff')
 res.setHeader('X-Linia-Training-Demo','autoloan-v9-4188')
 res.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'self'; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'")
 if(req.headers.host!==host||req.headers.origin&&req.headers.origin!==origin){res.writeHead(403);return res.end()}
 if(await semantic.handle(req,res))return
 if(await speech.handle(req,res))return
 if(!['GET','HEAD'].includes(req.method)||!Object.hasOwn(files,req.url)){res.writeHead(404);return res.end()}
 try{
 const [file,mime]=files[req.url],body=await readFile(new URL('public/'+file,import.meta.url))
 res.setHeader('Content-Type',mime.startsWith('audio/')?mime:mime+'; charset=utf-8')
 if(mime.startsWith('audio/')){
 res.setHeader('Accept-Ranges','bytes')
 const range=req.headers.range
 if(range){
 const m=/^bytes=(\d+)-(\d*)$/.exec(range)
 const start=m?Number(m[1]):-1,end=m&&m[2]?Math.min(Number(m[2]),body.length-1):body.length-1
 if(start<0||start>=body.length||end<start){res.writeHead(416,{'Content-Range':'bytes */'+body.length});return res.end()}
 res.writeHead(206,{'Content-Range':'bytes '+start+'-'+end+'/'+body.length,'Content-Length':end-start+1});return res.end(req.method==='HEAD'?undefined:body.subarray(start,end+1))
 }
 }
 res.writeHead(200,{'Content-Length':body.length});res.end(req.method==='HEAD'?undefined:body)
 }catch{res.writeHead(404);res.end()}
})
server.on('close',()=>{semantic.close();speech.close()})
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>{semantic.close();speech.close();server.close()})
server.on('error',e=>{console.error(e.message);process.exitCode=1})
server.listen(4188,'127.0.0.1',()=>console.log('Linia training app: '+origin+'/autoloan'))
