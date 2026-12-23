// Exercise actual UI entry (with fake DOM/network); no capture before local
// preparation succeeds. No browser, microphone or actual model is used.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'

const tick=()=>new Promise(r=>setImmediate(r))
async function wait(f){for(let i=0;i<30;i++){if(f())return;await tick()}throw Error('condition not reached')}
const from=(name)=>readFileSync(new URL('../public/'+name,import.meta.url),'utf8')
function element(){
 return {value:'',children:[],textContent:'',hidden:false,disabled:false,attrs:{},
  append(...items){this.children.push(...items);if(!this.value&&items[0]?.value)this.value=items[0].value},replaceChildren(){this.children=[]},
  addEventListener(event,fn){this[event]=fn},getAttribute(key){return this.attrs[key]??null},
  setAttribute(key,value){this.attrs[key]=value},removeAttribute(key){delete this.attrs[key]},pause(){},load(){},focus(){}
 }
}

test('actual app start prepares only after explicit click and cancel cannot open mic',async t=>{
 const globals=Object.fromEntries(['document','window','navigator','localStorage','fetch','AudioContext'].map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)]))
 t.after(()=>{for(const [k,d] of Object.entries(globals)){if(d)Object.defineProperty(globalThis,k,d);else delete globalThis[k]}})
 const elements=new Map(),$=id=>{if(!elements.has(id))elements.set(id,element());return elements.get(id)}
 const assign=(name,value)=>Object.defineProperty(globalThis,name,{value,configurable:true,writable:true})
 assign('document',{getElementById:$,createElement:()=>element()})
 assign('window',{addEventListener(){}})
 assign('localStorage',{getItem:()=>null,setItem(){}})
 let mic=0,localStreams=[]
 assign('navigator',{mediaDevices:{getUserMedia:async()=>{
  const track={stop(){this.stopped=true}},stream={getTracks:()=>[track]};localStreams.push(track);mic++;return stream
 }}})
 assign('AudioContext',class{
  constructor(){this.sampleRate=16000;this.state='running'}
  resume(){return Promise.resolve()}
  close(){this.state='closed';return Promise.resolve()}
  get destination(){return {}}
  createMediaStreamSource(){return {connect(){},disconnect(){}}}
  createScriptProcessor(){return {connect(){},disconnect(){}}}
  createGain(){return {gain:{value:1},connect(){}}}
 })
 const prepares=[]
 assign('fetch',async(url,options)=>{
  if(url==='/live-status')return {json:async()=>({asr:true,tts:true})}
  if(url==='/autoloan-guide.json'||url==='/autoloan-db.json')return {ok:true,text:async()=>from(url.slice(1))}
  if(url==='/audio-report.json'||url==='/compact-meta.json')return {ok:true,json:async()=>JSON.parse(from(url.slice(1)))}
  if(url==='/live-prepare'){
   assert.equal(options.method,'POST');assert.equal(options.body.byteLength,0)
   return new Promise(resolve=>prepares.push(resolve))
  }
  throw Error('unexpected '+url)
 })
 await import('../public/autoloan-ui.mjs?actual-entry-test')
 await wait(()=>$('guideStatus').textContent.includes('пунктов')&&$('dbStatus').textContent.includes('клиентов'))
 assert.equal(prepares.length,0);assert.equal(mic,0)
 $('micButton').click();await wait(()=>prepares.length===1)
 assert.equal(mic,0);assert.match($('micStatus').textContent,/Микрофон выключен/)
 $('micButton').click() // User presses Stop during preparation.
 prepares[0]({ok:true,json:async()=>({prepared:true})});await tick();await tick()
 assert.equal(mic,0);assert.equal($('micButton').textContent,'Начать разговор')
 $('micButton').click();await wait(()=>prepares.length===2);assert.equal(mic,0)
 prepares[1]({ok:true,json:async()=>({prepared:true})});await wait(()=>mic===1)
 $('micButton').click();await wait(()=>localStreams[0].stopped)
 assert.equal(mic,1)
})
