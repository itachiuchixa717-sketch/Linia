import test from 'node:test'
import assert from 'node:assert/strict'
import {createEndpoint} from '../public/live-endpoint.mjs'

const RATE=16000,FRAME=320
const samples=(amplitude,phase=0)=>Float32Array.from({length:FRAME},(_,i)=>amplitude*Math.sin((i+phase)*.31))
const count=e=>e.blocks.reduce((n,b)=>n+b.length,0)
function repeat(endpoint,frames,amp){
  const events=[]
  for(let i=0;i<frames;i++){const event=endpoint.push(samples(amp,i));if(event)events.push(event)}
  return events
}
test('realistic envelope uses pre-roll, tolerates short pauses, emits one turn after silence',()=>{
  const e=createEndpoint({sampleRate:RATE})
  assert.deepEqual(repeat(e,20,.003),[])
  assert.deepEqual(repeat(e,6,.10),[{type:'speech'}])
  assert.deepEqual(repeat(e,8,.08),[])
  assert.deepEqual(repeat(e,12,.003),[]) // 240 ms phrase pause
  assert.deepEqual(repeat(e,8,.09),[])
  assert.deepEqual(repeat(e,32,.003),[]) // 640 ms, not enough
  const [utterance]=repeat(e,1,.003)
  assert.equal(utterance.type,'utterance');assert.equal(utterance.reason,'silence')
  // 200ms pre-roll + 120+160+240+160ms speech/pause + 160ms post-roll.
  assert.equal(count(utterance),RATE*1.04)
  assert.deepEqual(repeat(e,20,.003),[])
})
test('steady moderate ambient noise and isolated spikes do not become an utterance',()=>{
  const e=createEndpoint({sampleRate:RATE,noSpeechMs:1000})
  assert.deepEqual(repeat(e,25,.025),[])
  assert.deepEqual(repeat(e,2,.4),[])  // 40ms impulse, below onset duration
  assert.deepEqual(repeat(e,22,.025),[])
  assert.deepEqual(repeat(e,1,.025),[{type:'timeout'}])
})
test('hard max bounds memory and auto-stop even if input never goes quiet',()=>{
  const e=createEndpoint({sampleRate:RATE,maxUtteranceMs:1000,calibrationMs:0})
  let events=repeat(e,50,.12)
  assert.equal(events[0].type,'speech')
  assert.equal(events[1].reason,'max')
  assert.equal(count(events[1]),RATE)
})
test('reset discards prior samples and requires a fresh onset',()=>{
  const e=createEndpoint({sampleRate:RATE,calibrationMs:0})
  assert.deepEqual(repeat(e,5,.1),[])
  e.reset()
  assert.deepEqual(repeat(e,1,.1),[])
  assert.deepEqual(repeat(e,20,.002),[])
  assert.deepEqual(repeat(e,6,.12),[{type:'speech'}])
})
test('rejects invalid sample rates, parameters and unbounded blocks',()=>{
  assert.throws(()=>createEndpoint({sampleRate:0}))
  assert.throws(()=>createEndpoint({sampleRate:RATE,maxUtteranceMs:12001}))
  const e=createEndpoint({sampleRate:RATE})
  assert.throws(()=>e.push(new Float32Array(RATE)))
})
