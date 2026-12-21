const $=id=>document.getElementById(id)
const say=text=>$('msg').textContent=text
function inCard(action,origin){
  if(location.origin!==origin)throw Error()
  function visible(n){
    const r=n.getBoundingClientRect()
    return n.checkVisibility({opacityProperty:true,visibilityProperty:true})&&r.width>0&&r.height>0&&r.bottom>0&&r.right>0&&r.top<innerHeight&&r.left<innerWidth
  }
  if(action==='open'){
    const tabs=[...document.querySelectorAll('button[role="tab"],div[role="tab"]')].filter(n=>visible(n)&&!n.closest('form,a')&&!n.disabled&&n.innerText.trim()==='Примечания')
    if(tabs.length!==1)return {msg:'Откройте «Примечания» вручную. Однозначной вкладки нет.'}
    if(tabs[0].getAttribute('aria-selected')!=='true')tabs[0].click()
    return {msg:'Проверьте вкладку и нажмите «Прочитать видимые поля».'}
  }
  function field(re,max){
    const found=[...document.querySelectorAll('input:not([type]),input[type=text],textarea,[role=textbox][aria-label]')].filter(n=>{
      if(!visible(n)||n.matches('input:not([type=text])[type]')||n.closest('[aria-hidden=true]'))return false
      const title=n.getAttribute('aria-label')||n.labels?.[0]?.innerText||n.placeholder||''
      return re.test(title.trim().replace(/[:*]+$/,'').trim())
    })
    if(found.length!==1)return ''
    return (found[0].value??found[0].innerText).trim().slice(0,max)
  }
  return {name:field(/^(имя|имя клиента|фио|фио клиента|контактное лицо)$/i,80),
    note:field(/^(примечания?|примечание|комментарий|заметка|заметки)$/i,1200)}
}
async function initialize(){
  const [tab]=await chrome.tabs.query({currentWindow:true,active:true})
  const url=new URL(tab.url)
  if(url.protocol!=='https:'&&!(url.origin==='http://127.0.0.1:4179'&&url.pathname==='/demo'))throw Error()
  $('site').textContent=url.host
  for(const action of ['open','read'])$(action).onclick=async()=>{
    $('name').value=$('note').value=''
    try{
      const [{result}]=await chrome.scripting.executeScript({target:{tabId:tab.id},func:inCard,args:[action,url.origin]})
      if(result.msg)return say(result.msg)
      $('name').value=result.name
      $('note').value=result.note
      say(result.name&&result.note?'Сверьте поля с карточкой.':'Часть полей не найдена или неоднозначна. Заполните вручную.')
    }catch{say('Не удалось прочитать вкладку. Проверьте адрес и права доступа.')}
  }
  $('copy').onclick=async()=>{
    const name=$('name').value.trim(),note=$('note').value.trim()
    if(!name)return say('Укажите имя или псевдоним.')
    try{
      await navigator.clipboard.writeText(JSON.stringify({name,note}))
      say('Скопировано. Вставьте в раздел «Подключение» и затем очистите буфер обмена.')
    }catch{say('Копирование запрещено браузером. Перенесите поля вручную.')}
  }
}
initialize().catch(()=>{say('Доступна учебная карточка приложения или разрешённая страница CRM по HTTPS.');document.querySelectorAll('button').forEach(b=>b.disabled=true)})
