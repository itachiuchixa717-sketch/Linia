import test from 'node:test'
import assert from 'node:assert/strict'
import {wave,createCaseTrace} from './case-audio-trace.mjs'

const quiet=Buffer.alloc(320), sound=Buffer.alloc(320)
for(let offset=0;offset<320;offset+=2)sound.writeInt16LE(offset%4===0?2500:-2500,offset)

test('case tape stores exactly aligned input and output PCM without trimming',()=>{
  const t=createCaseTrace(1)
  t.add({input:sound,output:quiet,clientTurn:1,outputTurn:0,at:0})
  t.add({input:quiet,output:sound,clientTurn:1,outputTurn:1,at:200})
  const {audio,metrics,summary}=t.finish()
  assert.equal(audio.stereo.readUInt16LE(22),2)
  assert.equal(audio.stereo.readInt16LE(44),2500)
  assert.equal(audio.stereo.readInt16LE(46),0)
  assert.equal(audio.stereo.readInt16LE(44+640),0)
  assert.equal(audio.stereo.readInt16LE(46+640),2500)
  assert.equal(audio.input.length,44+640)
  assert.equal(audio.output.length,44+640)
  assert.equal(audio.listen.length,44+640)
  assert.equal(metrics[0].firstSoundAtTestClientMs,180)
  assert.equal(summary.within1s,1)
})

test('old voice and silence never count as a new answer; incomplete and too-early stay visible',()=>{
  const t=createCaseTrace(2)
  t.add({input:sound,output:sound,clientTurn:1,outputTurn:0,at:0})
  t.add({input:sound,output:sound,clientTurn:1,outputTurn:1,at:20})
  t.add({input:sound,output:quiet,clientTurn:2,outputTurn:2,at:80})
  const {metrics,summary}=t.finish()
  assert.equal(metrics[0].firstSoundAtTestClientMs,-20)
  assert.equal(metrics[1].firstSoundAtTestClientMs,null)
  assert.equal(summary.earlyOutput,1)
  assert.equal(summary.timingMissing,1)
  assert.equal(summary.within1s,0)
  assert.equal(summary.p95Ms,null)
})

test('case recorder is bounded and rejects malformed frames',()=>{
  const t=createCaseTrace(1,1)
  assert.throws(()=>t.add({input:Buffer.alloc(2),output:quiet,at:0}))
  t.add({input:quiet,output:quiet,at:0})
  assert.throws(()=>t.add({input:quiet,output:quiet,at:20}))
  assert.throws(()=>wave([Buffer.alloc(2)]))
})
