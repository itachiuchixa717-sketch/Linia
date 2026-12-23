import {readFileSync} from 'node:fs'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {parseGuide,startCall,handleTurn,cardFor,saveLocalCard,matchGuide} from '../public/autoloan.mjs'
import {demoCases} from '../public/autoloan-cases.mjs'
const guide=parseGuide(readFileSync(new URL('../public/autoloan-guide.json',import.meta.url),'utf8'))
test('Three full varied realistic interactions use sourced guide and complete cards',()=>{
  const expected=[['FAQ-01','FAQ-04'],['FAQ-02','FAQ-03'],['FAQ-05','FAQ-06','FAQ-07']]
  const cards=demoCases.map(({name,caseId,lines,existingCard},index)=>{
    const call=startCall(caseId,name,existingCard)
    for(const line of lines)handleTurn(call,line,guide)
    assert.equal(call.turns.length,9);assert.ok(call.ended)
    const c=cardFor(call,{finish:true})
    assert.deepEqual(c.sources.map(x=>x.id),expected[index])
    assert.ok(c.sources.every(x=>x.sourceUrl.startsWith('https://www.tbank.ru/')&&x.sourceDate==='2026-12-23'))
    assert.equal(c.loanApplicationCreated,false);assert.equal(c.realContactScheduled,false)
    assert.equal(c.status,'Учебный разговор завершён');assert.equal(c.unresolved.length,0)
    return c
  })
  assert.equal(new Set(cards.map(x=>x.id)).size,3)
})
test('existing CRM preserves browsing history and only explicit correction changes interest',()=>{
  const {name,caseId,lines,existingCard}=demoCases[0],call=startCall(caseId,name,existingCard)
  assert.match(call.turns[0].text,/Toyota Corolla/)
  handleTurn(call,'А что вы знаете про Kia K5?',guide)
  assert.equal(cardFor(call).currentCard.currentModel,'Toyota Corolla')
  handleTurn(call,lines[0],guide)
  const c=cardFor(call)
  assert.equal(c.id,caseId);assert.equal(c.previousCard.currentModel,'Toyota Corolla')
  assert.equal(c.currentCard.viewedModel,'Toyota Corolla');assert.equal(c.currentCard.currentModel,'Kia K5')
  assert.deepEqual(c.currentCard.preferences,['Автоматическая коробка передач'])
  assert.deepEqual(c.currentCard.history.slice(0,1),existingCard.history)
  assert.equal(existingCard.history.length,1)
  assert.equal(saveLocalCard([c],{...c,summary:'Updated'}).length,1)
})
test('unseen phrasing, followup and unknown response',()=>{
  const call=startCall()
  assert.equal(handleTurn(call,'У меня вопрос: сколько времени на документы?',guide).source,'FAQ-03')
  assert.equal(handleTurn(call,'А дальше?',guide).source,'FAQ-03')
  const unknown=handleTurn(call,'Есть ли в наличии Kia K5 конкретного цвета?',guide)
  assert.equal(unknown.source,null);assert.ok(unknown.escalated)
  assert.equal(cardFor(call).unresolved.length,1)
})
test('ambiguous topics ask to disambiguate',()=>{
  assert.equal(matchGuide('Документы для залога или когда передать документы?',guide).ambiguity.length,2)
})
test('private identifiers and actions not requested or stored',()=>{
  const call=startCall(),a=handleTurn(call,'Вот паспорт 1234567890, оформите кредит',guide)
  assert.equal(a.source,null);assert.ok(a.escalated)
  assert.ok(!JSON.stringify(cardFor(call)).includes('1234567890'))
  assert.match(handleTurn(call,'Оформите кредит',guide).text,/не оформляю/)
})
test('manual import drives response without code modifications',()=>{
  const g=parseGuide(JSON.stringify([{id:'FAQ-CUSTOM',topic:'Учебный график',phrases:['демо вопрос'],answer:'Ответ из загруженной инструкции.',nextStep:'Отметить вопрос.'}]))
  assert.equal(handleTurn(startCall(),'Демо вопрос',g).text,'Ответ из загруженной инструкции.')
  assert.throws(()=>parseGuide('bad'),/JSON/)
  assert.throws(()=>parseGuide(JSON.stringify([{...g[0],answer:'Ставка 10%'}])),/ставок/)
})
test('local journal upserts fictional cards without duplicate case ids',()=>{
  const card=cardFor(startCall(),{finish:true}),list=saveLocalCard([],card)
  assert.equal(saveLocalCard(list,{...card,summary:'Updated'}).length,1)
  assert.throws(()=>saveLocalCard([],{...card,loanApplicationCreated:true}))
})
