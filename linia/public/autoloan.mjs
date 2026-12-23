// Isolated fictional auto-loan support exercise. No real accounts, actions,
// network services, payment, eligibility checks or individual loan advice.
export const GUIDE_LABEL='Учебная методичка · автокредиты'
export const greeting='Здравствуйте! Поддержка по автокредитам, виртуальный оператор. Чем могу помочь?'
const fallback='Уточню этот вопрос у специалиста, чтобы не дать вам неверную информацию.'
const safeNext='Передать вопрос специалисту для ручной проверки.'
const norm=v=>String(v||'').toLowerCase().replaceAll('ё','е').replace(/[^а-яa-z0-9]+/g,' ').trim()
// Resolve ordinary conversational intents before auto-loan FAQ lookup.
// This is deliberately read-only: ambiguity asks a question rather than
// silently changing a card, choosing a loan or promising a transaction.
export function contactIntent(text){
 const q=norm(text)
 const core=q.replace(/^(?:(?:алло|здравствуйте|здрасте|добрый день|доброе утро|добрый вечер|привет|ну|э|эм|извините|простите|пожалуйста|скажите|подскажите|говорю) +)+/,'').trim()
 if(/(?:алло|алё|здравствуйте|здрасте|здрасьте|здорово|добрый|доброе|доброй|доброго|привет)/u.test(q)&&/^(?:(?:алло|алё|здравствуйте|здрасте|здрасьте|здорово|добрый день|доброе утро|добрый вечер|доброй ночи|доброго времени суток|привет|приветствую|ну|э|эм|да|ага)(?: |$))+$/u.test(q))return 'greeting'
 const identity=/(?:^| )(?:вы кто|кто вы|кто это|это кто|кто говорит|кто звонит|кто(?: (?:мне|нам|сейчас|вообще|тут|это|там|вы|ко мне|со мной)){1,4} (?:звонит|говорит|разговаривает|на связи)|с кем(?: я)? говорю|кто на связи|кто со мной разговаривает|представьтесь|что за (?:организация|компания|звонок)|из какой (?:компании|организации)|откуда вы|вы откуда|почему(?: (?:вы|мне|мне вы|вы мне|сейчас|вообще)){0,3} звоните|зачем(?: (?:вы|мне|мне вы|вы мне|сейчас)){0,3} звоните|откуда звоните|по какому (?:поводу|вопросу) звоните|откуда (?:у вас )?мой (?:номер|телефон)|что вам нужно|что вы хотите)(?: |$)/.test(core)
 if(identity)return 'identity'
 // Don't interpret financial/product-specific questions, refusal or a change
 // of decision as a generic positive answer.
 if(/(?:^| )(?:не|нет|отмена|перезвоните)(?: |$)/.test(core)||/(?:кредит|договор|залог|платеж|погаш|процент|ставк|сумм|документ|заявк|оплат|подпис|банк|купил|продал|частн|тысяч|миллион|[0-9])/.test(core))return null
 const vehicle=/(?:^| )(?:машин[а-я]*|автомобил[а-я]*|авто)(?: |$)/.test(core)
 const genericInterest=/^(?:(?:да|ага|конечно|ну|в принципе|пока|еще) )*(?:(?:я|мы|мне|меня|нас) )?(?:интересу(?:ет|ют)|интересно|хочу купить|хочу|ищу|рассматриваю|подбираю|смотрю|нужна|нужен|нужно|планирую купить|хотел бы купить|хотела бы купить)(?: (?:меня|себе|новую|новый|другую|другой|любую|какую нибудь|машин[а-я]*|автомобил[а-я]*|авто|вариант[а-я]*|пока|еще|да)){0,7}$/.test(core)
 if(genericInterest&&(vehicle||/^(?:да |меня )?интересует$/.test(core)))return 'interest'
 if(/^(?:(?:да|ага|конечно|актуально|интересует|интересно|еще актуально|да актуально|да интересует|да интересно|да еще интересует|да я смотрел|да смотрел|да смотрела))$/.test(core))return 'interest'
 if(/(?:^| )(?:какие (?:есть )?(?:машины|автомобили|модели|варианты)|что можете предложить|что вы можете предложить|есть другие варианты|что есть в каталоге|помогите выбрать|не знаю что выбрать|подберите (?:машину|автомобиль)|какую машину посоветуете)(?: |$)/.test(core))return 'selection'
 return null
}
const stop=new Set(['что','как','для','мне','меня','можно','нужно','скажите','подскажите','какие','какой','свой','могу','хочу','когда','кредит','заявка'])
const terms=v=>new Set(norm(v).split(' ').filter(x=>x.length>=4&&!stop.has(x)).map(x=>x.slice(0,5)))
const contains=(query,phrase)=>(' '+query+' ').includes(' '+phrase+' ')
export function redactDemo(text) {
  return String(text??'').replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi,'[скрыто]')
    .replace(/\+?\d(?:[\s().-]*\d){5,}/g,'[скрыто]')
    .replace(/(?:паспорт|снилс|инн|код|номер заявки)\s*[:№]?\s*(?:[а-яa-z]+-?)?\d[а-яa-z0-9 -]{2,}/gi,'[скрыто]')
    .slice(0,1000)
}
export function parseGuide(source) {
  if(typeof source!=='string'||source.length>100_000)throw Error('Максимальный размер методички: 100 КБ.')
  let rows
  try{rows=JSON.parse(source)}catch{throw Error('Методичка должна быть массивом JSON. Скачайте учебный пример.')}
  if(!Array.isArray(rows)||!rows.length||rows.length>100)throw Error('Нужно 1–100 пунктов методички.')
  const ids=new Set()
  return rows.map(({id,topic,phrases,answer,nextStep,followup,sourceUrl,sourceDate}={})=>{
    if(typeof id!=='string'||!/^FAQ-[A-Z0-9-]{1,24}$/.test(id)||ids.has(id)||
      typeof topic!=='string'||!topic.trim()||topic.length>100||
      !Array.isArray(phrases)||!phrases.length||phrases.length>24||phrases.some(p=>typeof p!=='string'||!norm(p)||p.length>100)||
      typeof answer!=='string'||!answer.trim()||answer.length>500||
      typeof nextStep!=='string'||!nextStep.trim()||nextStep.length>220||
      (followup!==undefined&&(typeof followup!=='string'||!followup.trim()||followup.length>300)))throw Error('Некорректный пункт FAQ; проверьте id, topic, phrases, answer и nextStep.')
    // Imported factual guidance remains an explicitly fictional demonstration;
    // block unsafe requests/claims rather than publishing a financing offer.
    if(/(?:\d+(?:[.,]\d+)?\s*%|гарантиру(?:ем|ю)|\bодобрен\b|одобрение гарантировано|переведите деньги|сообщите (?:код|номер|паспорт))/i.test(answer+' '+nextStep+' '+(followup||'')))throw Error('Учебная методичка не должна содержать ставок, гарантий и инструкций по переводам или передаче персональных данных.')
    ids.add(id)
    return {id,topic:topic.trim(),phrases:phrases.map(norm),answer:answer.trim(),nextStep:nextStep.trim(),followup:followup?.trim()||'Я отмечу следующий шаг в учебной карточке для специалиста.',sourceUrl:typeof sourceUrl==='string'&&['https://www.tbank.ru/','https://helpdesk.bitrix24.ru/open/','https://www.bitrix24.ru/journal/','https://www.retailcrm.ru/blog/'].some(prefix=>sourceUrl.startsWith(prefix))?sourceUrl:null,sourceDate:typeof sourceDate==='string'?sourceDate:null}
  })
}
// Local semantic features for built-in guide topics; no generative model or network.
const concepts={
 'FAQ-01': ['покупка у частного продавца',q=>has(q,/частни|частн[а-яa-z]* лиц|частн[а-яa-z]* продав|с рук|без автосалон|не в салон|физическ[а-яa-z]* лиц|владельц|хозяин|обычн[а-яa-z]* человек/)&&has(q,/куп|покуп|приобрест|взять|брать|беру|продав|продаст|продает|автосалон|с рук/)],
 'FAQ-02': ['документы для залога',q=>has(q,/документ|бумаг|стс|свидетельств[а-яa-z]* о регистрац|свидетельство|регистраци[а-яa-z]* документ|фото/)&&has(q,/залог|покупк|купил|приобрел|предостав|переда|отправ|загруз|понадоб|нуж|оформ|собира/) ],
 'FAQ-03': ['срок передачи документов',q=>has(q,/документ|бумаг|стс|залог|свидетельств/)&&has(q,/сколько\s*(?:дней|времени|недель|месяцев)|в какой срок|до какого|крайний срок|к какому|когда|успеть|не опозда/)],
 'FAQ-04': ['изменение условий до подписания',q=>has(q,/подпис|договор/)&&has(q,/до подпис|перед подпис|не подпис|еще не заключ|пока не заключ|не заключал|не заключил|не оформил/) &&has(q,/меня|измен|поменя|передум|друг[а-яa-z]* сумм|больш[а-яa-z]* сумм|меньш[а-яa-z]* сумм|друг[а-яa-z]* срок|пересмотр|услови|поступят|получ/)],
 'FAQ-05': ['частичное досрочное погашение',q=>has(q,/частич|част[а-яa-z]* долг|сверх|побольш|лишн[а-яa-z]* (?:сумм|денег)|больше (?:платеж|обычн|план|положен|ежемесяч)|переплат|уменьш|сниз|меньше (?:плат|внос)|сократ[а-яa-z]* срок/)&&has(q,/погас|погаш|плат|внес|внос|график|ежемесяч|сократ[а-яa-z]* срок/)],
 'FAQ-06': ['полное досрочное погашение',q=>has(q,/полност|целиком|весь (?:долг|кредит)|всю (?:сумм|задолж)|закры|рассчитаться/)&&has(q,/досроч|раньше|кредит|долг|погас|задолж|сумм/) ],
 'FAQ-07': ['снятие залога после закрытия',q=>has(q,/залог|обременен|ограничен/)&&has(q,/сня|сним|убер|исчез|прекрат|закры|погас|погаш|освобод/)]
}
const has=(q,r)=>r.test(q)
const stopForeign=q=>has(q,/(?:процентн[а-яa-z]* ставк|ставк[а-яa-z]*|годовы[а-яa-z]* процент|одобр|отказ[а-яa-z]* кредит|шанс[а-яa-z]* получ|кредитн[а-яa-z]* истор|аванс|страхов|в наличии|стоимость машин|цена машин|стоимость автомобил|какой банк|ваш банк)/)
// Avoid routing an explicit negative intention to advice on how to perform it;
// retain valid pre-signing ("не подписал") and non-dealership ("не в салоне") facts.
const rejects=(id,q)=>{
 if(id==='FAQ-06')return has(q,/(?:не (?:хочу|собираюсь|планирую|буду|могу|надо|нужно) (?:полност[а-яa-z]* )?(?:закрыв|закры|погас)|не полност[а-яa-z]*|не весь долг|не всю сумм)/)||has(q,/(?:частич|част[а-яa-z]* долг|только част)/)&&!has(q,/полност|целиком|весь долг|весь кредит/)
 if(id==='FAQ-05')return has(q,/не частич|не часть долга|не хочу (?:частич[а-яa-z]* )?(?:погас|внос|плат)/)
 if(id==='FAQ-04')return has(q,/(?:уже|вчера) подписал|после подписан|подписал договор,? (?:но|и)/)&&!has(q,/не подпис/)
 if(id==='FAQ-01')return has(q,/не (?:хочу|буду|собираюсь|планирую) (?:покуп[а-яa-z]* |куп[а-яa-z]* |брать )?(?:у частн|с рук)/)
 return false
}
export function matchGuide(text,guide,context={}) {
 const q=norm(text), qWords=terms(q)
 if(!q||stopForeign(q))return null
 const scores=guide.map(item=>{
  if(rejects(item.id,q))return {item,score:0}
  let score=0
  for(const raw of item.phrases){
   const phrase=norm(raw),p=terms(phrase),common=[...p].filter(x=>qWords.has(x)).length
   if(contains(q,phrase))score=Math.max(score,10+Math.min(3,phrase.split(' ').length))
   else if(common>=2&&common>=Math.ceil(p.size*.75))score=Math.max(score,common)
  }
  const semantic=concepts[item.id]
  if(semantic&&norm(item.topic)===semantic[0]&&semantic[1](q))score=Math.max(score,8)
  // Timing questions on documents outrank similarly matching document content.
  if((item.id==='FAQ-02'||item.id==='FAQ-03')&&has(q,/сколько\s*(?:дней|времени|недель|месяцев)|в какой срок|до какого|когда|крайний срок|успеть/)&&!has(q,/какие (?:документ|бумаг)|что (?:нужно )?(?:предостав|отправ)/)&&!has(q,/ или /)){
    if(item.id==='FAQ-02')score=0
  }
  // Anaphora is allowed only after the actual source was selected earlier.
  if(context.lastFAQ?.id==='FAQ-02'&&item.id==='FAQ-03'&&norm(item.topic)===concepts['FAQ-03'][0]&&has(q,/^(?:а )?(?:сколько (?:на это |у меня )?(?:времени|дней)|в какой срок|до какого числа|когда нужно (?:это )?сделать)(?:\s|$)/))score=Math.max(score,9)
  if(context.lastFAQ?.id==='FAQ-05'&&item.id==='FAQ-06'&&norm(item.topic)===concepts['FAQ-06'][0]&&has(q,/^(?:а )?(?:если (?:потом |позже )?)?(?:а )?(?:полностью|целиком|всю сумму|весь долг)(?:\s|$)/))score=Math.max(score,9)
  // If explicitly asking about the effect on collateral after closure,
  // don't confuse it with instructions for closing the debt.
  if(item.id==='FAQ-06'&&has(q,/залог|обременен/)&&has(q,/сня|сним|убер|исчез|освобод|что с/))score=0
  return {item,score}
 }).filter(x=>x.score).sort((a,b)=>b.score-a.score)
 if(!scores.length)return null
 const [first,second]=scores
 if(second&&(first.score-second.score<=1||(has(q,/ или /)&&second.score>=8)))return {ambiguity:[first.item.topic,second.item.topic]}
 return first.item
}

const reply=(text,source=null,action='',escalated=false)=>({speaker:'operator',text,source,action,escalated})
export function startCall(caseId='DEMO-CALL-001',name='Учебный клиент',existingCard=null) {
  if(!/^DEMO-[A-Z0-9-]{1,50}$/.test(caseId))throw Error('Используйте идентификатор DEMO-…')
  const prior=existingCard?structuredClone(existingCard):null
  const welcome=prior?.viewedModel?'Здравствуйте! Поддержка по автокредитам. Вижу, вы смотрели '+prior.viewedModel+' на сайте. Подскажите, вы всё ещё рассматриваете эту машину или уже выбрали другую?':greeting
  return {caseId,name:redactDemo(name).slice(0,80),turns:[reply(welcome)],topics:[],unresolved:[],lastFAQ:null,escalated:false,ended:false,prior,interest:prior?structuredClone(prior):null}
}
export function handleTurn(call,text,guide) {
  if(call.ended)throw Error('Разговор завершён.')
  const original=String(text).trim()
  if(!original||original.length>1000)throw Error('Введите реплику до 1000 символов.')
  const input=redactDemo(original), q=norm(input)
  const intro=/^(?:(?:алло|здравствуйте|здрасте|добрый день|доброе утро|добрый вечер|привет) )*меня зовут ([а-я]{2,30})$/.exec(q)
  const intent=contactIntent(input),identity=intent==='identity'
  const stopRequest=/(?:^| )(?:не звоните|перестаньте звонить|не надо звонить|больше не звоните|не хочу разговаривать|прекратите разговор|закончим разговор|удалите мой номер)(?: |$)/.test(q)
  const noInterest=/(?:^| )(?:мне не интересно|мне неинтересно|мне это не нужно|больше не интересует|уже не актуально|уже неактуально|автомобиль больше не нужен|машину больше не ищу|я не заинтересован|я не заинтересована)(?: |$)/.test(q)&&!/(?:теперь интересует|другой автомобил|другую машин|но хочу|но интересует)/.test(q)
  const badTime=/(?:поздно.*звон|звон.*поздно|рано.*звон|звон.*рано|сейчас неудобно|неудобно говорить|сейчас не могу говорить|я занят(?:а)?|я на работе|не до разговора|не могу сейчас|не время для разговора)/.test(q)
  const reschedule=/(?:перезвоните|позвоните позже|позвоните завтра|давайте позже|давайте в другое время|поговорим позже|свяжитесь позже)/.test(q)
  // Capture only explicit, bounded time preferences, never create a real callback.
  const day=/(?:^| )(завтра|послезавтра|сегодня|на следующей неделе|в выходные|в понедельник|во вторник|в среду|в четверг|в пятницу|в субботу|в воскресенье|утром|днем|вечером|после обеда|до обеда)(?: |$)/.exec(q)?.[1]
  const hour=/(?:^| )(в|после|до) ([01]?\d|2[0-3])(?:[: ]([0-5]\d))?(?: |$)/.exec(q)
  const period=/(?:^| )(утром|днем|вечером|после обеда|до обеда)(?: |$)/.exec(q)?.[1]
  const wordsHour=/(?:^| )(в|после|до) (семь|восемь|девять|десять|одиннадцать|двенадцать|час|два|три|четыре|пять|шесть)(?: |$)/.exec(q)
  const time=hour?hour[1]+' '+hour[2]+(hour[3]?':'+hour[3]:''):wordsHour?wordsHour[1]+' '+wordsHour[2]:''
  const timing=[...new Set([day,period,time].filter(Boolean))].join(' ')
  const explicitTiming=!!timing&&(reschedule||badTime||call.awaitingTime===true)
  const smallTalk=!!intent||stopRequest||noInterest||badTime||reschedule||explicitTiming||!!intro||/^(?:(?:алло|здравствуйте|здрасте|добрый день|доброе утро|добрый вечер|привет|да) )*(?:меня слышно|вы меня слышите|слышно меня|вы слышите меня|слышите меня|слышно|алло)$/.test(q)||/^(?:алло|здравствуйте|здрасте|добрый день|доброе утро|добрый вечер|привет)$/.test(q)
  call.turns.push({speaker:'client',text:input,...(smallTalk?{smallTalk:true}:{})})
  if(smallTalk){
    const remember=(preference,next)=>{
      call.contactPreference={preference,nextAction:next}
      if(call.interest&&!call.interest.preferences.includes(preference))call.interest.preferences.push(preference)
      call.awaitingTime=false;call.ended=true
    }
    if(stopRequest||noInterest){
      const preference=stopRequest?'Не связываться по этому обращению':'Клиент сообщил, что интерес неактуален'
      remember(preference,'Завершить учебное обращение без повторного контакта.')
      const r=reply(stopRequest?'Понял вас, больше не беспокою. Всего доброго!':'Понял, спасибо, что уточнили. Не буду отвлекать. Хорошего дня!')
      call.turns.push(r);return r
    }
    if(explicitTiming){
      remember('Удобное время: '+timing,'Зафиксировать предпочтительное время в учебной карточке; реальный звонок не назначен.')
      const r=reply('Хорошо, отмечу, что вам удобнее '+timing+'. Спасибо, что подсказали. Хорошего дня!')
      call.turns.push(r);return r
    }
    if(badTime||reschedule){
      call.awaitingTime=true
      const r=reply('Извините, что побеспокоил в неудобное время. '+(call.interest?.currentModel&&/(?:поздно.*звон|звон.*поздно|рано.*звон|звон.*рано)/.test(q)?'Я консультант «АвтоЛинии», хотел уточнить ваш интерес к '+call.interest.currentModel+'. ':'')+'Когда вам было бы удобно поговорить?')
      call.turns.push(r);return r
    }
    if(identity){
      const model=call.interest?.currentModel,viewed=call.interest?.viewedModel
      const context=viewed?(viewed===model?'Вижу, вы ранее интересовались '+viewed+' на нашем учебном сайте. Подскажите, поиск автомобиля ещё актуален?':'Вижу, вы ранее смотрели '+viewed+', а сейчас интересуетесь '+model+'. Вы всё ещё рассматриваете этот вариант?'):'Подскажите, какой автомобиль вы рассматриваете или с чем вам помочь?'
      const r=reply('Добрый день! Я виртуальный консультант компании «АвтоЛиния». '+context)
      call.turns.push(r);return r
    }
    if(intent==='greeting'&&!intro){const r=reply(call.interest?.currentModel?'Здравствуйте! Я вас слышу. Хотел уточнить ваш интерес к '+call.interest.currentModel+'. Вам ещё актуален выбор автомобиля?':'Здравствуйте! Я вас слышу. Чем могу помочь?'); call.turns.push(r);return r}
    if(intent==='interest'||intent==='selection'){
      const model=call.interest?.currentModel
      const catalog=(call.catalog||[]).map(v=>v.model).filter(Boolean)
      let answer
      if(intent==='selection'&&catalog.length)answer='Могу предложить посмотреть '+catalog.join(', ')+'. Какой у вас приблизительный бюджет и какую машину вы предпочитаете?'
      else if(model)answer='Хорошо! Вижу, вам был интересен '+model+'. Вы хотите рассмотреть эту модель или подобрать другую?'
      else answer='Хорошо, давайте подберем автомобиль. Есть ли конкретная модель, которая вам нравится, и какой бюджет вы рассматриваете?'
      const r=reply(answer);call.turns.push(r);return r
    }
    const r=reply(intro?'Здравствуйте, '+intro[1][0].toUpperCase()+intro[1].slice(1)+'! Я голосовой помощник «Линии». Чем могу помочь?':'Да, вас хорошо слышно. Чем могу помочь?')
    call.turns.push(r);return r
  }
  let result,ack=''
  // Only explicit change updates interests, keeping viewed model and past browsing history.
  if(call.interest&&/(?:теперь интересует|теперь рассматриваю|сменил выбор на|выбрал другую машину)/.test(q)){
    const model=/\b(?:kia k5|toyota corolla|hyundai solaris|lada vesta)\b/i.exec(input)?.[0]
    if(model){
      const canonical={'kia k5':'Kia K5','toyota corolla':'Toyota Corolla','hyundai solaris':'Hyundai Solaris','lada vesta':'Lada Vesta'}[model.toLowerCase()]
      if(canonical!==call.interest.currentModel){call.interest.history.push('Клиент явно изменил выбор: '+call.interest.currentModel+' → '+canonical);call.interest.currentModel=canonical}
      if(/(?:^| )автомат(?: |$)|автоматическая коробка/.test(q)&&!call.interest.preferences.includes('Автоматическая коробка передач'))call.interest.preferences.push('Автоматическая коробка передач')
      ack='Понял, теперь рассматриваете '+canonical+(call.interest.preferences.includes('Автоматическая коробка передач')?', с автоматической коробкой передач. ':'. ')
    }
  }
  if(/^(?:до свидания|спасибо|на этом все|всего доброго|спасибо до свидания|благодарю)$/.test(q)){
    result=reply('Спасибо за звонок. Хорошего дня!',null,'Завершить учебный разговор.')
    call.ended=true
  }else if(/(?:скину|отправлю|вот|назову) (?:паспорт|снилс|код|номер)|скрыто/.test(q)){
    result=reply('Не передавайте паспортные данные, коды и личные номера. Здесь только учебные обращения. Для проверки реальной информации нужен защищённый официальный канал.',null,safeNext,true)
  }else if(/(?:перевед(?:ите|у)|оплат(?:ите|ить|а)|оформ(?:ите|ить)|подайте|подпиш(?:ите|у|у)) (?:заявку|кредит|деньги|платеж|платежи|договор)|(?:куда|на какой счет) переводить/.test(q)){
    result=reply('Я не оформляю кредит, не принимаю платежи и не выполняю финансовых действий. В этой демонстрации доступна только консультация по учебной методичке.',null,safeNext,true)
  }else if(/^(?:а дальше|что дальше|а что дальше|какой следующий шаг|следующий шаг|и что теперь|что теперь|а потом)$/.test(q)&&call.lastFAQ){
    result=reply(call.lastFAQ.followup,call.lastFAQ.id,call.lastFAQ.nextStep)
  }else if(/^(?:повторите|еще раз|не расслышал|не расслышала)$/.test(q)){
    const prev=call.turns.findLast(x=>x.speaker==='operator')
    result=reply(prev.text,prev.source,prev.action,prev.escalated)
  }else{
    const hit=matchGuide(input,guide,{lastFAQ:call.lastFAQ})
    if(hit?.ambiguity){
      result=reply('Уточните, пожалуйста: '+hit.ambiguity.join(' или ')+'?',null,'Уточнить тему обращения.')
    }else if(hit){
      call.lastFAQ=hit
      if(!call.topics.some(x=>x.id===hit.id))call.topics.push({id:hit.id,topic:hit.topic,nextStep:hit.nextStep,sourceUrl:hit.sourceUrl,sourceDate:hit.sourceDate})
      result=reply(ack+hit.answer,hit.id,hit.nextStep)
    }else if(ack){
      result=reply(ack+'Уточните, вас интересуют условия покупки или оформления кредита?',null,'Уточнить цель обращения.')
    }else{
      call.unresolved.push(input)
      result=reply(fallback,null,safeNext,true)
    }
  }
  if(result.escalated)call.escalated=true
  call.turns.push(result)
  return result
}
export function cardFor(call,{finish=false}={}) {
  const sources=call.topics.map(({id,topic,sourceUrl,sourceDate})=>({id,topic,sourceUrl,sourceDate}))
  const actions=[...new Set(call.topics.map(x=>x.nextStep))]
  if(call.contactPreference)actions.push(call.contactPreference.nextAction)
  if(call.unresolved.length)actions.push(safeNext)
  if(call.escalated&&!actions.length)actions.push(safeNext)
  return {
    id:call.caseId,
    client:call.name,
    ...(call.prior?{previousCard:call.prior,currentCard:call.interest}:{}),
    ...(call.contactPreference?{contactPreference:call.contactPreference.preference}:{}),
    mode:'УЧЕБНАЯ CRM • не реальная заявка',
    status:finish||call.ended?(call.escalated?'Требуется сотрудник':'Учебный разговор завершён'):'В работе',
    topic:sources.map(x=>x.topic).join('; ')||(call.contactPreference?'Предпочтение связи':'Тема уточняется'),
    facts:call.turns.filter(t=>t.speaker==='client'&&!t.smallTalk).map(t=>'Со слов клиента: '+t.text),
    summary:sources.length?'Обсуждались: '+sources.map(x=>x.topic).join('; ')+'.'+(call.unresolved.length?' Не найден ответ на '+call.unresolved.length+' вопрос(а).':''):(call.contactPreference?'Клиент сообщил предпочтение: '+call.contactPreference.preference+'.':'Тема не подтверждена методичкой; требуется уточнение.'),
    sources,
    unresolved:call.unresolved.slice(),
    nextAction:actions.join(' ')||'Завершить учебную карточку.',
    loanApplicationCreated:false,
    realContactScheduled:false
  }
}
export function saveLocalCard(journal,card) {
  if(!card.id.startsWith('DEMO-')||card.loanApplicationCreated!==false||card.realContactScheduled!==false)
    throw Error('Разрешены только учебные карточки.')
  return [card,...journal.filter(x=>x.id!==card.id)].slice(0,100)
}

/** Only match the exact completed synthetic scenario, including all FAQ source IDs. */
export function chooseRecording(call,recordings,compact=[]){
 if(!call||!call.ended||!Array.isArray(recordings)||!Array.isArray(compact))return null
 const match=recordings.find(r=>r.caseId===call.caseId&&Array.isArray(r.segments)&&r.segments.length===call.turns.length&&r.segments.every((s,i)=>s.speaker===call.turns[i].speaker&&s.text===call.turns[i].text&&(s.source||null)===(call.turns[i].source||null)))
 const caseNum=/^DEMO-CALL-00([123])$/.exec(call.caseId)?.[1]
 if(!match||!caseNum||match.file!==('LINIA-AUTOLOAN-CALL-0'+caseNum+'.wav'))return null
 const compressed=compact.find(x=>x.file===match.file.replace(/\.wav$/,'.mp3')&&/^[a-f0-9]{64}$/.test(x.sha256)&&Number.isFinite(x.duration_s)&&x.duration_s>0)
 return compressed?{file:compressed.file,duration_s:compressed.duration_s}:{file:match.file,duration_s:match.duration_s}
}
