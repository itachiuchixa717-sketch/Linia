import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {resolveRecognition} from '../public/live-mic.mjs'
import {parseGuide,startCall,handleTurn,cardFor} from '../public/autoloan.mjs'
const read=name=>readFileSync(new URL('../public/'+name,import.meta.url),'utf8')
test('reported equivalent greeting alternatives are accepted, answer without fact mutation',()=>{
 const r=resolveRecognition({text:'здравствуйте меня слышно',alternate:'алло здравствуйте меня слышно',uncertain:true})
 assert.deepEqual(r,{kind:'accepted',text:'алло здравствуйте меня слышно'})
 const call=startCall(),before=cardFor(call)
 assert.equal(handleTurn(call,r.text,parseGuide(read('autoloan-guide.json'))).text,'Да, вас хорошо слышно. Чем могу помочь?')
 const after=cardFor(call)
 assert.deepEqual(after,before)
})
test('material disagreement never auto-commits, asks nonmodal spoken repeat',()=>{
 for(const [text,alternate] of [['теперь интересует Kia K5','теперь интересует Toyota Corolla'],['я не подписал договор','я подписал договор'],['десять тысяч','сто тысяч'],['пятого декабря','шестого декабря']]){
  const r=resolveRecognition({text,alternate,uncertain:true})
  assert.equal(r.kind,'clarify');assert.match(r.reply,/Повторите/)
 }
 assert.equal(resolveRecognition({text:'заявка отклонена',uncertain:true}).kind,'clarify')
 assert.doesNotMatch(read('live-mic.mjs'),/window\.prompt\s*\(/)
})
