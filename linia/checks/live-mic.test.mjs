import test from 'node:test'
import assert from 'node:assert/strict'
import {resamplePCM} from '../public/live-mic.mjs'
test('converts bounded 48 kHz mono to 16 kHz PCM and clips extremes',()=>{
  const pcm=resamplePCM([Float32Array.from([-2,-2,-2,1,1,1,.5,.5,.5])],48000)
  assert.deepEqual([...pcm],[-32768,32767,16384])
  assert.equal(resamplePCM([new Float32Array(48000*13)],48000).length,16000*12)
})

import {splitReplySpeech,prepareReplySpeech} from '../public/live-mic.mjs'
test('splits natural long responses conservatively and preserves all text',()=>{
 const first='Здравствуйте, я виртуальный оператор компании.'
 const rest='Вы недавно интересовались автомобилем на нашем сайте.'
 assert.deepEqual(splitReplySpeech(first+' '+rest),[first,rest])
 const unsplit='Сумма кредита составляет примерно 2,5 млн. рублей, точные условия зависят от решения банка.'
 assert.deepEqual(splitReplySpeech(unsplit),[unsplit])
 const greeting='Здравствуйте! Чем я могу помочь вам сегодня с выбором подходящей машины?'
 assert.deepEqual(splitReplySpeech(greeting),[greeting])
})
test('first audio is usable before the remainder resolves; inference stays sequential',async()=>{
 const reply='Я виртуальный оператор нашей компании. Вы недавно интересовались автомобилем на нашем сайте.'
 let completion, calls=[]
 const result=await prepareReplySpeech(reply,text=>{
   calls.push(text)
   if(calls.length===1)return Promise.resolve('first-wave')
   return new Promise(resolve=>{completion=resolve})
 })
 assert.equal(result.audio,'first-wave')
 assert.equal(calls.length,2)
 let done=false
 result.next.then(()=>{done=true})
 await Promise.resolve()
 assert.equal(done,false)
 completion('second-wave')
 assert.deepEqual(await result.next,{audio:'second-wave'})
})
test('stale conversation never starts a second request',async()=>{
 const reply='Я виртуальный оператор нашей компании. Вы недавно интересовались автомобилем на нашем сайте.'
 let calls=0
 const result=await prepareReplySpeech(reply,async()=>{calls++;return 'wave'},()=>false)
 assert.equal(calls,1)
 assert.equal(result.next,null)
})
