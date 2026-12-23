import test from 'node:test'
import assert from 'node:assert/strict'
import { networkContext, planNetworkTurn } from '../network-dialogue.mjs'

test('Поправка клиента после смены сети не должна превращать отказ в успех', () => {
  const history = [
    'На ноутбуке по домашнему вайфаю портал не открывается.',
    'Со смартфона через LTE портал открылся.',
    'Переключил смартфон на домашний вайфай. Портал открылся.'
  ].map(text => ({ role: 'client', text }))
  const correction = 'Поправлюсь, на смартфоне по домашнему вайфаю портал так и не загрузился.'
  const facts = networkContext(correction, history)
  const plan = planNetworkTurn(correction, history)
  assert.equal(plan?.network?.intent, 'other-sites')
  const results = (device, network) => facts.observations
    .filter(x => x.device === device && x.network === network)
    .map(x => x.result)
  assert.deepEqual({
    laptopWifi: results('laptop', 'wifi'),
    phoneMobile: results('phone', 'mobile'),
    phoneWifi: results('phone', 'wifi'),
    currentPhoneNetwork: facts.devices.phone?.network
  }, {
    laptopWifi: ['fails'],
    phoneMobile: ['works'],
    phoneWifi: ['fails'],
    currentPhoneNetwork: 'wifi'
  })
})
