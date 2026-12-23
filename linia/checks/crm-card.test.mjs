import test from 'node:test'
import assert from 'node:assert/strict'
import {card} from '../extension/card.mjs'

const prefix='TEST-'.repeat(20)
const long=prefix+'A'
for(const [title,from,to] of [
  ['unchanged ticket','TEST-A','TEST-A'],
  ['ordinary switch','TEST-A','TEST-B'],
  ['unchanged long number',long,long],
  ['different suffix',long,prefix+'B'],
  ['long number to exact prefix',long,prefix],
  ['exact prefix to long number',prefix,long]
]){
  test(title,t=>{
    const origin='https://training.invalid'
    const events=[]
    const field=(label,value)=>({
      tagName:'INPUT',type:'text',value,isConnected:true,
      closest:()=>null,matches:()=>false,checkVisibility:()=>true,
      getClientRects:()=>[{}],querySelector:()=>null,
      getAttribute:k=>k==='aria-label'?label:null,
      dispatchEvent:e=>events.push(e.type)
    })
    const key=field('Номер заявки',from)
    const options=['Открыта','Закрыта'].map((text,index)=>({text,index,value:text,isConnected:true}))
    const status={...field('Статус',''),tagName:'SELECT',options,selectedIndex:0,contains:o=>options.includes(o)}
    const fields=[key,field('Имя','Тестовый клиент'),field('Описание','Учебный запрос'),field('Комментарий',''),status]
    t.after(()=>{
      delete globalThis.location
      delete globalThis.document
      delete globalThis.__liniaPage
    })
    globalThis.location={origin,href:origin+'/form'}
    globalThis.document={visibilityState:'visible',querySelectorAll:()=>fields}
    const before=card('read',origin)
    assert.equal(before.key,from.slice(0,100))
    assert.deepEqual(before.missing,[])
    // Same URL, same controls, identical content except for the ticket number.
    key.value=to
    const result=card('apply',origin,{}, {before,status:'Закрыта',comment:'',save:false})
    if(from===to){
      assert.deepEqual(result,{ok:true})
      assert.equal(status.selectedIndex,1)
      assert.deepEqual(events,['input','change'])
    }else{
      assert.match(result.error||'',/Карточка изменилась/)
      assert.equal(status.selectedIndex,0)
      assert.deepEqual(events,[])
    }
  })
}
