import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {parseGuide,startCall,handleTurn,cardFor,chooseRecording} from '../public/autoloan.mjs'
import {demoCases} from '../public/autoloan-cases.mjs'
const read=p=>readFileSync(new URL('../'+p,import.meta.url))
const json=p=>JSON.parse(read(p).toString('utf8'))
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const report=json('public/audio-report.json'),compact=json('public/compact-meta.json')
const guide=parseGuide(read('public/autoloan-guide.json').toString('utf8'))
test('checked-in compact audio hashes and all workflow transcripts/cards match',()=>{
 const v3=sha(read('demo-audio/workflow-report-v3.json'))===report.workflow_report_sha256
 assert.ok(v3||sha(read('demo-audio/workflow-report.json'))===report.workflow_report_sha256)
 assert.equal(compact.length,3)
 for(const c of demoCases){
  const call=startCall(c.caseId,c.name,c.existingCard)
  for(const line of c.lines)handleTurn(call,line,guide)
  call.ended=true
  const recorded=report.calls.find(r=>r.caseId===c.caseId)
  if(!v3){assert.equal(chooseRecording(call,report.calls,compact),null);continue}
  assert.deepEqual(cardFor(call,{finish:true}),recorded.crm_card)
  const match=chooseRecording(call,report.calls,compact)
  assert.ok(match.file.endsWith('.mp3'))
  const meta=compact.find(m=>m.file===match.file),bytes=read('public/'+meta.file)
  assert.equal(bytes.length,meta.size)
  assert.equal(sha(bytes),meta.sha256)
  assert.equal(chooseRecording(call,report.calls).file,recorded.file)
  const changed=structuredClone(call);changed.turns[1].text+='!'
  assert.equal(chooseRecording(changed,report.calls,compact),null)
  changed.turns[1].text=call.turns[1].text;changed.turns[2].source='FAQ-WRONG'
  assert.equal(chooseRecording(changed,report.calls,compact),null)
 }
})
