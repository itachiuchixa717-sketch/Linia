export function verifyUpdate(change,after){
  const {before,comment,status}=change
  if(!after||after.key!==before.key||after.name!==before.name||after.issue!==before.issue)return false
  const expected=[before.note,comment?.trim()].filter(Boolean).join('\n')
  const normalize=s=>s.split('\n').map(x=>x.trim()).join('\n').trim()
  return normalize(after.note)===normalize(expected)&&after.status===(status||before.status)&&
    (!change.callback||after.callback===change.callback)
}

// The entire function runs in the isolated world of the operator-selected tab.
export function card(action,origin,labels={},change=null){
  if(location.origin!==origin||document.visibilityState!=='visible')return {error:'Вкладка не активна'}
  const visible=n=>!n.closest('[hidden],[aria-hidden=true],[inert]')&&
    n.checkVisibility({opacityProperty:true,visibilityProperty:true})&&n.getClientRects().length>0
  const normal=s=>String(s||'').trim().replace(/\s+/g,' ').replace(/[\s:*]+$/,'').toLowerCase()
  const keys={
    callback:['перезвонить','дата перезвона','время перезвона','следующий звонок','дата и время перезвона'],
    key:['номер','номер заявки','номер обращения','код клиента','номер клиента','номер сделки','запрос на'],
    name:['имя','имя клиента','фио','фио клиента','контактное лицо','контакт','клиент','название','имя контакта'],
    note:['примечание','примечания','заметки','заметка','комментарий','комментарии','результат разговора'],
    issue:['описание','содержание','тема обращения'],
    status:['статус','статус заявки','результат звонка','итог','результат','этап','стадия']
  }
  if(action==='open'){
    const tabs=[...document.querySelectorAll('button[role=tab],div[role=tab]')].filter(n=>
      visible(n)&&!n.closest('a')&&(!n.closest('form')||n.matches('button[type=button]'))&&!n.disabled&&['примечания','заметки','комментарии'].includes(normal(n.innerText)))
    if(tabs.length!==1)return {error:'Откройте раздел примечаний вручную'}
    if(tabs[0].getAttribute('aria-selected')!=='true')tabs[0].click()
    return {ok:true}
  }
  const found={},missing=[]
  const nodes=[...document.querySelectorAll('input,textarea,select,[data-label],[role=textbox],dt,th')].filter(n=>
    (n.tagName!=='INPUT'||n.type==='text'||n.type==='datetime-local')&&!n.matches('[autocomplete*=password],[autocomplete=one-time-code],[autocomplete^=cc-]')&&visible(n))
  for(const key of Object.keys(keys)){
    const custom=normal(labels[key])
    const matches=nodes.filter(n=>{
      if((key==='callback')!==(n.type==='datetime-local'))return false
      if((key==='status')!==(n.tagName==='SELECT'))return false
      const label=n.labels?.[0]?.cloneNode(true)
      label?.querySelectorAll('input,textarea,select').forEach(e=>e.remove())
      const names=[n.getAttribute('aria-label'),n.getAttribute('data-label'),label?.textContent,n.placeholder,
        n.getAttribute('aria-labelledby')?.split(' ').map(i=>document.getElementById(i)?.innerText).join(' ')]
      if(['DT','TH'].includes(n.tagName))names.push(n.innerText)
      if(custom)names.push(n.id,n.name)
      return names.some(x=>custom?normal(x)===custom:keys[key].includes(normal(x)))
    }).map(n=>['DT','TH'].includes(n.tagName)?n.nextElementSibling:n).filter(n=>n&&visible(n)&&!n.querySelector('input,textarea,select'))
    const choices=[...new Set(matches)]
    if(choices.length===1)found[key]=choices[0]
    else if(key!=='callback')missing.push(key)
  }
  const read=n=>(n?.value??n?.innerText??'').trim()
  const {name,note,key,status,issue,callback}=found
  const options=status?[...status.options].filter(o=>!o.disabled&&!o.hidden&&!o.parentElement?.disabled&&o.value).map(o=>o.text.trim()):[]
  const writable=n=>!!n&&!n.readOnly&&!n.disabled&&!n.matches(':disabled')
  const form=note?.form||status?.form||callback?.form
  const findSave=()=>{
    if(!form||!key||!read(key)||!form.contains(key)||name&&!form.contains(name)||
      note&&note.form!==form||status&&status.form!==form||form.querySelector('input[type=password],input[type=file]'))return
    const buttons=[...form.querySelectorAll('button,input[type=submit]')].filter(n=>
      n.form===form&&visible(n)&&!n.hasAttribute('formaction')&&!n.hasAttribute('formtarget')&&
      ['сохранить','сохранить изменения','сохранить карточку'].includes(normal(n.tagName==='INPUT'?n.value:n.innerText)))
    if(buttons.length===1&&new URL(form.action,location.href).origin===origin)return buttons[0]
  }
  const saveButton=findSave()
  const fullKey=read(key)
  const view={callback:read(callback),canCallback:writable(callback)&&!!form&&callback.form===form&&!!read(key)&&form.contains(key),key:fullKey.slice(0,100),name:read(name).slice(0,100),note:read(note).slice(0,1600),issue:read(issue).slice(0,1000),
    status:status?.options[status.selectedIndex]?.text.trim()||'',options,missing,
    canNote:writable(note)&&['TEXTAREA','INPUT'].includes(note.tagName)&&note.value.length<=1600,canStatus:writable(status),canSave:!!saveButton}
  const scope=globalThis.__liniaPage??={stamp:0}
  if(scope.url!==location.href||scope.name!==name||scope.key!==key||scope.fullKey!==fullKey||scope.note!==note||scope.status!==status||scope.callback!==callback||scope.saveButton!==saveButton||scope.data!==JSON.stringify(view)){
    Object.assign(scope,{stamp:scope.stamp+1,url:location.href,name,key,fullKey,note,status,callback,saveButton,data:JSON.stringify(view)})
  }
  view.stamp=scope.stamp
  if(action==='read')return view

  if(action!=='apply'||!change||(!view.name&&!view.key)||JSON.stringify(change.before)!==JSON.stringify(view))
    return {error:'Карточка изменилась. Проверьте поля заново.'}
  if(note&&(note===name||note===key||note===issue)||name&&name===key)return {error:'Назначьте полям разные подписи'}
  const line=change.comment?.trim()
  const next=line&&view.canNote?(note.value?note.value+'\n':'')+line:''
  if(line&&(!next||next.length>1600||note.maxLength>=0&&next.length>note.maxLength||note.tagName==='INPUT'&&/[\r\n]/.test(next)))
    return {error:'Недостаточно места или поле комментария недоступно'}
  const chosen=change.status&&view.canStatus?[...status.options].filter(o=>o.text.trim()===change.status&&!o.disabled&&o.value&&!o.parentElement?.disabled):[]
  if(change.status&&chosen.length!==1)return {error:'Не удалось однозначно определить статус'}
  if(change.callback){
    if(!view.canCallback||!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(change.callback)||!(Date.parse(change.callback)>Date.now()))
      return {error:'Проверьте время перезвона и доступность поля.'}
    const copy=callback.cloneNode()
    copy.value=change.callback
    if(copy.value!==change.callback||!copy.validity.valid)return {error:'Время не подходит для этой CRM.'}
  }
  if(!line&&!change.status&&!change.callback)return {error:'Нет изменений'}
  if(change.save&&!saveButton)return {error:'Не удалось определить сохранение этой карточки.'}
  if(line&&read(note).split('\n').includes(line))return {error:'Такой комментарий уже присутствует.'}
  const emit=n=>{
    n.dispatchEvent(new Event('input',{bubbles:true}))
    n.dispatchEvent(new Event('change',{bubbles:true}))
  }
  if(next){
    const type=note.tagName==='INPUT'?HTMLInputElement:HTMLTextAreaElement
    Object.getOwnPropertyDescriptor(type.prototype,'value').set.call(note,next)
    emit(note)
    if(!note.isConnected||note.value!==next||!status?.isConnected&&change.status||
      location.href!==scope.url||name&&!name.isConnected||key&&!key.isConnected||read(name)!==view.name||read(key)!==fullKey)
      return {error:'Комментарий мог измениться. Проверьте CRM, статус не заполнялся.'}
  }
  if(change.status){
    if(!chosen[0].isConnected||!status.contains(chosen[0])||!writable(status)||!visible(status)||
      status.options[status.selectedIndex]?.text.trim()!==view.status)return {error:'Состояние изменилось. Проверьте карточку.'}
    status.selectedIndex=chosen[0].index
    emit(status)
    if(!status.isConnected||status.options[status.selectedIndex]!==chosen[0])return {error:'Проверьте итог в CRM вручную.'}
  }
  if(change.callback){
    if(scope.url!==location.href||!callback.isConnected||!visible(callback)||callback.form!==form||!writable(callback)||
       read(callback)!==view.callback||!key.isConnected||read(key)!==fullKey||read(name)!==view.name)
      return {error:'Карточка изменилась. Перезвон не назначен. Проверьте уже внесённые изменения.'}
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(callback,change.callback)
    emit(callback)
    if(!callback.isConnected||callback.value!==change.callback)return {error:'Проверьте дату и время в CRM вручную.'}
  }
  if(change.save){
    if(saveButton!==findSave()||!writable(saveButton)||!form.isConnected||!form.checkValidity()||
      scope.url!==location.href||read(key)!==fullKey||read(name)!==view.name||
      next&&note.value!==next||change.status&&status.options[status.selectedIndex]!==chosen[0])
      return {error:'Поля могли измениться. Проверьте карточку и сохраните её вручную.'}
    saveButton.click()
    return {ok:true,submitted:true}
  }
  return {ok:true}
}
