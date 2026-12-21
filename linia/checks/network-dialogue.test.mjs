import test from 'node:test'
import assert from 'node:assert/strict'
import {clarifyUncertainNetwork} from '../network-dialogue.mjs'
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


test('uncertain Wi-Fi report asks a neutral targeted question without inventing scope or cause',()=>{
  const result=clarifyUncertainNetwork('В офисной беспроводной сети что-то показывает, но начало фразы не слышно.', {uncertain:true})
  assert.equal(result.connection,true)
  assert.match(result.answer,/что именно происходит.*какой сети/iu)
  assert.doesNotMatch(result.answer,/роутер|провайдер|офисн|сайт|устранен|подтвержден/iu)
  assert.equal(result.status,undefined)
})

test('vague, unrelated and unconfirmed subject stays out of the network clarification',()=>{
  assert.equal(clarifyUncertainNetwork('Здесь какая-то ошибка', {uncertain:true}),null)
  assert.equal(clarifyUncertainNetwork('Через Wi-Fi не получается', {uncertain:false}),null)
  assert.equal(clarifyUncertainNetwork('Не звоните, даже если Wi-Fi заработает', {uncertain:true}),null)
  assert.equal(clarifyUncertainNetwork('Планшет не работает', {uncertain:true},[
    {user:true,uncertain:true,text:'Сайт не открывается на ноутбуке.'}
  ]),null)
})

test('negative or disputed statement is neither flipped into success nor used as a known network',()=>{
  const result=clarifyUncertainNetwork('Не через Wi-Fi. Подключение я пока не уточнил.', {disagreement:true})
  assert.equal(result.connection,true)
  assert.doesNotMatch(result.answer,/wi.fi|работает|решен/iu)
  const prior=[{user:true,text:'На планшете не загружается страница.'}]
  assert.ok(clarifyUncertainNetwork('На планшете не грузится, потом нормально не расслышал.', {uncertain:true},prior))
})


test('one reported failing device does not imply a second device',()=>{
  const plan=planNetworkTurn('Портал не загружается на планшете.')
  assert.equal(plan.network.intent,'single-network')
  assert.equal(plan.network.affected,'tablet')
  assert.equal(plan.network.net,null)
  assert.doesNotMatch(plan.answer,/оба|другое устройство|второе/iu)
  assert.match(plan.answer,/подключ/iu)
})
test('follow the affected device across networks instead of an earlier device with unknown connectivity',()=>{
  const before=history('Сайт не загружается на компьютере.', 'На планшете сайт открывается через мобильную сеть.')
  const changed='Переключил планшет на домашний Wi-Fi. Сайт теперь не загружается.'
  const plan=planNetworkTurn(changed,before)
  assert.equal(plan.network.intent,'other-sites')
  assert.equal(plan.network.affected,'tablet')
  assert.equal(plan.network.net,'wifi')
  assert.equal(plan.network.facts.devices.computer.network,null)
  const next=planNetworkTurn('Другие сайты на домашнем Wi-Fi открываются.',[...before,{user:true,text:changed}])
  assert.equal(next.network.intent,'site-error')
  assert.doesNotMatch(next.answer,/роутер|провайдер|точно/iu)
  assert.equal(next.status,undefined)
})

test('uses corrected scope after one device switches networks without re-asking about other sites',()=>{
  const before=history('На ноутбуке сайт не открывается через домашний Wi-Fi.',
    'Другие сайты на домашнем Wi-Fi тоже не открываются.')
  const changed='Переключил ноутбук на офисный Wi-Fi. Сайт всё равно не открывается.'
  assert.equal(planNetworkTurn(changed,before).network.intent,'other-sites')
  const historyAfterSwitch=[...before,{user:true,text:changed},
    {user:true,text:'Другие сайты в офисной сети Wi-Fi тоже не загружаются.'}]
  const corrected=planNetworkTurn('Поправлюсь: остальные страницы в офисной сети Wi-Fi открываются.',historyAfterSwitch)
  assert.equal(corrected.network.net,'office-wifi')
  assert.equal(corrected.network.facts.otherSites.wifi,'fails')
  assert.equal(corrected.network.facts.otherSites['office-wifi'],'works')
  assert.equal(corrected.network.intent,'site-error')
  assert.match(corrected.answer,/что именно показывает/iu)
  assert.equal(corrected.status,undefined)
})
