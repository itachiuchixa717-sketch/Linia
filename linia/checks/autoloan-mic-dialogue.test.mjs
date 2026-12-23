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

test('introduction name is answered naturally and not stored as CRM fact',()=>{
 const call=startCall(),before=cardFor(call)
 const r=resolveRecognition({text:'алло здравствуйте меня зовут Андрей',alternate:'здравствуйте меня зовут андрей',uncertain:true})
 assert.equal(r.kind,'accepted')
 assert.equal(handleTurn(call,r.text,parseGuide(read('autoloan-guide.json'))).text,'Здравствуйте, Андрей! Я голосовой помощник «Линии». Чем могу помочь?')
 assert.deepEqual(cardFor(call),before)
 assert.doesNotMatch(JSON.stringify(cardFor(call)),/Андрей/)
 assert.match(read('autoloan-ui.mjs'),/beforeStart:/)
 assert.match(read('live-mic.mjs'),/Воспроизвести ответ/)
})

test('identity and call purpose handled in context instead of generic fallback',()=>{
 const guide=parseGuide(read('autoloan-guide.json')),call=startCall('DEMO-CRM-001','Клиент А',{viewedModel:'Toyota Corolla',currentModel:'Toyota Corolla',history:[],preferences:[]})
 const before=cardFor(call)
 const answer=handleTurn(call,'говорю здравствуйте вы кто почему мне звоните',guide)
 assert.match(answer.text,/виртуальный консультант/)
 assert.match(answer.text,/Toyota Corolla/)
 assert.match(answer.text,/АвтоЛиния/)
 assert.deepEqual(cardFor(call),before)
 assert.match(handleTurn(startCall(),'кто говорит',guide).text,/с чем вам помочь/)
 assert.match(handleTurn(call,'не звоните мне больше',guide).text,/не беспокою/)
 assert.equal(call.ended,true)
})

test('uncertain identity question replies directly for small-talk paraphrases and polite fillers',()=>{
 const guide=parseGuide(read('autoloan-guide.json'))
 for(const [text,alternate] of [['извините кто это','простите кто звонит'],['кто это',''],['подскажите кто вы','скажите с кем я говорю'],['это кто','кто это']]){
  const r=resolveRecognition({text,alternate,uncertain:true});assert.equal(r.kind,'accepted',text)
  const call=startCall(),before=cardFor(call)
  assert.match(handleTurn(call,r.text,guide).text,/виртуальный консультант/)
  assert.deepEqual(cardFor(call),before)
 }
 for(const [text,alternate] of [['извините кто это','больше не звоните'],['кто это','теперь интересует Kia K5'],['кто это','в пятницу после шести']])assert.equal(resolveRecognition({text,alternate,uncertain:true}).kind,'clarify')
})

test('user reported identity and general shopping interest are conversational not referrals',async()=>{
 const {startCrmCall,parseDemoDb,handleCrmTurn}=await import('../public/autoloan-crm.mjs')
 const g=parseGuide(read('autoloan-guide.json')),db=parseDemoDb(read('autoloan-db.json')),c=startCrmCall(db.clients[0].id,db)
 const before=JSON.stringify(c.interest)
 for(const q of ['извините кто мне звонит','а кто сейчас со мной разговаривает','представьтесь пожалуйста','что за компания','интересует машина','я ищу автомобиль','да интересует','какие модели можете предложить']){
  const r=handleCrmTurn(c,q,g);assert.equal(r.escalated,false,q);assert.doesNotMatch(r.text,/Уточню этот вопрос у специалиста/)
 }
 assert.equal(JSON.stringify(c.interest),before)
 for(const q of ['если я не подписал договор можно изменить сумму','мне не интересует машина','перезвоните завтра','интересует кредит'])assert.notEqual((await import('../public/autoloan.mjs')).contactIntent(q),'interest')
})

test('greeting sequences are recognized as ordinary greetings, not a FAQ miss',()=>{
 const g=parseGuide(read('autoloan-guide.json'))
 for(const q of ['алло здравствуйте','добрый вечер здравствуйте','алло добрый день','ну да здрасьте','здравствуйте приветствую']){
  const c=startCall();let r=handleTurn(c,q,g);assert.equal(r.escalated,false);assert.match(r.text,/Здравствуйте/)
 }
 assert.equal(resolveRecognition({text:'алло здравствуйте',alternate:'добрый день',uncertain:true}).kind,'accepted')
 assert.equal(resolveRecognition({text:'алло здравствуйте',alternate:'не звоните мне',uncertain:true}).kind,'clarify')
})
