import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer, connect} from 'node:net'
import {once} from 'node:events'
import {packet, unpack} from '../phone.mjs'
import {endpointProbe} from './endpoint-probe.mjs'

const quiet=Buffer.alloc(320)
const voiced=Buffer.alloc(320)
for(let i=0;i<320;i+=2) voiced.writeInt16LE(i%4===0 ? 1400 : -1400,i)

test('synthetic socket: reports timing at client-side PCM boundaries without PBX or audio hardware', {timeout:3000}, async () => {
  // A deterministic frame clock; this is a fixture test, not a latency benchmark.
  const inputTimes=[0,20,40], outputTimes=[80,100,120]
  const probe=endpointProbe()
  let cursor=0, client, peer
  const server=createServer(socket=>{
    peer=socket
    let received=0
    socket.on('data',unpack((type, pcm)=>{
      assert.equal(type,16)
      assert.equal(pcm.length,320)
      if(++received===3) for(const frame of [quiet,quiet,voiced]) socket.write(packet(16,frame))
    }))
  })
  server.listen(0,'127.0.0.1')
  try {
    await once(server,'listening')
    client=connect({host:'127.0.0.1',port:server.address().port})
    await once(client,'connect')
    const done=new Promise((resolve,reject)=>{
      client.on('error',reject)
      client.on('data',unpack((type,pcm)=>{
        if(type!==16) return reject(new Error('Unexpected packet'))
        probe.output(pcm,outputTimes[cursor++],{response:true})
        if(cursor===outputTimes.length) resolve()
      }))
    })
    for(const [i,frame] of [voiced,voiced,quiet].entries()){
      probe.input(frame,inputTimes[i])
      client.write(packet(16,frame))
    }
    await done
    assert.deepEqual(probe.result(),{pcmEndToFirstOutputMs:80,pcmInterruptionToMuteMs:null})
  } finally {client?.destroy();peer?.destroy();server.close()}
})

test('interruption latency starts while output is voiced and ignores a one-frame gap',()=>{
  const probe=endpointProbe()
  probe.output(voiced,0)
  probe.input(voiced,20,{bargeIn:true})
  probe.output(quiet,20)
  probe.output(voiced,40)
  probe.output(quiet,60)
  probe.output(quiet,80)
  assert.equal(probe.result().pcmInterruptionToMuteMs,null)
  probe.output(quiet,100)
  assert.equal(probe.result().pcmInterruptionToMuteMs,40)
})

test('missing onset stays unknown; early output stays negative',()=>{
  const probe=endpointProbe()
  probe.input(quiet,0)
  probe.output(quiet,0,{response:true})
  assert.equal(probe.result().pcmEndToFirstOutputMs,null)
  probe.input(voiced,20)
  probe.output(voiced,20,{response:true})
  assert.equal(probe.result().pcmEndToFirstOutputMs,-20)
})

test('barge-in is not reported if the reference voice is already silent',()=>{
  const probe=endpointProbe()
  probe.output(quiet,0)
  probe.input(voiced,20,{bargeIn:true})
  probe.output(quiet,20)
  probe.output(quiet,40)
  probe.output(quiet,60)
  assert.equal(probe.result().pcmInterruptionToMuteMs,null)
})
