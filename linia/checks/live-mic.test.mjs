import test from 'node:test'
import assert from 'node:assert/strict'
import {resamplePCM} from '../public/live-mic.mjs'
test('converts bounded 48 kHz mono to 16 kHz PCM and clips extremes',()=>{
  const pcm=resamplePCM([Float32Array.from([-2,-2,-2,1,1,1,.5,.5,.5])],48000)
  assert.deepEqual([...pcm],[-32768,32767,16384])
  assert.equal(resamplePCM([new Float32Array(48000*13)],48000).length,16000*12)
})
