import { compactModel, localText, warmQwen } from './qwen.mjs'

// The prompt is built only from these reviewed enum values, never a transcript or CRM/card contents.
const goals = {
  'which-network':'узнай, подключены ли оба устройства к одной сети Wi-Fi; попроси только уточнить, не менять настройки',
  'compare-on-wifi':'узнай, открывается ли нужный сайт на телефоне при подключении именно к тому же Wi-Fi, что и первое устройство; явно упомяни, что сеть должна быть той же',
  'match-networks':'спроси, можно ли проверить тот же сайт на обоих устройствах в одной сети',
  'other-sites':'узнай, открываются ли другие сайты в этой же сети; не делай вывод о причине',
  'network-general':'попроси назвать сообщение об ошибке на другом сайте в этой сети',
  'site-error':'попроси назвать ошибку или описать, что отображается вместо нужного сайта',
  'site-cross-network':'спроси, появляется ли та же ошибка для этого сайта в другой сети',
  'other-browser':'спроси, открывается ли сайт на проблемном устройстве в другом браузере',
  'device-error':'попроси назвать ошибку на устройстве, где не открылось в разных браузерах',
  'browser-isolation':'спроси, откроется ли тот же сайт в приватном окне браузера без расширений',
  'browser-error':'попроси назвать ошибку в проблемном браузере',
  'confirm-current':'спроси, открывается ли сайт после смены сети на указанном устройстве',
  'clarify-correction':'уточни, на каком устройстве и в какой сети сейчас не удаётся открыть сайт',
  location:'уточни устройство и сеть, где не открывается сайт',
}
const labels={
  laptop:'ноутбук',phone:'телефон',computer:'компьютер',tablet:'планшет',
  wifi:'эта сеть Wi-Fi','office-wifi':'офисная сеть Wi-Fi','guest-wifi':'гостевая сеть Wi-Fi',
  'different-wifi':'другая сеть Wi-Fi',mobile:'мобильная сеть',hotspot:'точка доступа',wired:'сеть с кабельным подключением',
}
const system='Ты оператор технической поддержки. В ответе — только один конкретный вопрос по-русски на «вы», не более 22 слов. Запрещены вступление «Вот вопрос», приветствие, перестройка сети, изменение настроек, догадки о причине и обещания. Не поясняй ответ. Нужен один вопросительный знак в конце.'

const wifi = /(?:wi[\s‑–-]*fi|вай[\s‑–-]*фа|беспроводн)/iu
const net = /(?:сет[ьи]|wi[\s‑–-]*fi|вай[\s‑–-]*фа|подключ)/iu
const site = /(?:сайт|страниц|адрес|портал)/iu
const device = /(?:устройств|ноутбук|телефон|смартфон|компьютер|планшет)/iu
const same = /(?:т[аоуе]\p{L}* же|одн\p{L}*|идентич|общ\p{L}*|одинаков)/iu
const alternate = /(?:друг|остальн|ин[ыо]|еще)/iu
const error = /(?:ошиб|показыва|отобража|сообщени|что видите)/iu
const scope = /(?:открыва|доступ|загружа|работа|откро|зайти|захо|перейти)/iu
export function validateNetworkWording(line,intent){
  const value=typeof line==='string'?line.trim().replace(/^(?:вот (?:вам )?вопрос|вопрос)\s*:\s*/iu,'').replace(/^[«"“]\s*|\s*[»"”]$/gu,'').replace(/^\p{Ll}/u,x=>x.toUpperCase()):''
  if(value.length<18||value.length>175||value.split(/\s+/u).length>27||!/^[А-ЯЁ].*[?]$/u.test(value)||
     /[!?;\n\r.<>()[\]{}#:/]/u.test(value.slice(0,-1))||/\d/u.test(value)||
     /(?:роутер|маршрутизатор|провайдер|dns|сервер|парол|ключ|гарантир|обеща|точно|исправил|сбросьте|создал|закрыл|обновить драйвер)/iu.test(value)||
     /(?:я уверен|это из-за|из-за того|причина|потому что|поэтому|измените|режим вайфай|перенастро|отключите|смените настройки|(?<!\p{L})(?:ты|тебя|твой|твоя)(?!\p{L}))/iu.test(value))return null
  let ok
  switch(intent){
    case 'which-network':
    case 'match-networks': ok=net.test(value)&&same.test(value)&&device.test(value);break
    case 'compare-on-wifi': ok=wifi.test(value)&&same.test(value)&&/(?:телефон|смартфон)/iu.test(value)&&site.test(value)&&scope.test(value);break
    case 'other-sites': ok=site.test(value)&&alternate.test(value)&&net.test(value)&&scope.test(value)&&!/(?:какие|сколько).*не (?:открыва|работа|загружа)|не на этом|в друг\p{L}* (?:сет|устройств)/iu.test(value);break
    case 'site-error':
    case 'device-error': ok=error.test(value);break
    case 'site-cross-network': ok=net.test(value)&&alternate.test(value)&&error.test(value);break
    case 'network-general': ok=site.test(value)&&alternate.test(value)&&error.test(value);break
    case 'other-browser': ok=/браузер/iu.test(value)&&alternate.test(value)&&scope.test(value);break
    case 'browser-isolation': ok=/(?:приват|инкогнито)/iu.test(value)&&scope.test(value)&&!/(?:удал|парол)/iu.test(value);break
    case 'browser-error': ok=/браузер/iu.test(value)&&error.test(value);break
    case 'confirm-current': ok=net.test(value)&&site.test(value)&&scope.test(value);break
    case 'clarify-correction':
    case 'location': ok=device.test(value)&&net.test(value)&&site.test(value);break
  }
  return ok ? value : null
}

export const prepareNetworkGenerator=({useInstalledModel=false}={})=>warmQwen(compactModel,{cpuOnly:true,useInstalledModel})

export async function generateNetworkTurn(plan,{signal,timeoutMs=4500,useInstalledModel=false,infer=localText}={}){
  if(!plan?.network || !Object.hasOwn(goals,plan.network.intent))return plan
  signal?.throwIfAborted()
  const controller=new AbortController()
  const t=controller.signal
  const deadline=Math.max(100,Math.min(15000,Number.isFinite(timeoutMs)?Math.trunc(timeoutMs):4500))
  const stop=signal?AbortSignal.any([signal,t]):t
  const {intent,net:network,affected}=plan.network
  // Only condition values this intention requires are disclosed.
  const context = ['Цель: '+goals[intent]+'.']
  if (['confirm-current','other-sites','network-general'].includes(intent)&&Object.hasOwn(labels,network))
    context.push('Подключение: '+labels[network]+'.')
  if (['confirm-current','other-browser','clarify-correction'].includes(intent)&&Object.hasOwn(labels,affected))
    context.push('Устройство: '+labels[affected]+'.')
  const fallback=reason=>({...plan,network:{...plan.network,generation:'structured',reason}})
  const timer=setTimeout(()=>controller.abort(new DOMException('Model response timed out','TimeoutError')),deadline)
  let cancel
  const cancelled=new Promise((_,reject)=>{
    cancel=()=>reject(stop.reason)
    if(stop.aborted)cancel()
    else stop.addEventListener('abort',cancel,{once:true})
  })
  try{
    // The provider may ignore AbortSignal. Bound the caller's wait independently.
    const generated=await Promise.race([
      Promise.resolve().then(()=>{stop.throwIfAborted();return infer(system,context.join('\n'),stop,compactModel,{cpuOnly:true,useInstalledModel})}),
      cancelled
    ])
    stop.throwIfAborted()
    const answer=validateNetworkWording(generated.text,intent)
    if(!answer)return fallback('validation')
    return {...plan,answer,network:{...plan.network,generation:'local-model',model:generated.model,device:generated.device}}
  }catch{
    signal?.throwIfAborted()
    return fallback(t.aborted?'timeout':'model-unavailable')
  }finally{
    clearTimeout(timer)
    stop.removeEventListener('abort',cancel)
  }
}
