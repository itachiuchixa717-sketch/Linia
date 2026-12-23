import test from 'node:test'
import assert from 'node:assert/strict'
import {wireVoicePrepare} from '../public/live-mic.mjs'
test('prepare only on explicit click, no audio, nonblocking and no duplicated request',async()=>{
 let click,requests=0,release
 const button={disabled:false,addEventListener:(event,fn)=>{assert.equal(event,'click');click=fn}}
 const status={textContent:''}
 wireVoicePrepare({button,status,request:async(url,options)=>{
  requests++;assert.equal(url,'/live-prepare');assert.equal(options.method,'POST')
  assert.equal(options.body.byteLength,0)
  return await new Promise(resolve=>{release=resolve})
 }})
 assert.equal(requests,0)
 const pending=click()
 assert.equal(button.disabled,true);assert.match(status.textContent,/продолжать текстом/)
 await click();assert.equal(requests,1)
 release({ok:true,json:async()=>({prepared:true})});await pending
 assert.equal(button.disabled,false);assert.match(status.textContent,/Голос подготовлен/)
})
test('unavailable service reports fallback and enables retry',async()=>{
 let click
 const button={disabled:false,addEventListener:(_,fn)=>{click=fn}},status={}
 wireVoicePrepare({button,status,request:async()=>({ok:false})})
 await click();assert.equal(button.disabled,false);assert.match(status.textContent,/продолжить текстом/)
})
