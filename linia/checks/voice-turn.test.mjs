import {test} from 'node:test'
import assert from 'node:assert/strict'
import {speechHold,earlySpeech} from '../phone.mjs'

test('Короткий шум пропускается, 60 мс голоса дают только временную паузу',()=>{
  const h=speechHold(), loud=Buffer.alloc(320), silence=Buffer.alloc(320)
  for(let i=0;i<320;i+=2)loud.writeInt16LE(i%4?1200:-1200,i)
  h.feed(loud,20,true)
  h.feed(silence,40,true)
  assert.equal(h.held(40),false)
  h.feed(loud,60,true)
  h.feed(loud,80,true)
  assert.equal(h.held(80),false)
  h.feed(loud.subarray(0,120),90,true)
  h.feed(loud.subarray(120),100,true)
  assert.equal(h.held(100),true)
  h.feed(Buffer.concat(Array(12).fill(loud)),340,true)
  assert.equal(h.held(340),false)
  h.feed(Buffer.alloc(3200),540,true)
  h.feed(Buffer.concat([loud,loud,loud]),600,true)
  assert.equal(h.held(600),true)
  h.release()
  assert.equal(h.held(601),false)
})

test('Черновик доступен только при совпадении и уверенном финале',async()=>{
  let renders=0
  const p=earlySpeech(async text=>{renders++;return Buffer.from(text)})
  const text='портал загрузился'
  for(const [final,uncertain] of [['портал не загрузился',false],[text,true],[text,false]]){
    for(let i=0;i<3;i++)p.observe(text,()=> 'Давайте проверим.')
    const result=p.finish({final:true,text:final,uncertain})
    if(uncertain||text!==final)assert.equal(result,null)
    else assert.equal((await result.audio).toString(),'Давайте проверим.')
  }
  assert.equal(renders,3)
})
