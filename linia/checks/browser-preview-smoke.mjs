/**
 * Optional real-browser smoke check. No real contacts, calling, CRM APIs, models
 * or sound. Requires Node 24, Playwright and local Chromium. Supply executable
 * via LINIA_TEST_CHROMIUM when non-default. Uses clean browser + synthetic temp
 * profiles; starts only its own local server and refuses a busy default port.
 */
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises'
import {createServer} from 'node:net'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
const {chromium}=createRequire(import.meta.url)('playwright')
const app=fileURLToPath(new URL('../server.mjs',import.meta.url))
const origin='http://127.0.0.1:4178'
const profile=await mkdtemp(join(tmpdir(),'linia-preview-smoke-'))
let server,browser
try{
  const lab=join(profile,'LiniaLab')
  await mkdir(lab)
  await writeFile(join(lab,'line-4178.json'), JSON.stringify({
    jobs:[{number:null,state:'active'},{number:null,state:'waiting'}],
    results:[{ticket:'IT-SYNTHETIC',destination:'lab',attempts:1}], blocked:[],notice:''
  }))
  const assertPortFree=async()=>{
    const probe=createServer()
    await new Promise((ok,no)=>{probe.once('error',no);probe.listen(4178,'127.0.0.1',ok)})
    await new Promise(ok=>probe.close(ok))
  }
  async function launch(){
    await assertPortFree()
    const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!k.startsWith('LINIA_')))
    server=spawn(process.execPath,[app],{env:{...env,LOCALAPPDATA:profile},stdio:['ignore','pipe','pipe']})
    let serverLog=''
    server.stderr.on('data',s=>serverLog+=s)
    try{
      for(let attempt=0;attempt<80;attempt++){
        if(server.exitCode!==null)throw Error('Server exited: '+serverLog)
        try{if((await fetch(origin+'/modules')).ok)return}catch{}
        await new Promise(ok=>setTimeout(ok,50))
      }
      throw Error('Server not ready: '+serverLog)
    }catch(error){await stop();throw error}
  }
  async function stop(){
    if(!server)return
    if(server.exitCode===null){const exited=once(server,'exit');server.kill();await exited}
    server=null
  }
  async function status(){
    const r=await fetch(origin+'/phone',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({op:'status'})})
    assert.equal(r.status,200)
    return r.json()
  }
  function recovered(s){
    assert.equal(s.line.canDial,false)
    assert.equal(s.line.canWrite,false)
    assert.equal(s.line.running,false)
    assert.equal(s.line.jobs[0].state,'unknown')
    assert.equal(s.line.jobs[1].state,'waiting')
    assert.equal(s.line.failures,1)
  }
  await launch()
  recovered(await status())
  const options={headless:true}
  if(process.env.LINIA_TEST_CHROMIUM)options.executablePath=process.env.LINIA_TEST_CHROMIUM
  browser=await chromium.launch(options)
  const page=await browser.newPage()
  const errors=[]
  page.on('pageerror',error=>errors.push(String(error)))
  await page.goto(origin)
  await page.locator('#bootNotice').waitFor({state:'hidden'})
  await page.locator('#support').check()
  await page.locator('#start').click()
  const phrases=[
    ['Веб-страница не загружается на ноутбуке, но на смартфоне работает.','Оба устройства подключены к одной сети'],
    ['Смартфон пока использует сотовый интернет.','Если подключить его к тому же Wi'],
    ['Переключил его на тот же Wi-Fi. Страница опять не грузится.','Другие сайты'],
    ['Остальные страницы открываются на телефоне.','Что именно показывает']
  ]
  for(const [text,match] of phrases){
    await page.locator('#line').fill(text)
    await page.locator('#submit').click()
    await page.locator('#messages .bubble:not(.client)').last().getByText(match,{exact:false}).waitFor()
    console.log(text+' → '+await page.locator('#messages .bubble:not(.client)').last().locator('p').textContent())
  }
  assert.equal(await page.locator('#status').inputValue(),'В работе')
  await page.locator('#save').click()
  await page.locator('button[data-tab="log"]').click()
  await page.locator('#logs').getByText('В работе',{exact:false}).first().waitFor()
  const log=await page.evaluate(()=>JSON.parse(localStorage.getItem('linia-v1')).logs[0])
  assert.equal(log.status,'В работе')
  assert.match(log.ticket,/^IT-/)
  assert.equal(log.closed,false)
  assert.equal(log.turns.filter(t=>t.user).length,4)
  assert.equal(log.turns.filter(t=>t.network).length,4)
  await page.reload()
  const again=await page.evaluate(()=>JSON.parse(localStorage.getItem('linia-v1')).logs[0])
  assert.deepEqual(again,log)
  console.log('Учебный журнал: 1 запись, 4 реплики клиента, статус «В работе», сохранён после перезагрузки.')
  await page.goto(origin+'/demo')
  await page.locator('#demoName').fill('Синтетический клиент')
  await page.locator('#demoStatus').selectOption({label:'В работе'})
  await page.getByRole('tab',{name:'Примечания'}).click()
  await page.getByRole('textbox',{name:'Примечание'}).fill('Сайт не открывается; уточнить ошибку.')
  await page.getByRole('button',{name:'Сохранить карточку'}).click()
  assert.match(await page.locator('#saved').textContent(),/сохранена/)
  await page.reload()
  assert.equal(await page.locator('#demoName').inputValue(),'Синтетический клиент')
  assert.equal(await page.locator('#demoStatus').inputValue(),'В работе')
  await page.getByRole('tab',{name:'Примечания'}).click()
  assert.equal(await page.getByRole('textbox',{name:'Примечание'}).inputValue(),'Сайт не открывается; уточнить ошибку.')
  assert.deepEqual(errors,[])
  console.log('Учебная карточка CRM: ручное сохранение + перечитывание, без внешнего API.')
  await stop()
  await launch()
  recovered(await status())
  const disk=JSON.parse(await readFile(join(lab,'line-4178.json'),'utf8'))
  assert.equal(disk.jobs[0].state,'unknown')
  assert.equal(disk.results[0].attempts,3)
  console.log('Рестарт сервера: незавершённый звонок unknown, ожидающий job не набран, CRM требует сверки, повторов нет.')
}finally{
  await browser?.close()
  if(server&&server.exitCode===null){const done=once(server,'exit');server.kill();await done}
  await rm(profile,{recursive:true,force:true})
}
