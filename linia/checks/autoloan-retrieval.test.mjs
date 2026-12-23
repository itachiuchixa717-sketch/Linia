import {readFileSync} from 'node:fs'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {parseGuide,startCall,handleTurn,matchGuide} from '../public/autoloan.mjs'
const guide=parseGuide(readFileSync(new URL('../public/autoloan-guide.json',import.meta.url),'utf8'))
test('novel paraphrases answer strictly from existing public FAQ',()=>{
 for(const [text,expected] of [
 ['Машину можно брать у обычного человека, владельца?', 'FAQ-01'],
 ['Какие бумаги мне понадобятся после покупки?', 'FAQ-02'],
 ['До какого числа должен предоставить свидетельство?', 'FAQ-03'],
 ['Договор я еще не заключил, хочу поменять сумму', 'FAQ-04'],
 ['Если я внесу часть долга, ежемесячный платеж станет меньше?', 'FAQ-05'],
 ['Как рассчитаться со всей задолженностью раньше срока?', 'FAQ-06'],
 ['Обременение когда исчезнет после погашения долга?', 'FAQ-07']]){
  assert.equal(handleTurn(startCall(),text,guide).source,expected,text)
 }
})
test('follow-up pronouns retain prior grounded context',()=>{
 const c=startCall()
 assert.equal(handleTurn(c,'Какие бумаги понадобятся для залога?',guide).source,'FAQ-02')
 assert.equal(handleTurn(c,'А сколько времени на это?',guide).source,'FAQ-03')
 const d=startCall()
 assert.equal(handleTurn(d,'Если платить больше ежемесячного платежа?',guide).source,'FAQ-05')
 assert.equal(handleTurn(d,'А если потом целиком?',guide).source,'FAQ-06')
})
test('no invented conditions or opposite actions on negation and unsupported details',()=>{
 for(const q of ['Не хочу полностью закрывать кредит','После подписания изменю сумму до подписания','Какая процентная ставка если купить с рук?','Есть ли в наличии Kia K5 конкретного цвета?','Одобрят ли мне кредит у вас?','Kia K5 я не рассматриваю']){
  assert.equal(handleTurn(startCall(),q,guide).source,null,q)
 }
 assert.equal(matchGuide('Не полностью, частично погасить кредит',guide)?.id,'FAQ-05')
 assert.equal(matchGuide('Документы для залога или когда передать документы?',guide).ambiguity.length,2)
})
