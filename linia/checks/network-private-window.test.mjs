import test from 'node:test'
import assert from 'node:assert/strict'
import {planNetworkTurn} from '../network-dialogue.mjs'

test('private mode success is not a different browser or confirmation of a fix', () => {
  const prior = [
    {user:true, text:'На ноутбуке сайт не открывается через домашний Wi-Fi.'},
    {user:true, text:'Другие сайты в этой сети открываются.'}
  ]
  const text = 'Сайт работает только в приватном окне.'
  const plan = planNetworkTurn(text, prior)
  assert.equal(plan.network.intent, 'private-window-followup')
  assert.equal(plan.network.facts.browser.kind, 'private')
  assert.equal(plan.network.facts.browser.device, 'laptop')
  assert.equal(plan.network.facts.browser.result, 'works')
  assert.equal(plan.network.facts.observations.find(x=>x.device==='laptop').result, 'fails')
  assert.match(plan.answer,/обычном окне/iu)
  assert.doesNotMatch(plan.answer,/другом браузере|если открыть.*приватн|причин|точно|решен|закрыва/iu)
  assert.equal(plan.status,undefined)
  const after = planNetworkTurn('Расширения уже отключал, не помогло.', [...prior,{user:true,text}])
  assert.equal(after.network.intent,'private-window-error')
  assert.match(after.answer,/что именно показывает.*обычном окне/iu)
  assert.doesNotMatch(after.answer,/другом браузере|расширени|решен/iu)
  assert.equal(after.status,undefined)
})