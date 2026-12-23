import {planNetworkTurn,clarifyUncertainNetwork} from '../network-dialogue.mjs'

export const examples = [
  ['Сколько стоит подключение?|Цена подключения|Стоимость подключения', 'Подключение бесплатное. Оплачивается только выбранный тариф.'],
  ['Какие есть тарифы?|Сколько стоит тариф?|Тарифы', 'В учебном примере «Старт» стоит 490 рублей в месяц, а «Команда» — 990 рублей.'],
  ['Какой график работы?|Когда вы работаете?|Часы работы', 'С понедельника по пятницу с девяти до восемнадцати по Москве.'],
  ['Как подключиться?|Как оформить заявку?', 'Оставьте заявку в личном кабинете в разделе «Подключение».'],
  ['Можно попробовать бесплатно?|Пробный период', 'Тестовый период длится семь дней.']
].map(([q,a])=>({q,a}))

export function parseBook(source) {
  const clean=source.trim()
  const rows=clean.startsWith('[') ? JSON.parse(clean) : clean.split(/\r?\n/).filter(s=>s.trim()).map(line=>{
    const m=line.match(/^(.*?)\s*(?:=>|\t)\s*(.+)$/)
    if(!m) throw Error('Каждая строка должна содержать вопрос => ответ')
    return {q:m[1],a:m[2]}
  })
  if(!Array.isArray(rows)||!rows.length||rows.length>1000) throw Error('Нужно от 1 до 1000 ответов')
  return rows.map(({q,a,steps})=>{
    if(typeof q!=='string'||typeof a!=='string'||!norm(q)||!a.trim()||q.length>300||a.length>1200)
      throw Error('Проверьте поля q (до 300 символов) и a (до 1200 символов)')
    const item={q:q.trim(),a:a.trim()}
    if(steps!==undefined){
      if(!Array.isArray(steps)||steps.length>8||steps.some(s=>typeof s!=='string'||!s.trim()||s.length>400||
        s.split('=>').length>2||s.split('=>').some(part=>!norm(part))||s.includes('=>')&&s.split('=>')[0].length>100))
        throw Error('Укажите до 8 шагов по 400 символов. Для условия используйте «вариант => действие».')
      if(steps.length)item.steps=steps.map(s=>s.trim())
    }
    return item
  })
}
const norm=s=>s.toLowerCase().replaceAll('ё','е').replace(/[^а-яa-z0-9]+/g,' ').trim()
// VAD fires before the words are known. Freeze the current playback position
// while deciding if the caller is taking the floor or just listening.
export function turnListener(){
  let paused=false,quietMs=0
  const reset=()=>{paused=false;quietMs=0}
  return {reset,get paused(){return paused},next(result,playing,ms=100){
    if(!playing){reset();return 'normal'}
    const text=norm(result.text||'')
    if(!paused&&!result.speech&&!text)return 'normal'
    if(result.final&&text&&!/^(?:у ?гу|ага|мгм|мгу|угу угу|ага ага|да да слушаю|я слушаю|да слушаю|слушаю вас|понятно продолжайте|угу продолжайте)$/.test(text)){
      reset()
      return 'interrupt'
    }
    if(result.final){
      reset()
      return 'continue'
    }
    quietMs=result.speech?0:quietMs+ms
    if(quietMs>=1100){
      reset()
      return 'continue'
    }
    paused=true
    return 'pause'
  }}
}
const words=s=>new Set(norm(s).split(' ').filter(x=>x.length>2).map(x=>x.slice(0,5)))
// Keep negations, numbers and product names. Only remove conversational filler.
function plainQuestion(query){
  return query.replace(/^(?:(?:здравствуйте|добрый день|доброе утро|добрый вечер|алло|ну вот|подскажите мне|скажите мне|скажите|подскажите|пожалуйста|а можно узнать|хочу узнать|не подскажете|мне интересно) )+/,'')
    .replace(/ (?:пожалуйста|если можно)$/,'').trim()
}
export function redact(text){
  return text.replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi,'[почта]')
    .replace(/\+?\d(?:[\s().-]*\d){6,}/g,'[номер]')
}
export function speechParts(text,quick=false){
  const digits=['ноль','один','два','три','четыре','пять','шесть','семь','восемь','девять']
  const spell=n=>Array.from(n,d=>digits[Number(d)]).join(' ')
  const months=['января','февраля','марта','апреля','мая','июня','июля','августа','сентября','октября','ноября','декабря']
  const names={'wi-fi':'вай фай','wifi':'вай фай','vpn':'ви пи эн','sms':'эс эм эс','pdf':'пэ дэ эф','usb':'ю эс би','qr':'ку ар','sim':'сим','ip':'ай пи','pin':'пин','api':'эй пи ай'}
  const spoken=text
    .replace(/(^|[\s«(])(wi-?fi|vpn|sms|pdf|usb|qr|sim|ip|pin|api)(?=$|[\s».,!?:)-])/gi,(_,before,k)=>before+names[k.toLowerCase()])
    .replace(/(?<![\d.])(\d{1,2})\.(\d{1,2})\.(20\d{2})(?![\d.]?\d)/g,(source,d,m,y)=>{
      if(+d<1||+m<1||+m>12||+d>new Date(+y,+m,0).getDate())return source
      return Number(d)+' '+months[Number(m)-1]+' '+y+' года'
    })
    .replace(/(^|[\s(])([01]?\d|2[0-3]):([0-5]\d)(?![\d:])/g,(_,before,h,m)=>{
      const minutes=+m===0?' ровно':+m<10?' ноль '+Number(m):' '+m
      return before+Number(h)+minutes
    })
    .replace(/(^|[\s(])(\+7|8)[ -]?\(?(\d{3})\)?[ -]?(\d{3})[ -]?(\d{2})[ -]?(\d{2})(?!\d)/g,
      (_,before,prefix,a,b,c,d)=>before+(prefix==='8'?'восемь':'плюс семь')+', '+[a,b,c,d].map(spell).join(', '))
    .replace(/(код(?:а|ом)?|номер заявки|номер обращения)\s+(\d{3,10})(?![.\d-]\d)/gi,(_,label,n)=>label+' '+spell(n))
    .replace(/\b([0-9]+)\s*₽/g,(_,n)=>{
    const tail=Number(n.slice(-2)),unit=tail%10
    const noun=tail>=11&&tail<=14?'рублей':unit===1?'рубль':unit>=2&&unit<=4?'рубля':'рублей'
    return n+' '+noun
  }).replace(/(^|[\s«(])CRM(?=$|[\s».,!?:)])/gi,'$1си эр эм')
    .replace(/(^|[\s«(])IT(?=$|[\s».,!?:)])/g,'$1ай ти')
  const groups=[]
  for(const sentence of spoken.trim().split(/(?<=[.!?…])\s+(?=[А-ЯЁA-Z0-9«])/u)){
    if(quick===true&&!groups.length&&sentence.length>70){
      // A clause boundary is preferable to a pause inside a name, date or code.
      const boundary=/^(.{24,60}?(?:[;:]|, (?=затем |после |чтобы |если |потом |далее |а затем )))(?=\s|[а-яё])/iu.exec(sentence)
      if(boundary&&sentence.length-boundary[0].length>=20&&!/\d/.test(boundary[0])){
        groups.push(boundary[0].trim(),sentence.slice(boundary[0].length).trim())
        continue
      }
    }
    const min=quick===true&&groups.length===1?10:22
    if(groups.length&&groups.at(-1).length<min)groups[groups.length-1]+=' '+sentence
    else groups.push(sentence)
  }
  return groups
}
// Keep short connected sentences in one synthesis pass. Never join across
// a question or an unfinished clause. Long instructions can still stream.
export function dialogueParts(text){
  const parts=[]
  for(const sentence of speechParts(text,true)){
    const last=parts.at(-1)
    if(last&&/[.!]$/.test(last)&&last.length+sentence.length<76&&
       (last.length<32||sentence.length<23)&&!/[?]/.test(last))
      parts[parts.length-1]+=' '+sentence
    else parts.push(sentence)
  }
  return parts
}
// Conservative veto only. Agreement here never authorizes an action or a ticket closure.
export function topicCompatible(text,question){
  const source=norm(text),title=norm(question.split('|')[0])
  const requested=s=>{
    const goal=new Set()
    const commands=s.split(' ')
    const has=(p)=>p.test(s)
    for(const [i,w] of commands.entries()){
      const before=commands.slice(Math.max(0,i-3),i).join(' ')
      if(/(?:^| )не(?: хочу| нужно| надо| требуется| собираюсь| стоит)?$/.test(before))continue
      if(/^(?:включ|разреш|подключ|активир|возобнов|вернут)/.test(w))goal.add('on')
      if(/^(?:отключ|выключ|запрет|убрат|деактивир)/.test(w))goal.add('off')
      if(/^(?:отмен|отказат|отказа|отказыва|расторг|отписат|аннулир)/.test(w))goal.add('cancel')
      if(/^(?:купит|покуп|приобрест|приобрет|продлит|продлен|подписат|оформ|оформл)/.test(w))goal.add('buy')
      if(/^(?:удалит|удален|стерет|деинстал)/.test(w))goal.add('delete')
      if(/^(?:установ|скачат|поставит|загрузит)/.test(w))goal.add('install')
      if(/^(?:обновит|обновлен)/.test(w))goal.add('update')
    }
    if(has(/не хочу (?:больше )?получать|слишком много (?:уведомлен|оповещен)/))goal.add('off')
    if(has(/не приходят|перестали приходить|не получаю/))goal.add('on')
    if(has(/статус|на каком этапе|ход рассмотрения/))goal.add('status')
    if(has(/возврат|верн(?:ите|уть) деньги|возмест/))goal.add('refund')
    return goal
  }
  const wants=requested(source),offers=requested(title)
  const conflicts=(a,b)=>wants.has(a)&&offers.has(b)&&!offers.has(a)
  if(conflicts('on','off')||conflicts('off','on')||conflicts('cancel','buy')||conflicts('buy','cancel'))return false
  if(conflicts('cancel','status')||conflicts('delete','install')||conflicts('delete','update')||conflicts('update','delete')||conflicts('install','delete'))return false
  if(wants.has('refund')&&!offers.has('refund')&&/счет|квитанц|скачат/.test(title))return false
  if(wants.has('delete')&&/аккаунт|профил|учетн/.test(source)&&/парол|сброс/.test(title)&&!offers.has('delete'))return false
  return true
}
export function modelPayload(p,mask=true){
  const clean=s=>mask?redact(s):s
  return {complex:p.complex,...(p.branch?{branch:true}:{}),text:clean(p.text),history:p.history.map(x=>({...x,text:clean(x.text)})),
    candidates:p.candidates.map(({q,a})=>({q:clean(q),a:clean(a)}))}
}
function diagnosticSteps(item){
  return (item?.steps||[]).map((line,i)=>{
    const parts=line.split('=>')
    return {i,keys:parts.length===2?parts[0].split('|').map(norm).filter(Boolean):[],answer:parts.at(-1).trim()}
  })
}
// Match the complete approved question plus one explicit device or context.
// Never infer a device just because the previous customer mentioned one.
function directStep(clean,book,accept=(q,left)=>plainQuestion(norm(q))===left){
  if(!clean)return null
  const phrase=' '+clean.replace(/^у меня /,'')+' '
  const matches=[]
  for(const item of book){
    if(!item.steps?.length)continue
    for(const step of diagnosticSteps(item)){
      const hit=step.keys.some(k=>{
        const key=' '+k+' '
        if(!phrase.includes(key)||phrase.includes(' не '+k+' '))return false
        const left=phrase.replace(key,' ').trim()
        return left&&item.q.split('|').some(q=>accept(q,left))
      })
      if(hit)matches.push({item,step})
    }
  }
  if(!matches.length)return null
  if(matches.length>1)return {route:'Конфликт',answer:'Нашлось несколько инструкций. Уточните, какое действие вы хотите выполнить и в каком разделе?'}
  const {item,step}=matches[0]
  return {route:'Диагностика',answer:step.answer,solution:true,diagnosis:{q:item.q,used:[step.i]}}
}
// An attempted action is evidence only when the caller says they actually did it.
// Match a past-tense verb and a shared object from an approved instruction.
const actionFamilies=[
  [/^(?:перезагрузил|перезапустил|перезапускал|перезагружал)[аи]?$/, /^(?:перезагруз|перезапус|перезагруж)/],
  [/^(?:очистил|чистил|почистил)[аи]?$/, /^(?:очист|почист)/],
  [/^(?:обновил|обновлял)[аи]?$/, /^обнов/],
  [/^(?:проверил|проверял)[аи]?$/, /^проверь|^провер/],
  [/^(?:сбросил|сбрасывал)[аи]?$/, /^сброс/],
  [/^(?:включил|включал|разрешил)[аи]?$/, /^(?:включ|разреш)/],
  [/^(?:отключил|отключал|выключил)[аи]?$/, /^(?:отключ|выключ)/],
  [/^(?:переустановил|переустанавливал)[аи]?$/, /^переустанов/]
]
function triedActions(s,steps){
  if(/(?:^| )(?:если|чтобы|как мне|не могу|не удалось|не получилось|не стал|не пробовал|не хочу|не буду)(?: |$)/.test(s))return []
  const parts=s.replaceAll('кеш','кэш').split(' ')
  const tried=[]
  for(const [past,root] of actionFamilies){
    const i=parts.findIndex(w=>past.test(w))
    if(i<0||parts.slice(Math.max(0,i-3),i).includes('не'))continue
    const objects=parts.slice(Math.max(0,i-3),i+4).filter(w=>w.length>=3&&!root.test(w)&&
      !/^(?:мне|меня|все|уже|раз|это|так|вот|еще|тоже|сам|без|снова|опять|помог|проб|этот|для|или|потом|вчера|сейчас|сегодня)/.test(w))
    const relevant=steps.filter(step=>{
      const words=norm(step.answer).replaceAll('кеш','кэш').split(' ')
      return words.some(w=>root.test(w))&&objects.some(o=>words.some(w=>w.slice(0,5)===o.slice(0,5)))
    })
    if(relevant.length===1)tried.push(relevant[0].i)
  }
  return [...new Set(tried)]
}
function attemptedOpening(text,book){
  const parts=text.split(/[,;.!?]+/u).map(v=>plainQuestion(norm(v)).replace(/^у меня /,'')).filter(Boolean)
  if(parts.length===1&&parts[0].includes(' уже ')){
    const p=parts[0]
    const prefixes=book.filter(x=>x.steps?.length).flatMap(x=>x.q.split('|').map(q=>plainQuestion(norm(q))))
      .filter(q=>q&&p.startsWith(q+' ')).sort((a,b)=>b.length-a.length)
    if(prefixes.length)parts.splice(0,1,prefixes[0],p.slice(prefixes[0].length+1))
  }
  if(parts.length<2||parts.length>5)return null
  const topics=parts.flatMap(p=>book.filter(x=>x.q.split('|').some(q=>plainQuestion(norm(q))===p)))
  if(topics.length!==1||!topics[0].steps?.length)return null
  const item=topics[0],actions=[{i:-1,answer:item.a},...diagnosticSteps(item)]
  const rest=parts.filter(p=>!item.q.split('|').some(q=>plainQuestion(norm(q))===p))
  if(rest.some(p=>!triedActions(p,actions).length&&!/^(?:но )?(?:не помогло|не сработало|без изменений|все равно не работает)$/.test(p)))return null
  const already=rest.flatMap(p=>triedActions(p,actions))
  if(!already.includes(-1))return null
  const diagnosis={q:item.q,used:[],skipped:[...new Set(already.filter(i=>i>=0))],baseTried:true}
  return supportFeedback('Не помогло',[{solution:true,answer:item.a,diagnosis}],book)
}
// A local model may propose a known branch. Only an explicit confirmation
// can apply it. The model cannot write the answer, status or CRM fields.
export function resolveDiagnosis(p,r){
  if(!p.branch)return r
  const {fallback,options}=p.branch
  const {input,output,trace,requests,partial}=r
  const stats={input,output,trace,requests,partial}
  const choice=Number.isInteger(r.branchIndex)&&options[r.branchIndex]
  if(!choice)return {...fallback,...stats}
  return {...fallback,...stats,answer:'Правильно понимаю, что подходит вариант «'+choice.key+'»?',
    diagnosis:{...fallback.diagnosis,pending:choice.i,choices:['Да','Нет']}}
}
// Full utterance matches only. Keep explicit company wording ahead of these
// equivalents, and never turn a question about disabling into one about enabling.
function spokenEquivalent(s){
  if(s==='как включить уведомление')return 'как включить уведомления'
  if(/^(?:я |мне |у меня )?(?:не получаю уведомления|не получаю уведомлений|перестали приходить уведомления|не приходят уведомления|не приходят оповещения|уведомления не приходят|уведомления перестали приходить|пропали уведомления|уведомления пропали)$/.test(s))return 'не приходят уведомления'
  if(/^(?:как|где) (?:мне )?(?:посмотреть|узнать|проверить|увидеть) статус (?:моей заявки|заявки|моего обращения|обращения)$/.test(s))return 'как проверить статус заявки'
  if(/^(?:где (?:находятся |найти )?настройки уведомлений|где настроить уведомления)$/.test(s))return 'где настроить уведомления'
  return s
}
// Cache only derived book data. Never reuse a previous caller's decision.
const questionRows=new WeakMap()
function indexedRow(item){
  let row=questionRows.get(item)
  if(!row||row.q!==item.q||row.a!==item.a){
    const raw=item.q.split('|').map(v=>norm(v))
    row={q:item.q,a:item.a,raw,clean:raw.map(v=>plainQuestion(v))}
    questionRows.set(item,row)
  }
  return row
}
function spokenMatch(clean,book){
  const phrase=spokenEquivalent(clean)
  const matches=book.filter(row=>/уведомлен|оповещен|статус/i.test(row.q)&&indexedRow(row).clean.some(q=>spokenEquivalent(q)===phrase))
  if(matches.length===1)return {route:'Библиотека',answer:matches[0].a,clip:matches[0].id}
  if(matches.length>1)return {route:'Конфликт',answer:'Уточните, пожалуйста, о каком разделе идёт речь?'}
  return directStep(clean,book,(q,left)=>spokenEquivalent(plainQuestion(norm(q)))===spokenEquivalent(left))
}
function refusesCalls(s){
  return /(?:^| )не (?:(?:надо|нужно|стоит|больше|мне|сюда) ){0,3}(?:звони|перезвони|перезванива|названива|набирай)|уберите мой номер|отказываюсь/.test(s)
}
export function plan(text,book,history=[]) {
  const query=norm(text)
  const fixed=(answer,status)=>({answer,status,route:'Сценарий'})
  const prev=history.at(-1)
  if(refusesCalls(query)||/не интересно|неинтересно/.test(query)) return {...fixed('Понял, завершаю разговор. Всего доброго.','Отказ'),doNotCall:true}
  if(/перезвоните|перезвони |неудобно говорить/.test(query)) return fixed('Хорошо, отмечу просьбу о повторном звонке.','Перезвонить')
  if(/плохо слыш|пропадает звук|связь плох|плохая связь|заикается/.test(query)) return {...fixed('Кажется, связь прерывается. Повторите, пожалуйста, последнюю фразу.'),connection:true}
  if(/к оператору|позовите|с наставником|с человеком|соедините/.test(query)) return fixed('Перевод на человека недоступен. Я могу продолжить диагностику. Что у вас произошло?')
  if(prev?.clarify&&!prev.interrupted){
    if(/^(да|ага|верно|точно|да верно|именно|все верно|да именно так)$/.test(query)){
      const item=book.find(x=>x.q===prev.clarify.q&&x.a===prev.clarify.a)
      if(item)return {answer:item.a,clip:item.id,route:'Библиотека'}
      return reserve
    }
    if(/^(нет|не то|не так|другое|неверно)$/.test(query))
      return fixed('Уточните, пожалуйста, что именно вы хотите узнать?')
  }
  if(/^(повторите|еще раз|не расслышал[аи]?|можно еще раз|повтори)( пожалуйста)?$/.test(query)){
    const last=history.findLast(t=>!t.user&&t.answer&&!t.status)
    if(last)return {answer:last.answer,clip:last.clip,clarify:last.clarify,diagnosis:last.diagnosis,topics:last.topics,solution:last.solution,route:last.solution?'Библиотека':'Повтор'}
    return fixed('Что именно повторить?')
  }
  if(/^(секунду|секундочку|подождите|минутку|подожди)( пожалуйста)?$/.test(query))return {...fixed('Конечно, подожду.'),hold:true}
  if(/^(вы|ты) (робот|бот|человек|искусственный интеллект)/.test(query))return fixed('Я виртуальный оператор. Уточняю причину проблемы и подбираю решение по базе знаний.')
  if(/^(привет|здравствуйте|добрый день|алло)$/.test(query)) return fixed('Здравствуйте! Какой у вас вопрос?')
  const clean=plainQuestion(query)
  const hits=book.filter(x=>{
    const row=indexedRow(x)
    return query&&row.raw.includes(query)||clean&&row.clean.includes(clean)
  })
  if(hits.length>1&&new Set(hits.map(x=>x.a)).size>1)
    return {answer:'Есть несколько вариантов. Уточните, в каком разделе вы работаете и что видите на экране?',route:'Конфликт'}
  if(hits.length) return {answer:hits[0].a,clip:hits[0].id,route:'Библиотека'}
  if(clean.startsWith('у меня ')){
    const issue=clean.slice(7)
    const rows=book.filter(x=>indexedRow(x).raw.includes(issue))
    if(rows.length===1)return {answer:rows[0].a,clip:rows[0].id,route:'Библиотека'}
  }
  const specific=directStep(clean,book)
  if(specific)return specific
  if(/уведомлен|оповещен|статус/.test(clean)){
    const spoken=spokenMatch(clean,book)
    if(spoken)return spoken
  }
  const tried=attemptedOpening(text,book)
  if(tried)return tried
  // Only queue several topics when every fragment has a unique approved answer.
  const parts=text.toLowerCase().split(/(?:[?;!]+\s*|\s+(?:и еще|и ещё|а также|и)\s+)/u)
    .map(x=>plainQuestion(norm(x)).replace(/^(?:и еще |а также |и )/,'')).filter(Boolean)
  if(parts.length>1&&parts.length<=5){
    const topics=parts.map(part=>book.filter(x=>indexedRow(x).clean.includes(part)))
    if(topics.every(rows=>rows.length===1)){
      const [first,...rest]=[...new Set(topics.map(rows=>rows[0]))]
      return {answer:first.a,clip:first.id,route:'Библиотека',solution:true,topics:rest.map(x=>x.q)}
    }
  }
  if(/^(дорого|это дорого|слишком дорого|для меня дорого|есть дешевле|дороговато)$/.test(query)){
    const alternatives=book.filter(x=>/эконом|дешев|доступн.*тариф|скидк/.test(norm(x.q)))
    if(alternatives.length===1)return {route:'Уточнение',answer:'Понимаю. Рассказать про такой вариант — «'+alternatives[0].q.split('|')[0]+'»?',clarify:{q:alternatives[0].q,a:alternatives[0].a}}
    return fixed('Понимаю. Какой тариф вы рассматриваете и что для вас важно?')
  }
  if(/^(я подумаю|надо подумать|мне надо подумать|я пока не готова?)$/.test(query))
    return fixed('Конечно. Остались вопросы или на этом закончим?')
  if(/^(на этом все|закончим|до свидания|спасибо не надо)$/.test(query))return fixed('Спасибо за разговор. Всего доброго.','Отказ')
  const complex=text.length>100|| (text.match(/\?/g)||[]).length>1 || /сравн|отлич|почему|если |исключен|жалоб|рассчит|объясн|подойдет|выгодн|несколько|разниц|однако|при этом|а что|а для/.test(query)
  const tokens=words(text+' '+history.filter(x=>x.user).slice(-1).map(x=>x.text.slice(0,120)).join(' '))
  const scored=book.map(item=>{
    const row=indexedRow(item)
    const w=row.tokens??=words(item.q+' '+item.a)
    return {item,score:[...tokens].filter(t=>w.has(t)).length}
  }).sort((a,b)=>b.score-a.score)
  const top=scored.filter(x=>x.score).slice(0,complex?5:3)
  const candidates=(top.length?top:scored.slice(0,3)).map(({item})=>({q:item.q,a:item.a}))
  return {complex,candidates,history:history.slice(-4).map(x=>({role:x.user?'client':'assistant',text:x.text.slice(0,350)})),text}
}
export const reserve={route:'Резерв',answer:'Уточните, пожалуйста, что вы хотели сделать и на каком шаге возникла проблема?'}
export function hearingCheck(text,recognition,history){
  if(!recognition?.uncertain||refusesCalls(norm(text)))return null
  const prev=history.findLast(t=>!t.user&&!t.connection&&!t.hold&&t.route!=='Пауза')
  const question=prev?.solution?'Уточните, пожалуйста, проблема решена или всё ещё осталась?':
    prev?.diagnosis?.choices?.length?'Какой вариант вы назвали — '+new Intl.ListFormat('ru',{type:'disjunction'}).format(prev.diagnosis.choices)+'?':
    'Я не расслышал часть фразы. Повторите, пожалуйста, последний вопрос.'
  return {route:'Проверка связи',answer:question,connection:true}
}

// The local text preview uses the same conservative network reasoning as the
// phone flow. Keep ordinary FAQs and call-control decisions unchanged; an
// uncertain transcription can only ask for clarification, never create facts.
export function planBrowserTurn(text,book,history,recognition,{support=false}={}){
  const hearing=hearingCheck(text,recognition,history)
  if(hearing){
    const prior=history.findLast(t=>!t.user&&!t.connection&&!t.hold&&t.route!=='Пауза')
    if(support&&!prior?.solution&&!prior?.diagnosis?.choices?.length)
      return clarifyUncertainNetwork(text,recognition,history)||hearing
    return hearing
  }
  const ordinary=supportFeedback(text,history,book)||plan(text,book,history)
  if(!support||ordinary.status||ordinary.confirmed||ordinary.doNotCall||ordinary.hold||ordinary.connection||ordinary.route==='Сценарий')
    return ordinary
  return planNetworkTurn(text,history)||ordinary
}

// Preserve the complete transcript in turns; the editable card comment should
// communicate the latest evidence and the actual question to be answered next.
export function browserTicketSummary(turns,{support=false}={}){
  const transcript=()=>turns.filter(t=>t.user).map(t=>t.uncertain?'[неразборчиво]':t.text).join(' · ').slice(-1900)
  const last=turns.at(-1), facts=last?.network?.facts
  if(!support||!facts?.active||last.user||last.interrupted)return transcript()
  const step='Следующий вопрос: '+last.text
  if(facts.correctionPending)return 'Клиент уточняет прежние сведения; текущие результаты требуют подтверждения. '+step
  const devices={laptop:'Ноутбук',phone:'Телефон',computer:'Компьютер',tablet:'Планшет'}
  const networks={wifi:'Wi-Fi','office-wifi':'офисный Wi-Fi','guest-wifi':'гостевой Wi-Fi','different-wifi':'другой Wi-Fi',mobile:'мобильная сеть',wired:'кабель',hotspot:'точка доступа'}
  const networkLabel=n=>networks[n]||'сеть не уточнена'
  const result=r=>r==='works'?'сайт открывается':r==='fails'?'сайт не открывается':null
  const evidence=[]
  for(const [device,info] of Object.entries(facts.devices)){
    const observation=facts.observations.find(x=>x.device===device&&x.network===info.network)
    const name=devices[device]||'Устройство'
    if(observation&&result(observation.result))evidence.push(`${name} (${networkLabel(info.network)}): ${result(observation.result)}`)
    else if(info.network)evidence.push(`${name} (${networkLabel(info.network)}): результат не уточнён`)
  }
  for(const [net,outcome] of Object.entries(facts.otherSites)){
    if(outcome==='works'||outcome==='fails')evidence.push(`Другие сайты (${networkLabel(net)}): ${outcome==='works'?'открываются':'не открываются'}`)
  }
  if(facts.browser?.result==='works')evidence.push(`${facts.browser.kind==='private'?'В приватном окне':'В другом браузере'}: сайт открывается`)
  if(facts.extensionsTried)evidence.push('Клиент сообщает о проверке расширений')
  if(facts.cacheTried)evidence.push('Клиент сообщает о проверке кеша')
  return [evidence.length?'Со слов клиента: '+evidence.join('; ')+'.':'Недостаточно сведений о доступности сайта.',step].join(' ').slice(0,1000)
}

export const supportExamples=[
  {q:'Как проверить статус заявки?|Где посмотреть статус заявки?',a:'В учебном кабинете откройте «Поддержка», затем «Мои заявки». Последний статус указан рядом с номером обращения.',
    steps:['Проверьте, что вошли в тот же аккаунт, из которого отправили заявку.','Если включён фильтр по датам, сбросьте его и найдите заявку по номеру.']},
  {q:'Как сообщить об ошибке?|Как отправить отчёт об ошибке?',a:'В учебном кабинете выберите «Поддержка» и «Новая заявка». Напишите, что произошло и в какое время. Не прикладывайте пароли или личные данные.',
    steps:['Проверьте, заполнены ли все обязательные поля формы.','Если прикрепляли файл, сохраните текст и попробуйте отправить его без вложения.']},
    {q:'Как включить уведомления?|Где настроить уведомления?|Не приходят уведомления|Перестали приходить уведомления|Уведомления не приходят|Почему не приходят уведомления?',a:'Откройте в профиле «Уведомления» и отметьте нужные события.',
    steps:['в браузере|браузер|браузере => Тогда откройте настройки сайта рядом с адресной строкой. Разрешите уведомления и обновите страницу.',
      'на телефоне|телефон|телефоне|смартфоне => В настройках телефона выберите приложение и проверьте, разрешены ли ему уведомления.',
      'на почте|почта|почту|почте => Проверьте папку «Спам» и адрес для уведомлений в профиле.',
      'Проверьте, не включён ли режим «Не беспокоить». Проверьте доставку нового уведомления.']}
]
export const diagnosticExamples=[
  {q:'Не работает интернет|Интернет не работает|Пропал интернет|Нет интернета',a:'Перезагрузите роутер и дождитесь, пока загорятся индикаторы.',
    steps:[
      'на одном устройстве|только на телефоне|только на ноутбуке|на одном => Выключите и снова включите Wi-Fi на этом устройстве. Проверьте подключение к своей сети.',
      'на всех устройствах|на всех|везде|на обоих => Проверьте, плотно ли вставлен сетевой кабель в порт интернета на роутере.',
      'Проверьте в личном кабинете провайдера, есть ли сообщение об аварии или ограничении доступа.']},
  {q:'Не открывается личный кабинет|Не могу открыть личный кабинет|Кабинет не загружается',a:'Обновите страницу личного кабинета.',
    steps:['Откройте страницу в приватном окне браузера.','Проверьте, открывается ли кабинет в другом браузере.']}
]
export function supportBook(book){
  return book.filter(x=>!examples.some(sample=>sample.q===x.q&&sample.a===x.a))
}
export function supportFeedback(text,history,book=[]){
  const prev=history.findLast(t=>!t.user&&!t.hold&&t.route!=='Пауза'&&!t.connection)
  if(!prev?.solution&&!prev?.diagnosis)return null
  const s=norm(text).replace(/^(?:(?:ну|эм|э|так|вот|слушайте|смотрите) )+/,'')
  const positive=/^(?:(?:да|спасибо|теперь|сейчас|уже|наконец то|ага) ){0,3}(помогло|все работает|проблема решена|заработало|все заработало|получилось|все получилось|уведомления приходят|все пришло|все помогло)( спасибо| большое спасибо| спасибо большое)?$/
  const directYes=prev.askedResult===true&&history.at(-1)===prev&&/^(?:да|ага|да спасибо|да теперь|да спасибо большое)$/.test(s)
  if(!prev.interrupted&&prev.solution&&(positive.test(s)||directYes)){
    if(prev.topics?.length){
      const [q,...rest]=prev.topics
      const next=book.filter(x=>x.q===q)
      if(next.length!==1)return {...reserve,topics:prev.topics}
      return {route:'Библиотека',answer:next[0].a,clip:next[0].id,solution:true,topics:rest,priorConfirmed:true}
    }
    return {answer:'Отлично! Хорошего дня.',route:'Подтверждение',confirmed:true,status:'Успех'}
  }
  const negative=/^(нет|никак|неа|да нет)$|не (помог|работа|получ|решен|приход|видно|заработ|изменил|сработ)|уже (это |так )?(делал|пробовал|включ|провер|перезапуск|перезапуст|перезагру|обновлял|обновил|очист|сброс)|все равно|без изменений|не могу найти|проблема осталась|все еще осталась/.test(s)
  if(refusesCalls(s)||/звони|перезвон|набирайте|уберите мой номер|связь|слыш|отказываюсь|до свидания|повтори|еще раз|подожди|секунд|минутку|соедините|неинтересно|не интересно|к оператору|позовите|с человеком|с наставником/.test(s))return null
  const state=prev.diagnosis
  const matches=book.filter(x=>state?x.q===state.q:x.a===prev.answer)
  const item=matches.length===1?matches[0]:null
  const explicit=book.filter(x=>x.q.split('|').some(q=>norm(q)===plainQuestion(s)))
  if(explicit.length&&(!negative||explicit.length!==1||explicit[0]!==item))return null
  if(!explicit.length&&book.some(x=>x!==item&&x.steps?.length)){
    const specific=directStep(plainQuestion(s),book)
    if(specific&&specific.diagnosis?.q!==item?.q)return specific
  }
  const steps=diagnosticSteps(item)
  const used=state?.used||[]
  const excluded=state?.excluded||[]
  const skipped=[...new Set([...(state?.skipped||[]),...triedActions(s,steps)])].filter(i=>!used.includes(i))
  const diagnosis={q:item?.q||'',used,skipped,excluded,baseTried:!!state?.baseTried}
  const ask=(answer,extra={})=>({answer,diagnosis:{...diagnosis,...extra},route:'Диагностика',topics:prev.topics})
  const give=step=>({...ask(step.answer,{used:[...used,step.i]}),solution:true})
  const available=x=>!used.includes(x.i)&&!skipped.includes(x.i)&&!excluded.includes(x.i)
  const general=steps.find(x=>!x.keys.length&&available(x))
  const branches=steps.filter(x=>x.keys.length)
  const correction=s.split(/ (?:ой нет|то есть|точнее|вернее|я ошибся|я ошиблась|нет я имел в виду) /).at(-1)
  const contrast=/^(.*?) (?:работает|работают|приходят|все хорошо|все нормально) (?:а|но) (.+?) (?:нет|не работает|не работают|не приходят)$/.exec(correction)
  const reverse=/^(.*?) (?:не работает|не работают|не приходят) (?:а|но) (.+?) (?:работает|работают|приходят|все хорошо|все нормально)$/.exec(correction)
  const explicitDevice=contrast?.[2]||reverse?.[1]
  const phrase=' '+(explicitDevice&&branches.some(x=>x.keys.includes(explicitDevice))?explicitDevice:correction)
    .replace(/^в браузер$/,'в браузере').replace(/^на телефон$/,'на телефоне')+' '
  const hits=branches.filter(x=>x.keys.some(k=>phrase.includes(' '+k+' '))&&
    !x.keys.some(k=>phrase.includes(' не '+k+' ')))
  const pending=branches.find(x=>x.i===state?.pending&&available(x))
  if(pending&&!prev.interrupted&&/^(да|ага|да верно|верно|точно|да именно|именно|все верно)$/.test(s))return give(pending)
  const rejected=pending&&/^(нет|не то|не так|неверно|другое)$/.test(s)
  if(rejected)diagnosis.excluded=[...excluded,pending.i]
  const choicesLeft=branches.filter(x=>available(x)&&!diagnosis.excluded.includes(x.i))
  const choices=choicesLeft.map(x=>x.keys[0])
  const variants=choices.length===1?choices[0]:choices.slice(0,-1).join(', ')+' или '+choices.at(-1)
  const clarify=()=>ask(choices.join('|')==='на одном устройстве|на всех устройствах'?
    'Интернет пропал только на одном устройстве или на всех сразу?':
    choices.join('|')==='в браузере|на телефоне|на почте'?
    'Где пропали уведомления — в браузере, на телефоне или на почте?':
    'Уточните, пожалуйста, какой вариант подходит — '+variants+'?',{choices})
  const exhausted=()=>state?.details
    ?ask('Подтверждённые шаги по этой теме закончились. Вопрос остаётся открытым. Если появилась новая деталь, расскажите о ней.',{details:true,exhausted:true})
    :ask('На каком шаге возникла трудность? Если видите ошибку, прочитайте её текст без личных данных.',{details:true})
  if(hits.length>1)return choices.length?ask('Какой из вариантов проверим первым — '+variants+'?',{choices}):exhausted()
  if(hits.length===1&&!explicitDevice&&choices.length&&/ (?:работают|работает|приходят|все нормально|все хорошо)$/.test(correction)&&!negative)
    return ask('А где проблема осталась?',{choices})
  if(hits.length===1&&available(hits[0]))return give(hits[0])
  if(!negative&&!hits.length&&!state?.choices&&!skipped.some(i=>!state?.skipped?.includes(i)))return null
  if(!hits.length&&choices.length&&!used.length){
    if(rejected)return clarify()
    if(state?.choices&&/^(не знаю|не уверен[а]?|не понимаю|затрудняюсь|не могу сказать|без понятия)$/.test(s))
      return general?give(general):exhausted()
    if(state?.choices&&!negative){
      if(state.pending!=null&&/^(да|верно|ага)$/.test(s))return clarify()
      if(/^(?:да|ага|верно|именно|да верно)$/.test(s))return clarify()
      if(s.length<3||s.includes(' не ')||s.startsWith('не '))return clarify()
      if(/^(как |где |почему |сколько |когда |мне нужно |хочу |другой вопрос )/.test(s))return null
      if(choices.length>5||state.attemptedBranch)return ask('Назовите, пожалуйста, устройство или раздел, где возникает проблема.',{choices,attemptedBranch:true})
      const options=choicesLeft.map(x=>({i:x.i,key:x.keys[0]}))
      return {text,complex:false,history:[],candidates:choicesLeft.map(x=>({q:x.keys.join('|'),a:x.answer})),
        branch:{options,fallback:ask('Я пока не определил, какой вариант подходит. Выберите, пожалуйста, '+variants+'.',{choices,attemptedBranch:true})}}
    }
    return clarify()
  }
  return general?give(general):exhausted()
}
// Generate possible replies from the same rules as live support. Nothing is
// spoken until the turn planner has selected the exact text at runtime.
export function speechQueue(book,quick=true,feedback=false,capacity=20){
  const answers=[],followups=[],questions=[]
  const confirmed=supportFeedback('Помогло',[{solution:true}],book)
  const spoken=text=>speechParts(text+(feedback?' Это помогло?':''),quick)
  for(const item of book.slice(0,capacity>20?32:5)){
    if(!item.audio&&item.a.length<=320)answers.push(spoken(item.a))
    const next=supportFeedback('Не помогло',[{solution:true,answer:item.a}],book)
    if(next?.diagnosis?.choices)questions.push(...speechParts(next.answer,quick))
    for(const step of diagnosticSteps(item))followups.push(spoken(step.answer))
  }
  const clips=[...answers,...followups]
  const common=capacity>20?[reserve.answer,hearingCheck('',{uncertain:true},[]).answer,
    hearingCheck('',{uncertain:true},[{solution:true}]).answer,
    ...['Секунду','Перезвоните','Не звоните','Плохо слышно','Вы робот'].map(s=>plan(s,[]).answer),
    'Вы меня слышите? Повторите, пожалуйста, вопрос.','Это помогло?']:[]
  return [...new Set([...answers.map(a=>a[0]),...questions,...speechParts(confirmed.answer,quick),
    ...common.flatMap(x=>speechParts(x,quick)),...followups.map(a=>a[0]),...clips.flatMap(a=>a.slice(1))].filter(Boolean))].slice(0,capacity)
}
export function refineReply(r,history){
  if(r.route!=='Резерв')return r
  const count=history.filter(t=>t.route==='Резерв').length
  if(!count)return r
  return {...r,answer:count===1?'Что именно появилось на экране? Назовите текст ошибки без личных данных.':
    'Пока не нашёл подтверждённого решения. Оставлю вопрос открытым. Можете назвать продукт или раздел, чтобы продолжить поиск?'}
}
export function classifyTicket(turns,requested){
  const last=turns.at(-1)
  if(requested==='Отказ'||requested==='Перезвонить')return requested
  if(turns.some(t=>t.status==='Наставнику'))return 'В работе'
  if(last?.confirmed&&last.status==='Успех'&&!last.interrupted&&!turns.findLast(t=>t.topics)?.topics.length)return 'Успех'
  return 'В работе'
}
export function pilotReport(logs,spend){
  const rows=logs.filter(x=>x.ticket&&!x.demo)
  const solved=rows.filter(x=>x.status==='Успех'&&!x.repeated).length
  const known=typeof spend==='number'&&Number.isFinite(spend)&&spend>=0
  return {total:rows.length,solved,
    open:rows.filter(x=>!x.closed).length,
    repeats:rows.filter(x=>x.repeated).length,
    rate:rows.length?Math.round(solved*1000/rows.length)/10:null,
    spend:known?spend:null,
    perSolution:known&&solved?Math.round(spend*100/solved)/100:null}
}

export const demoQueue=[
  {name:'Вера',topic:'Подключение',lines:['Сколько стоит подключение?','Да, оформляйте заявку']},
  {name:'Игорь',topic:'Подбор тарифа',lines:[]},
  {name:'Мария',topic:'Обратная связь',lines:['Плохо слышно','Перезвоните завтра в 15:00']},
  {name:'Олег',topic:'Консультация',lines:['Мне неинтересно']},
  {name:'Анна',topic:'Особые условия',lines:['Какие скидки для нашей отрасли?']}
]
export function simulate(job){
  const turns=[]
  const reply=(text,route='Сценарий')=>turns.push({text,route})
  if(!job.lines.length)return {turns,status:'Недозвон',summary:'Ответа не было. Повторный набор не выполнялся.'}
  reply('Здравствуйте! Я виртуальный оператор. Это учебный звонок. Чем могу помочь?')
  let status='Без результата', task=''
  for(const text of job.lines){
    turns.push({user:true,text})
    if(text==='Да, оформляйте заявку'&&turns.length>2){
      status='Успех'
      task='Создана учебная заявка на подключение.'
      reply(task)
      break
    }
    const r=plan(text,examples,turns.slice(0,-1))
    const result=r.answer?r:reserve
    reply(result.answer,result.route)
    if(result.status){
      status=result.status
      if(status==='Перезвонить')task='Перезвонить по просьбе клиента: '+text
      break
    }
  }
  if(status==='Без результата'){status='В работе';task='Продолжить диагностику. '+job.lines.join(' · ')}
  return {turns,status,task,summary:job.topic+'. '+(task||job.lines.join(' · '))}
}
