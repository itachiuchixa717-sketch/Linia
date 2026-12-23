import test from 'node:test'
import assert from 'node:assert/strict'
import { planNetworkTurn } from '../network-dialogue.mjs'

const history = (...texts) => texts.map(text => ({user:true,text}))

test('withdraws earlier other-site observation without treating uncertainty as a new result', () => {
  const before = history('На ноутбуке сайт не открывается через домашний Wi-Fi.',
    'Другие сайты на домашнем Wi-Fi открываются.')
  const correction = 'Точнее, остальные страницы я не проверял.'
  assert.equal(planNetworkTurn('Портал не открывается.',before).network.intent,'site-error')
  const pending = planNetworkTurn(correction,before)
  assert.equal(pending.network.intent,'clarify-correction')
  assert.equal(pending.status,undefined)
  const after = [...before,{user:true,text:correction}]
  const reported = planNetworkTurn('На ноутбуке сайт по-прежнему не открывается.',after)
  assert.equal(reported.network.facts.otherSites.wifi,undefined)
  assert.equal(reported.network.intent,'other-sites')
  assert.equal(reported.status,undefined)
  const verified = planNetworkTurn('Другие сайты на домашнем Wi-Fi тоже не открываются.',after)
  assert.equal(verified.network.intent,'network-general')
  assert.equal(verified.status,undefined)
})
