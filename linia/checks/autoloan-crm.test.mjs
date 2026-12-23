import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {parseGuide,saveLocalCard} from '../public/autoloan.mjs'
import {parseDemoDb,startCrmCall,handleCrmTurn,crmCardFor,recordSave} from '../public/autoloan-crm.mjs'
const read=name=>readFileSync(new URL('../public/'+name,import.meta.url),'utf8')
const db=parseDemoDb(read('autoloan-db.json')),guide=parseGuide(read('autoloan-guide.json'))
test('database lookup, catalog read, explicit CRM update and saved local next action',()=>{
 const call=startCrmCall('DEMO-CRM-001',db,[])
 assert.match(call.turns[0].text,/Toyota Corolla/)
 assert.match(handleCrmTurn(call,'Расскажите про Kia K5',guide).text,/климат-контроль/)
 assert.equal(crmCardFor(call).currentCard.currentModel,'Toyota Corolla')
 assert.match(handleCrmTurn(call,'Теперь интересует Kia K5, автомат',guide).text,/Kia K5/)
 assert.match(handleCrmTurn(call,'Отметьте, что хочу посмотреть машину',guide).text,/Отметил/)
 handleCrmTurn(call,'Спасибо, до свидания',guide);recordSave(call)
 const card=crmCardFor(call,{finish:true})
 assert.equal(card.id,'DEMO-CRM-001');assert.equal(card.currentCard.viewedModel,'Toyota Corolla')
 assert.equal(card.currentCard.currentModel,'Kia K5')
 assert.ok(card.currentCard.preferences.includes('Автоматическая коробка передач'))
 assert.deepEqual(card.actionLog.map(a=>a.action),['CRM_LOOKUP','CRM_READ','CATALOG_LOOKUP','CRM_UPDATE','CRM_NEXT_ACTION','CRM_SAVE'])
 assert.match(card.nextAction,/реальная запись не назначена/)
 assert.equal(card.loanApplicationCreated,false);assert.equal(card.realContactScheduled,false)
 const journal=saveLocalCard([],card),second=startCrmCall('DEMO-CRM-001',db,journal)
 assert.equal(second.prior.currentModel,'Kia K5');assert.equal(second.prior.viewedModel,'Toyota Corolla')
 assert.equal(db.clients[0].currentModel,'Toyota Corolla')
})
test('new imported database row actually changes response; invalid personal data blocked',()=>{
 const modified=JSON.parse(read('autoloan-db.json'));modified.vehicles[1].equipment='Учебный навигатор'
 const d=parseDemoDb(JSON.stringify(modified)),c=startCrmCall('DEMO-CRM-001',d)
 assert.match(handleCrmTurn(c,'Расскажите про Kia K5',guide).text,/учебный навигатор/)
 assert.throws(()=>startCrmCall('DEMO-CRM-999',d),/нет/)
 modified.clients[0].name='person@example.com'
 assert.throws(()=>parseDemoDb(JSON.stringify(modified)),/Некорректная/)
})

test('consensus evaluates harmless paraphrases on isolated CRM state and rejects material alternative', async()=>{
 const {readOnlyConsensus}=await import('../public/autoloan-crm.mjs')
 const {startCall,parseGuide}=await import('../public/autoloan.mjs')
 const {readFileSync}=await import('node:fs')
 const guide=parseGuide(readFileSync(new URL('../public/autoloan-guide.json',import.meta.url),'utf8'))
 const call=startCall();const before=JSON.stringify(call)
 assert.equal(readOnlyConsensus(call,'скажите кто вы','вы кто',guide),true)
 assert.equal(readOnlyConsensus(call,'кто это','не звоните мне',guide),false)
 assert.equal(readOnlyConsensus(call,'теперь интересует Kia K5','теперь интересует Toyota Corolla',guide),false)
 assert.equal(JSON.stringify(call),before)
})
