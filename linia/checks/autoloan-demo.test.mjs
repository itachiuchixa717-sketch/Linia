import {readFileSync} from 'node:fs'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {parseGuide,startCall,handleTurn,cardFor,saveLocalCard,matchGuide} from '../public/autoloan.mjs'
import {demoCases} from '../public/autoloan-cases.mjs'
const guide=parseGuide(readFileSync(new URL('../public/autoloan-guide.json',import.meta.url),'utf8'))
test('Three full varying synthetic input sequences use the guide and produce CRM cards',()=>{
  const expected=[['FAQ-01','FAQ-05'],['FAQ-02','FAQ-06'],['FAQ-03','FAQ-04']]
  const cards=demoCases.map(({name,caseId,lines},index)=>{
    const call=startCall(caseId,name)
    for(const line of lines)handleTurn(call,line,guide)
    assert.equal(call.turns.length,9)
    assert.ok(call.ended)
    const c=cardFor(call,{finish:true})
    assert.deepEqual(c.sources.map(x=>x.id),expected[index])
    assert.equal(c.loanApplicationCreated,false);assert.equal(c.realContactScheduled,false)
    assert.equal(c.status,'Требуется сотрудник')
    return c
  })
  assert.equal(cards[2].unresolved.length,1)
  assert.equal(new Set(cards.map(x=>x.id)).size,3)
})
test('unseen phrasing, followup and unknown response',()=>{
  const call=startCall()
  assert.equal(handleTurn(call,'У меня вопрос: где находится индивидуальный график платежей?',guide).source,'FAQ-03')
  assert.equal(handleTurn(call,'А дальше?',guide).source,'FAQ-03')
  const unknown=handleTurn(call,'Хочу обменять колёса на шины зимой',guide)
  assert.equal(unknown.source,null);assert.ok(unknown.escalated)
  assert.equal(cardFor(call).unresolved.length,1)
})
test('ambiguous topics ask to disambiguate',()=>{
  assert.deepEqual(matchGuide('Какие документы нужны и как узнать статус заявки?',guide).ambiguity,['Документы и начало рассмотрения','Проверка статуса заявки'])
})
test('private identifiers and actions not requested or stored',()=>{
  const call=startCall()
  const a=handleTurn(call,'Вот паспорт 1234567890, оформите кредит',guide)
  assert.equal(a.source,null)
  assert.ok(a.escalated)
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
  const card=cardFor(startCall(),{finish:true})
  const list=saveLocalCard([],card)
  assert.equal(saveLocalCard(list,{...card,summary:'Updated'}).length,1)
  assert.equal(saveLocalCard(list,{...card,summary:'Updated'})[0].summary,'Updated')
  assert.throws(()=>saveLocalCard([],{...card,loanApplicationCreated:true}))
})
