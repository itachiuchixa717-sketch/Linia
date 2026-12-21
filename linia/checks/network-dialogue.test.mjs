import test from 'node:test'
import assert from 'node:assert/strict'
import { networkContext, planNetworkTurn } from '../network-dialogue.mjs'
const history = (...texts) => texts.map(text => ({user:true,text}))

test('compares access paths before blaming a device and then checks scope on a shared network', () => {
  const opening = 'Веб-страница не загружается на ноутбуке, но на смартфоне работает.'
  const mobile = 'Смартфон пока использует сотовый интернет.'
  const after = 'Переключил его на тот же wi fi. Страница опять не грузится.'
  assert.equal(planNetworkTurn(opening).network.intent, 'which-network')
  assert.equal(planNetworkTurn(mobile,history(opening)).network.intent, 'compare-on-wifi')
  const plan=planNetworkTurn(after,history(opening,mobile))
  assert.equal(plan.network.intent, 'other-sites')
  assert.equal(plan.network.facts.devices.phone.network, 'wifi')
  assert.equal(plan.network.facts.devices.laptop.network, 'wifi')
  assert.ok(plan.network.facts.observations.find(x=>x.device==='phone'&&x.network==='mobile'&&x.result==='works'))
  assert.match(plan.answer,/другие сайты/iu)
  assert.doesNotMatch(plan.answer,/роутер|провайдер|точно/iu)
  assert.equal(plan.status,undefined)
})

test('asks about the exact error after other sites are reported working', () => {
  const before=history('Сайт не открывается на ноутбуке, на телефоне работает.',
    'На телефоне 4G.', 'Переключил на тот же вайфай, теперь и на телефоне сайт недоступен.')
  const future=planNetworkTurn('Остальные страницы открываются на телефоне.',before)
  assert.equal(future.network.intent,'site-error')
  assert.match(future.answer,/показывает/iu)
})

test('uses browser-specific evidence without repeating a completed cache check', () => {
  const before=history('Портал не грузится на компьютере, а на планшете доступен.',
    'Оба на одной вай фай сети. С другим браузером тоже работает.')
  const plan=planNetworkTurn('Куки уже чистил: не помогло.',before)
  assert.equal(plan.network.intent,'browser-isolation')
  assert.equal(plan.network.facts.cacheTried,true)
  assert.doesNotMatch(plan.answer,/куки|кеш|кэш|роутер/iu)
})

test('does not re-use an old Wi-Fi outcome after a network change with no result', () => {
  const before=history('На ноутбуке через домашнюю сеть сайт не открывается.',
      'На телефоне на мобильном интернете сайт грузится.',
      'Подключил телефон к тому же Wi-Fi. Сайт теперь не открывается.')
  const plan=planNetworkTurn('Переключил телефон на офисный Wi-Fi.',before)
  assert.equal(plan.network.intent,'confirm-current')
  assert.equal(plan.network.net,'office-wifi')
  assert.equal(plan.network.facts.observations.some(x=>x.network==='office-wifi'),false)
})

test('revisions replace an earlier confirmed observation rather than confirming success', () => {
  const before=history('Сайт на ноутбуке не открывается, зато на телефоне все нормально.',
      'На телефоне был сотовый интернет.')
  const d=networkContext('Поправлюсь: через мобильные данные на телефоне он тоже не открывается.',before)
  assert.equal(d.observations.find(x=>x.device==='phone'&&x.network==='mobile').result,'fails')
  assert.equal(d.observations.filter(x=>x.device==='phone'&&x.network==='mobile').length,1)
  assert.equal(planNetworkTurn('Нет, я перепутал.',before).network.intent,'clarify-correction')
})

test('does not treat uncertain history, operator text, or unrelated topics as facts', () => {
  const before=history('Сайт на ноутбуке не открывается, а на телефоне открывается.', 'На телефоне LTE.')
  const turns=[...before,{user:true,uncertain:true,text:'На Wi-Fi всё не работает.'},
    {route:'Уточнение',text:'Телефон уже в той же сети.'}]
  const n=networkContext('Не проверял другие сайты.',turns)
  assert.equal(n.devices.phone.network,'mobile')
  assert.deepEqual(n.otherSites,{})
  assert.equal(planNetworkTurn('У меня теперь другая проблема, потерял отчёт.',turns),null)
  assert.equal(planNetworkTurn('Как восстановить доступ?',[]),null)
})
