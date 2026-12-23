import test from 'node:test'
import assert from 'node:assert/strict'
import {createAutoLoanLocalFallback} from '../autoloan-local-fallback.mjs'
test('default disabled; opt-in then allowed source index only',async()=>{
 let starts=0,requests=0
 const f=createAutoLoanLocalFallback({prepare:async()=>{starts++;return true},choose:async(data,signal)=>{requests++;assert.equal(data.history.length,0);assert.ok(data.candidates.length<=5);assert.ok(signal instanceof AbortSignal);return {content:'{"ids":[0]}'}} ,stop:()=>{}})
 const q={text:'Собственник самостоятельно продает машину?',fastResult:null,recognitionCertain:true}
 assert.equal(await f.resolve(q),null);assert.equal(starts,0)
 assert.equal(await f.enable(),true)
 assert.equal(await f.resolve(q),'FAQ-01');assert.equal(requests,1)
 f.disable();assert.equal(await f.resolve(q),null)
})
test('no uncertain ASR, ambiguity, existing fast match, unsupported terms, negation or vehicle update reaches model',async()=>{
 let calls=0
 const f=createAutoLoanLocalFallback({prepare:async()=>true,choose:async()=>{calls++;return {content:'{"ids":[0]}'}} ,stop:()=>{}})
 await f.enable()
 const base={text:'Какие бумаги подойдут?',fastResult:null,recognitionCertain:true}
 for(const value of [
 {...base,recognitionCertain:false},{...base,fastResult:{ambiguity:['topic','topic2']}},{...base,fastResult:{id:'FAQ-01'}},
 {...base,text:'Какую ставку предложите на документы?'},{...base,text:'Одобрят ли мне кредит при покупке?'},{...base,text:'Не хочу полностью погасить долг'},
 {...base,text:'Покупаю Kia K5'},{...base,text:'Погасить 20000 рублей'},{...base,text:'Поздравляю с новым годом'}]){
  assert.equal(await f.resolve(value),null)
 }
 assert.equal(calls,0)
})
test('invalid model output, refusal, backend unavailable and errors fail closed',async()=>{
 const q={text:'Какие бумаги подойдут?',fastResult:null,recognitionCertain:true}
 for(const choice of [null,{content:'{"ids":[]}'},{content:'{"ids":[5]}'},{content:'{"ids":[0,1]}'},{content:'{"ids":["0"]}'},{content:'invalid'}]){
  const f=createAutoLoanLocalFallback({prepare:async()=>true,choose:async()=>choice,stop:()=>{}})
  await f.enable();assert.equal(await f.resolve(q),null)
 }
 const f=createAutoLoanLocalFallback({prepare:async()=>false,choose:()=>{throw Error('must not classify')},stop:()=>{}})
 assert.equal(await f.enable(),false);assert.equal(await f.resolve(q),null)
})
