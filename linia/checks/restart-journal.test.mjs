import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync,mkdtempSync,readFileSync,rmdirSync,unlinkSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

for(const key of ['LINIA_ARI_URL','LINIA_ARI_USER','LINIA_ARI_PASSWORD','LINIA_EXTENSIONS','LINIA_CRM_URL','LINIA_CRM_TOKEN']) delete process.env[key]
const {dispatcher}=await import('../dispatch.mjs')

test('restart persists uncertain call and defers pending CRM result without dialing',()=>{
  const folder=mkdtempSync(join(tmpdir(),'linia-restart-'))
  const path=join(folder,'line-0.json')
  let starts=0
  const bridge={report:()=>({active:false,state:'idle'}),start:async()=>{starts++;throw Error('unexpected dial')},stop:()=>{}}
  const original={jobs:[{number:null,state:'active'},{number:null,state:'waiting'}],blocked:[],results:[{ticket:'IT-SYNTHETIC',destination:'lab',attempts:1}],notice:''}
  try{
    writeFileSync(path,JSON.stringify(original))
    const line=dispatcher({choose:()=>{},port:0,bridge,folder})
    const memory=line.report().line
    assert.equal(memory.jobs[0].state,'unknown')
    assert.equal(memory.jobs[1].state,'waiting')
    assert.equal(memory.failures,1)
    assert.equal(memory.running,false)
    assert.equal(starts,0)
    const disk=JSON.parse(readFileSync(path,'utf8'))
    assert.equal(disk.jobs[0].state,'unknown','uncertain state must survive another crash')
    assert.equal(disk.jobs[1].state,'waiting')
    assert.equal(disk.results[0].attempts,3,'pending CRM retry must stay deferred until manually reconciled')
    assert.match(disk.notice,/Повторного набора не будет/)
    const reopened=dispatcher({choose:()=>{},port:0,bridge,folder}).report().line
    assert.equal(reopened.jobs[0].state,'unknown')
    assert.equal(reopened.failures,1)
    assert.equal(starts,0)
  } finally {
    for(const file of [path,path+'.new'])if(existsSync(file))unlinkSync(file)
    rmdirSync(folder)
  }
})
