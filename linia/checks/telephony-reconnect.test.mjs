import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer,connect} from 'node:net'
import {once,EventEmitter} from 'node:events'
import {mkdtempSync,readFileSync,unlinkSync,rmdirSync,existsSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'

// No environment-configured ARI or CRM may be reached by this test.
for(const key of ['LINIA_ARI_URL','LINIA_ARI_USER','LINIA_ARI_PASSWORD','LINIA_EXTENSIONS','LINIA_CRM_URL','LINIA_CRM_TOKEN']) delete process.env[key]
const {dispatcher}=await import('../dispatch.mjs')
const {packet,unpack}=await import('../phone.mjs')

test('educational duty: abrupt socket drop retries with a fresh parser and no false ticket', {timeout:14000}, async()=>{
  const folder=mkdtempSync(join(tmpdir(),'linia-reconnect-'))
  const statusPath=join(folder,'line-0.json')
  const events=new EventEmitter()
  let session,starts=0
  const frames=[]
  const bridge={
    report:()=>({active:!!session,state:'mock loopback'}),
    start:async ({onEnd,outgoing})=>{
      assert.equal(outgoing,undefined,'never originate an external call')
      const server=createServer()
      const current=session={server,onEnd,frames:0}
      starts++
      server.on('connection',socket=>{
        current.socket=socket
        socket.on('error',()=>{})
        socket.on('data',unpack((type,pcm)=>{
          assert.equal(type,16)
          assert.equal(pcm.length,320)
          current.frames++
          frames.push(Buffer.from(pcm))
          events.emit('frame')
        }))
        socket.on('close',()=>finish(current,{connected:true,fault:true,state:'Ошибка связи'}))
        events.emit('peer')
      })
      server.listen(0,'127.0.0.1')
      await once(server,'listening')
      events.emit('ready',server.address().port)
    },
    stop:()=>{if(session)finish(session,{state:'stopped'})}
  }
  function finish(current,call){
    if(session!==current)return
    session=null
    current.socket?.destroy()
    current.server.close()
    current.onEnd(call)
  }
  const line=dispatcher({choose:()=>{},port:0,bridge,folder})
  let first,second
  try{
    const firstReady=once(events,'ready')
    await line.request({op:'duty',hours:1,remote:false,lab:false})
    const [port1]=await firstReady
    let peerReady=once(events,'peer')
    first=connect(port1,'127.0.0.1')
    first.on('error',()=>{})
    await peerReady
    // A partial audio frame is lost when the simulated link is reset.
    first.write(packet(16,Buffer.alloc(320,7)).subarray(0,27))
    const [ ]=await Promise.all([once(first,'close'),delay(20).then(()=>first.resetAndDestroy())])
    const deadline=Date.now()+1000
    while(line.report().line.duty.faults===0&&Date.now()<deadline)await delay(10)
    const fault=line.report().line
    assert.equal(fault.duty.faults,1)
    assert.equal(fault.duty.consecutive,1)
    assert.equal(fault.results.length,0)
    assert.equal(frames.length,0)
    assert.equal(fault.waiting,1)
    assert.equal(starts,1)
    assert.equal(fault.canDial,false)
    assert.equal(fault.canWrite,false)
    const [port2]=await once(events,'ready')
    peerReady=once(events,'peer')
    second=connect(port2,'127.0.0.1')
    second.on('error',()=>{})
    await peerReady
    const got=once(events,'frame')
    const expected=Buffer.alloc(320,9)
    second.write(packet(16,expected))
    await got
    assert.equal(starts,2)
    assert.deepEqual(frames,[expected])
    const persisted=JSON.parse(readFileSync(statusPath,'utf8'))
    assert.equal(persisted.duty.faults,1)
    assert.equal(persisted.jobs.filter(j=>j.state==='active').length,1)
    assert.equal(persisted.results.length,0)
  } finally{
    line.stop()
    first?.destroy();second?.destroy()
    if(existsSync(statusPath))unlinkSync(statusPath)
    rmdirSync(folder)
  }
})
