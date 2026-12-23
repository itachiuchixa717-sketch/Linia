import test from 'node:test'
import assert from 'node:assert/strict'
import {planBrowserTurn,supportExamples,classifyTicket,browserTicketSummary} from '../public/engine.mjs'

test('browser text support follows a changed network without guessing a solved problem',()=>{
  const turns=[]
  const examples=[
    ['Веб-страница не загружается на ноутбуке, но на смартфоне работает.','which-network'],
    ['Смартфон пока использует сотовый интернет.','compare-on-wifi'],
    ['Переключил его на тот же Wi-Fi. Страница опять не грузится.','other-sites'],
    ['Остальные страницы открываются на телефоне.','site-error']
  ]
  for(const [text,intent] of examples){
    const p=planBrowserTurn(text,supportExamples,turns,null,{support:true})
    assert.equal(p.network?.intent,intent)
    assert.equal(p.status,undefined)
    turns.push({user:true,text}, {...p,text:p.answer})
  }
  assert.equal(classifyTicket(turns,'Успех'),'В работе')
})
test('browser text support asks when details are withdrawn and does not close an uncertain ticket',()=>{
  const history=['На ноутбуке сайт не открывается через домашний Wi-Fi.','Другие сайты на домашнем Wi-Fi открываются.'].map(text=>({user:true,text}))
  assert.equal(planBrowserTurn('Точнее, остальные страницы я не проверял.',supportExamples,history,null,{support:true}).network.intent,'clarify-correction')
  const unclear=planBrowserTurn('В офисной сети что-то показывает.',supportExamples,[],{uncertain:true},{support:true})
  assert.equal(unclear.connection,true)
  assert.equal(unclear.status,undefined)
  const callControl=planBrowserTurn('Не звоните',supportExamples,history,null,{support:true})
  assert.equal(callControl.doNotCall,true)
})
test('private-window report remains an unresolved browser-specific issue',()=>{
  const history=['На ноутбуке сайт не открывается через домашний Wi-Fi.','Другие сайты в этой сети открываются.'].map(text=>({user:true,text}))
  const p=planBrowserTurn('Сайт работает только в приватном окне.',supportExamples,history,null,{support:true})
  assert.equal(p.network?.intent,'private-window-followup')
  assert.match(p.answer,/обычном окне/)
  assert.equal(p.status,undefined)
})
test('non-support mode does not silently change its ordinary planner',()=>{
  const p=planBrowserTurn('На ноутбуке сайт не открывается.',[],[],null)
  assert.equal(p.network,undefined)
  assert.equal(planBrowserTurn('Как проверить статус заявки?',supportExamples,[],null,{support:true}).route,'Библиотека')
})

test('card summary contains current observations and actual next step, not withdrawn claims',()=>{
  const turns=[]
  const submit=text=>{
    const p=planBrowserTurn(text,supportExamples,turns,null,{support:true})
    turns.push({user:true,text},{...p,text:p.answer})
    return browserTicketSummary(turns,{support:true})
  }
  submit('На ноутбуке сайт не открывается через домашний Wi-Fi.')
  const before=submit('Другие сайты на домашнем Wi-Fi открываются.')
  assert.match(before,/Другие сайты \(Wi-Fi\): открываются/)
  const pending=submit('Точнее, остальные страницы я не проверял.')
  assert.match(pending,/требуют подтверждения/)
  assert.doesNotMatch(pending,/Другие сайты \(Wi-Fi\): открываются/)
  const after=submit('На ноутбуке сайт по-прежнему не открывается.')
  assert.match(after,/Ноутбук \(Wi-Fi\): сайт не открывается/)
  assert.doesNotMatch(after,/Другие сайты \(Wi-Fi\): открываются/)
  assert.match(after,/Следующий вопрос: Другие сайты/)
  assert.equal(turns.filter(t=>t.user).length,4)
  assert.match(browserTicketSummary(turns),/Точнее, остальные страницы я не проверял/)
})
