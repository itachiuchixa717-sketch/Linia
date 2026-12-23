import test from 'node:test'
import assert from 'node:assert/strict'
import { generateNetworkTurn, validateNetworkWording } from '../network-generation.mjs'

const original={route:'Уточнение',answer:'structured fallback',network:{intent:'other-sites',net:'wifi',
  affected:'laptop',facts:{text:'sensitive raw data',incorrect:'Закройте карточку'},generation:'structured'}}

test('sends only allowlisted derived context, keeps validated generated text and provenance', async()=>{
  const candidate='Вот вопрос: можно ли зайти на другие сайты в этой сети Wi-Fi?'
  const actual=await generateNetworkTurn(original,{infer:async(_system,user)=>{
    assert.match(user,/другие сайты/u)
    assert.doesNotMatch(user,/sensitive|карточк|structured fallback/iu)
    return {text:candidate,model:'compact local',device:'none'}
  }})
  assert.equal(actual.network.generation,'local-model')
  assert.equal(actual.network.device,'none')
  assert.match(actual.answer,/^Можно ли/u)
  assert.equal(actual.status,undefined)
})

test('rejects invented diagnosis, misleading network comparison, and false premises', async()=>{
  for(const s of ['Другие сайты не работают потому что сломан роутер?',
    'Какие другие сайты не открываются в этой сети Wi-Fi?',
    'Вы можете назвать пароль от Wi-Fi для проверки?',
    'Какой сайт открывается в другой сети Wi-Fi?']){
    assert.equal(validateNetworkWording(s,'other-sites'),null)
  }
  assert.equal(validateNetworkWording('На телефоне сайт откроется после подключения к Wi-Fi?','compare-on-wifi'),null)
  const actual=await generateNetworkTurn(original,{infer:async()=>({text:'Причина точно в роутере?'})})
  assert.equal(actual.answer,original.answer)
  assert.equal(actual.network.generation,'structured')
  assert.equal(actual.network.reason,'validation')
})

test('reports model failure and allows call cancellation to abort before generation', async()=>{
  const actual=await generateNetworkTurn(original,{infer:async()=>{throw new Error('not available')}})
  assert.equal(actual.network.reason,'model-unavailable')
  const ctrl=new AbortController()
  ctrl.abort()
  let invoked=false
  await assert.rejects(generateNetworkTurn(original,{signal:ctrl.signal,infer:async()=>{invoked=true}}), {name:'AbortError'})
  assert.equal(invoked,false)
})


test('returns a structured response on hung inference and accepts the next request', {timeout:3000}, async()=>{
  let abandonedSignal
  const hung=await generateNetworkTurn(original,{timeoutMs:100,infer:async(_system,_user,signal)=>{
    abandonedSignal=signal
    return new Promise(()=>{})
  }})
  assert.equal(abandonedSignal.aborted,true)
  assert.equal(hung.answer,original.answer)
  assert.equal(hung.network.reason,'timeout')
  const recovered=await generateNetworkTurn(original,{infer:async()=>({
    text:'Можно ли зайти на другие сайты в этой сети Wi-Fi?',model:'mock',device:'none'
  })})
  assert.equal(recovered.network.generation,'local-model')
})
