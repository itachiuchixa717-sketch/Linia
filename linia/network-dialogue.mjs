// Narrow, conservative grounding for support calls about opening a website.
// It never writes a card, sends a request, or declares that a problem is solved.
const normalize = text => String(text ?? '').toLowerCase().replace(/ё/gu, 'е').trim().slice(0, 900)
const site = /(?:сайт|сайт[аеуы]|страниц[аыуе]|веб.?страниц|адрес|ссылк[аиуе]|портал|личный кабинет)/u
const offTopic = /(?:другая проблема|другой вопрос|вместо этого|не про сайт|не про страницу|позовите человека|перезвоните|не звоните|уже все работает|проблема решен[ао])/u
const retry = /(?:поправлюсь|перепутал[аи]?|ошибся|ошиблась|поправка|на самом деле|не так сказал[аи]?|уточню|точнее|^нет[,! ]|^стой[,! ])/u
const uncertain = /(?:не знаю|не помню|не уверен[а]?|кажется|вроде бы|возможно|не проверял[аи]?|не смотрел[аи]?|не пробовал[аи]?|пока не могу)/u
const wifi = /(?:вай[\s-]*фа[йеяю]|ва[йи][\s-]*фа[йеяю]|wi[\s-]*fi|беспроводн|домашн\p{L}* (?:сет|интернет))/u
const mobile = /(?:мобильн\p{L}* (?:интернет|сет|данн)|сотов\p{L}* (?:интернет|сет|данн)|(?:через|на) сим|(?:4|5)\s*g|lte)/u
const tether = /(?:разда[чю]|точк\p{L}* доступа|режим модема)/u
const same = /(?:один и тот же|одн\p{L}* и т\p{L}* же|т\p{L}* же|одном|одной|общ\p{L}*|оба|обоих|одинаков)/u
const otherSites = /(?:(?:остальн|друг|проч)\p{L}* (?:сайт|страниц)|(?:сайт|страниц)\p{L}* (?:кроме|помимо)|например.*(?:поиск|яндекс|гугл)|поисковик)/u
const alternativeBrowser = /(?:(?:друг|втор)\p{L}* браузер|инкогнито|приватн\p{L}* окн|чист\p{L}* профил)/u
const privateWindow = /(?:инкогнито|приватн\p{L}* окн)/u
const cache = /(?:к[еэ]ш|куки|cookie)/u
const extension = /(?:расширени|плагин|блокировщик)/u
const error = /(?:ошибк|код (?:сбо|ответ)|err_|dns_probe|сертификат|[45]\d\d)/u
const bad = /(?:(?<![\p{L}\d])не (?:открыва|открыл|загружа|загрузил|грузи|работа|доступ|заход|пуска|отвеча|можно зайти|получается)|недоступ|бесконечн\p{L}* загруз|не удалось)/u
const good = /(?:открыва|открыл|загружа|загрузил|грузи|работа|доступ|заход|заш[её]л|нормальн|в порядк|получилось)/u
const contrast = /(?:\s+(?:а|но|зато|однако)\s+|[,;.!?]+|\s+тогда как\s+)/u
const devicesFor = s => [
  /(?:ноут|макбук|лэптоп)/u.test(s) && 'laptop',
  /(?:телефон|смартфон|мобильник|айфон|андроид)/u.test(s) && 'phone',
  /(?:компьютер|десктоп|(?:^|[\s.])пк(?:[\s.]|$))/u.test(s) && 'computer',
  /планшет/u.test(s) && 'tablet',
].filter(Boolean)
const publicNames = { laptop:'ноутбук', phone:'телефон', computer:'компьютер', tablet:'планшет' }
const networkOf = s => {
  if (tether.test(s)) return 'hotspot'
  if (mobile.test(s) && !/(?:не на|не через|отключ\p{L}*)[^,.]{0,20}(?:мобильн|сотов)/u.test(s)) return 'mobile'
  if (wifi.test(s)) {
    if (/(?:не на|не через|отключ\p{L}*)[^,.]{0,14}(?:вай|wi[\s-]*fi)/u.test(s)) return null
    if (/(?:офис|работ|корпоратив)/u.test(s)) return 'office-wifi'
    if (/(?:гостев|общественн)/u.test(s)) return 'guest-wifi'
    if (/(?:у друга|у сосед|друг\p{L}* сет)/u.test(s) && !same.test(s)) return 'different-wifi'
    return 'wifi'
  }
  if (/(?:провод|кабел|ethernet)/u.test(s)) return 'wired'
  return null
}
const label = net => ({
  wifi:'этой сети Wi‑Fi','office-wifi':'офисной сети Wi‑Fi','guest-wifi':'гостевой сети Wi‑Fi',
  'different-wifi':'другой сети Wi‑Fi',wired:'сети с кабельным подключением',
  mobile:'мобильной сети',hotspot:'сети через точку доступа'
})[net] ?? 'этой сети'
const change = /(?:подключ|переключ|отключ|переш[её]л|теперь|сейчас|поставил|включил|выключил)/u
const compareAll = s => /(?<!\p{L})(?:оба|обоих|обеих|на всех|везде|на обоих)(?!\p{L})/u.test(s)
const resultOf = s => uncertain.test(s) ? null : bad.test(s) ? 'fails' :
  good.test(s) && !/(?<!\p{L})(?:не только|не всегда|то|иногда)(?!\p{L})/u.test(s) ? 'works' : null

function stateFor(text, history) {
  const d = { active:false, focus:null, net:null, devices:{}, links:{}, observations:[], otherSites:{},
    browser:null, cacheTried:false, extensionsTried:false, errorKnown:false, correctionPending:false, unresolvedScope:false }
  const assign = (id, net, {bind = false} = {}) => {
    if (!id) return
    const item = d.devices[id] ??= { network:null }
    if (net && item.network !== net) {
      // Only bind an observation with previously unknown network, never copy a known-network result across a switch.
      if (bind && !item.network) {
        d.observations.filter(x => x.device === id && !x.network).forEach(x => { x.network = net })
      }
      item.network = net
    }
  }
  const observe = (device, net, result) => {
    if (!device || !result) return
    const existing = d.observations.findIndex(x => x.device === device && x.network === net)
    if (existing >= 0) d.observations.splice(existing, 1)
    d.observations.push({device,network:net,result})
  }
  const take = raw => {
    const s = normalize(raw)
    if (!s) return
    if (offTopic.test(s)) {
      d.active = false
      return
    }
    const explicit = devicesFor(s)
    const target = site.test(s) && !otherSites.test(s)
    if (target && (bad.test(s) || d.active)) d.active = true
    if (!d.active) return
    const permission = !uncertain.test(s)
    const correction = retry.test(s)
    // Retracting an earlier site-scope answer invalidates only that network's observation.
    // A later unrelated report must not silently restore the withdrawn result.
    if (correction && !permission && otherSites.test(s)) {
      const withdrawnNetwork = networkOf(s) ?? d.devices[d.focus]?.network ?? d.net
      if (withdrawnNetwork) delete d.otherSites[withdrawnNetwork]
    }
    // An underspecified correction must not leave the previous result trusted.
    if (correction && (!permission || !resultOf(s) && !networkOf(s))) {
      // A standalone «нет» can be the answer to a scoped question; do not infer scope without evidence.
      d.correctionPending = true
      return
    }
    if (!permission) return
    d.correctionPending = false

    const allKnown = new Set([...Object.keys(d.devices),...explicit])
    const net = networkOf(s)
    const common = net && wifi.test(s) && same.test(s) && !/друг\p{L}* (?:вай|wi)/u.test(s)
    if (common && (compareAll(s) || /(?:на одном|в одной|в общем)/u.test(s) || explicit.length > 1)) {
      for (const id of allKnown) {
        if(valueIsOtherNetwork(d.devices[id]?.network, net) && !compareAll(s) && explicit.length < 2) continue
        assign(id, net, {bind:true})
      }
      d.net = net
    }
    const chunks = s.split(contrast).map(x => x.trim()).filter(Boolean)
    for (let i=0; i<chunks.length; i++) {
      const phrase = chunks[i]
      const ids = devicesFor(phrase)
      const route = networkOf(phrase)
      const comparing = otherSites.test(phrase)
      const alt = alternativeBrowser.test(phrase)
      let current = ids[0] ?? d.focus
      if (alt && !ids.length) {
        current = d.observations.slice().reverse().find(x => x.result === 'fails' && x.device !== 'phone')?.device ?? current
      }
      if (!ids.length && route === 'mobile' && allKnown.has('phone') && !tether.test(phrase)) current = 'phone'
      if (!ids.length && route && !current && allKnown.size === 1) current = [...allKnown][0]
      if (route && common && !compareAll(s)) {
        // «в той же сети» can refer to an earlier device with an as yet unnamed network.
        const peers = [...allKnown].filter(id => id !== current && (!d.devices[id]?.network || d.devices[id]?.network === route))
        if (peers.length === 1) assign(peers[0], route, {bind:true})
        const boundDevice = peers[0]
        if (current && boundDevice) d.links[[current,boundDevice].sort().join(':')] = route
      }
      if (route) d.net = route
      const result = resultOf(phrase)
      const pendingDevice = ids.length ? ids : current ? [current] : []
      for (const id of pendingDevice) {
        const oldNetwork = d.devices[id]?.network
        if (!comparing && !alt) assign(id, route, {bind:!oldNetwork && !/(?:подключ|переключ|включил|выключил|переш[её]л)/u.test(phrase)})
      }
      if (ids.length && !comparing && !alt) d.focus = ids.at(-1)
      if (!ids.length && current && route && !comparing && !alt) d.focus = current
      const currentNet = route ?? d.devices[current]?.network ?? d.net
      if (comparing) {
        if (result && currentNet) d.otherSites[currentNet] = result
        // Recorded confirmation is not inferred from «другие сайты я не проверял».
        continue
      }
      if (cache.test(phrase) && /(?:чист|очищ|сброс|удал|пробова)/u.test(phrase)) {
        d.cacheTried = true
        continue
      }
      if (extension.test(phrase) && /(?:отключ|выключ|без |провер|не помог)/u.test(phrase)) {
        d.extensionsTried = true
        continue
      }
      if (alt && result) {
        d.browser = {device:current, result, network:currentNet, kind:privateWindow.test(phrase) ? "private" : "alternative"}
        continue
      }
      if (error.test(phrase) && !/какая|какой|подскаж|что за/u.test(phrase)) d.errorKnown = true
      // Browser/site outcomes must not be derived from an isolated cached step, a future check, or a request.
      if (result && !/(?:если |проверь|попробуй|должн|может |сообщите|будет |[?])/u.test(phrase)) {
        let addressed = pendingDevice.length ? pendingDevice : []
        if (compareAll(phrase) && addressed.length < 2 && allKnown.size >= 2) addressed = [...allKnown]
        if (!addressed.length && target) d.unresolvedScope = true
        for (const id of addressed) observe(id, route ?? d.devices[id]?.network ?? null, result)
      }
    }
    // A mobile data swap with no post-swap outcome cannot inherit the prior Wi‑Fi failure.
    if (change.test(s) && net && d.focus && d.devices[d.focus]?.network === net && !resultOf(s)) d.correctionPending = false
  }
  for (const t of Array.isArray(history) ? history.slice(-24) : []) {
    if ((t?.user === true || t?.role === 'client' || t?.role === 'user') && !t.uncertain) take(t.text)
  }
  take(text)
  return d
}
function valueIsOtherNetwork(known, proposed) { return !!known && known !== proposed }

export function networkContext(text, turns = []) { return stateFor(text, turns) }

function decide(facts) {
  if (!facts.active) return null
  const getCurrent = id => facts.observations.find(x => x.device === id && x.network === facts.devices[id]?.network)
  const ids = Object.keys(facts.devices)
  const current = ids.map(getCurrent).filter(Boolean)
  const failed = current.filter(x => x.result === 'fails')
  const working = current.filter(x => x.result === 'works')
  const sameFailures = failed.find(a => a.network && failed.some(b => a.device !== b.device && a.network === b.network))
  const sameContrast = failed.find(a => a.network && working.some(b => a.device !== b.device && a.network === b.network))
  // A working result on a different network is proof of contrast only on this same device.
  const failedAfterSwitch = failed.find(a => a.network && facts.observations.some(b =>
    a.device === b.device && b.network && a.network !== b.network && b.result === 'works'))
  const net = sameFailures?.network ?? sameContrast?.network ?? failedAfterSwitch?.network ?? failed[0]?.network ?? facts.net
  const affected = sameContrast?.device ?? failedAfterSwitch?.device ?? failed[0]?.device ?? facts.focus
  if (facts.correctionPending) return { intent:'clarify-correction', net, affected }
  if (facts.browser?.result === 'works' && facts.browser.device && failed.some(x => x.device === facts.browser.device &&
      (!facts.browser.network || x.network === facts.browser.network))) {
    if (facts.browser.kind === 'private') return { intent:facts.extensionsTried ? 'private-window-error' : 'private-window-followup', net, affected:facts.browser.device }
    return { intent:facts.extensionsTried ? 'browser-error' : 'browser-isolation', net, affected:facts.browser.device }
  }
  if (sameContrast) {
    return { intent:facts.browser?.result === 'fails' ? 'device-error' : 'other-browser', net, affected }
  }
  const scopeIntent = () => {
    const other = facts.otherSites[net]
    if (other === 'fails') return 'network-general'
    if (other === 'works') return facts.errorKnown ? 'site-cross-network' : 'site-error'
    return 'other-sites'
  }
  if (sameFailures || failedAfterSwitch) return { intent:scopeIntent(), net, affected }
  if (ids.some(id => facts.devices[id]?.network && !getCurrent(id)) && facts.observations.length) {
    const id = ids.find(id => facts.devices[id]?.network && !getCurrent(id))
    if (/wifi/.test(facts.devices[id]?.network) || facts.devices[id]?.network === 'mobile') {
      return { intent:'confirm-current', net:facts.devices[id].network, affected:id }
    }
  }
  if (working.length && failed.length) {
    const pair = working.find(x => x.device !== affected) ?? working[0]
    if (pair.network === 'mobile' && (!failed[0].network || failed[0].network === 'wifi')) return { intent:'compare-on-wifi', net, affected }
    if (!pair.network || !failed[0].network) return { intent:'which-network', net, affected }
    return { intent:'match-networks', net, affected }
  }
  if (failed.length === 1 && ids.length === 1) {
    return { intent:failed[0].network ? scopeIntent() : 'single-network', net, affected }
  }
  return { intent:facts.unresolvedScope || failed.length === 0 ? 'location' : 'which-network', net, affected }
}

function compose({intent,net,affected}) {
  const area = label(net)
  const device = publicNames[affected] || 'устройство'
  const questions = {
    'clarify-correction':'Уточните, пожалуйста: на каком устройстве и при каком подключении сайт сейчас не открывается?',
    'browser-isolation':'В другом браузере сайт открывается. Если открыть проблемный браузер в приватном окне без расширений, сайт загрузится?',
    'private-window-followup':'В приватном окне сайт открывается. Уже проверяли, открывается ли он в обычном окне без расширений?',
    'private-window-error':'В приватном окне сайт открывается. Что именно показывает страница в обычном окне?',
    'browser-error':'Другой браузер работает. Какую ошибку показывает именно проблемный браузер?',
    'other-browser':`При том же подключении на другом устройстве сайт работает. А на устройстве «${device}» он открывается в другом браузере?`,
    'device-error':'Сайт не открывается в нескольких браузерах на одном устройстве. Что именно показывает страница вместо сайта?',
    'other-sites':`Другие сайты на устройстве в ${area} открываются?`,
    'network-general':`В ${area} не открывается не только этот сайт. Какую ошибку показывает любой другой сайт в этом подключении?`,
    'site-error':'Другие сайты при этом подключении открываются. Что именно показывает страница вместо нужного сайта?',
    'site-cross-network':'Другие сайты открываются. Та же ошибка появляется, если открыть этот адрес через другую сеть?',
    'confirm-current':`После переключения на устройстве «${device}» нужный сайт в ${area} открывается?`,
    'compare-on-wifi':'Сейчас у телефона мобильный интернет. Если подключить его к тому же Wi‑Fi, что и первое устройство, этот сайт откроется?',
    'single-network':'Как подключено это устройство: через Wi-Fi, через мобильную сеть или по кабелю?',
    'which-network':'Оба устройства подключены к одной сети Wi‑Fi или одно использует другое подключение?',
    'match-networks':'Можно проверить этот же сайт на обоих устройствах через одно и то же подключение?',
    'location':'На каком устройстве и при каком подключении сайт не открывается?',
  }
  return questions[intent]
}

export function planNetworkTurn(text, turns = []) {
  const facts = networkContext(text, turns)
  const decision = decide(facts)
  if (!decision) return null
  return { route:'Уточнение', answer:compose(decision), network:{...decision,facts,generation:'structured'} }
}

// An uncertain transcript may still signal the subject; it cannot establish a fact.
export function clarifyUncertainNetwork(text, recognition={}, turns=[]) {
  const s=normalize(text)
  if(!s||!(recognition.uncertain||recognition.disagreement)||offTopic.test(s))return null
  const explicitLink=wifi.test(s)||mobile.test(s)||tether.test(s)||
    /(?:ethernet|сетев\p{L}* кабел|подключ\p{L}* по кабел)/u.test(s)
  const priorNetwork=networkContext('',turns).active
  if(!explicitLink&&!(priorNetwork&&(site.test(s)||devicesFor(s).length&&bad.test(s))))return null
  return {route:'Проверка связи',connection:true,
    answer:'Уточните, пожалуйста: что именно происходит и к какой сети сейчас подключено устройство?'}
}
