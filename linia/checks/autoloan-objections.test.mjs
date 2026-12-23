import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {parseGuide,startCall,handleTurn,cardFor,saveLocalCard} from '../public/autoloan.mjs'
import {parseDemoDb,startCrmCall,handleCrmTurn,crmCardFor,recordSave} from '../public/autoloan-crm.mjs'
const read=n=>readFileSync(new URL('../public/'+n,import.meta.url),'utf8')
const guide=parseGuide(read('autoloan-guide.json')),db=parseDemoDb(read('autoloan-db.json'))
test('late call objection, ask first, then explicit reschedule; preference persists without real contact',()=>{
 const call=startCrmCall('DEMO-CRM-001',db),before=crmCardFor(call)
 const answer=handleCrmTurn(call,'Добрый вечер, почему вы мне так поздно звоните?',guide)
 assert.match(answer.text,/Извините/);assert.match(answer.text,/Toyota Corolla/);assert.match(answer.text,/удобно/)
 assert.deepEqual(crmCardFor(call),before)
 const next=handleCrmTurn(call,'Завтра вечером после 18:30',guide)
 assert.match(next.text,/завтра вечером после 18:30/);assert.equal(call.ended,true)
 recordSave(call);const c=crmCardFor(call,{finish:true})
 assert.equal(c.contactPreference,'Удобное время: завтра вечером после 18:30')
 assert.equal(c.realContactScheduled,false);assert.match(c.nextAction,/реальный звонок не назначен/)
 assert.ok(c.actionLog.some(x=>x.action==='CRM_CONTACT_PREFERENCE'))
 assert.equal(saveLocalCard([],c)[0].id,'DEMO-CRM-001')
})
test('unseen busy and refusal variations avoid inventing a time or pushing another call',()=>{
 const c=startCall();assert.match(handleTurn(c,'Я сейчас на работе, не могу говорить',guide).text,/Извините/)
 assert.equal(cardFor(c).contactPreference,undefined)
 assert.match(handleTurn(c,'Мне неинтересно, не звоните больше',guide).text,/не беспокою/)
 assert.equal(c.ended,true);assert.equal(cardFor(c).realContactScheduled,false)
 const c2=startCall();assert.match(handleTurn(c2,'Мне это не нужно',guide).text,/не буду отвлекать/i);assert.equal(c2.ended,true)
})
test('identity uses actual browsing record, inbound welcome asks needs; explicit time variants',()=>{
 const call=startCrmCall('DEMO-CRM-002',db),r=handleCrmTurn(call,'Кто вы и зачем вы звоните?',guide)
 assert.match(r.text,/АвтоЛиния/);assert.match(r.text,/Lada Vesta/);assert.doesNotMatch(r.text,/Toyota Corolla/)
 assert.match(handleCrmTurn(call,'Перезвоните в пятницу утром',guide).text,/в пятницу утром/)
 assert.equal(crmCardFor(call).contactPreference,'Удобное время: в пятницу утром')
 assert.match(handleTurn(startCall(),'Откуда звоните?',guide).text,/какой автомобиль/)
 assert.equal(guide.length,23)
})
