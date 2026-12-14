importScripts('token.js')

const CREDENTIAL = 'genaiCredential'
const FLOWS = 'genaiLoginFlows'
const SEARCH_KEYS = 'genaiSearchKeys'
const LOGIN_URL = GENAI_ORIGIN + '/htk/user/login'
const LS_KEYS = ['pro__Access-Token', 'Access-Token']

chrome.sidePanel.setPanelBehavior({openPanelOnActionClick: true})

async function flows() {
  return (await chrome.storage.session.get(FLOWS))[FLOWS] || {}
}
async function mark(tabId, key) {
  const all = await flows()
  const flow = all[tabId] || {}
  flow[key] = true
  await chrome.storage.session.set({[FLOWS]: {[tabId]: flow}})
}
async function unwatch(tabId) {
  const all = await flows()
  delete all[tabId]
  await chrome.storage.session.set({[FLOWS]: all})
}

async function saveCredential(token) {
  if (!jwtExpiry(token) || jwtExpiry(token) < Date.now()) return null
  const credential = {token, account: jwtAccount(token), exp: jwtExpiry(token), at: Date.now()}
  await chrome.storage.session.set({[CREDENTIAL]: credential})
  return credential
}

async function readStorageToken(tabId) {
  try {
    const [injection] = await chrome.scripting.executeScript({
      target: {tabId}, func: keys => keys.map(k => localStorage.getItem(k)), args: [LS_KEYS],
    })
    return (injection?.result || []).map(tokenFromStorage).find(Boolean) || null
  } catch { return null }
}

async function readAnyTab() {
  for (const tab of await chrome.tabs.query({url: GENAI_ORIGIN + '/*'})) {
    const credential = await saveCredential(await readStorageToken(tab.id))
    if (credential) return credential
  }
  return null
}

// 顶层导航会依次经过 ids（CAS 表单）与 genai（带 ?token=），只在本标签页确实走过 CAS 后才接受回填。
chrome.webNavigation.onCommitted.addListener(async details => {
  if (details.frameId !== 0) return
  const host = new URL(details.url).host
  if (host === 'ids.shanghaitech.edu.cn') return mark(details.tabId, 'ids')
  if (host !== 'genai.shanghaitech.edu.cn') return
  const flow = (await flows())[details.tabId]
  if (!flow) return
  const fromUrl = tokenFromUrl(details.url)
  const token = fromUrl || (flow.ids ? await readStorageToken(details.tabId) : null)
  const credential = await saveCredential(token)
  if (!credential) return
  await unwatch(details.tabId)
  chrome.tabs.remove(details.tabId).catch(() => {})
}, {url: [{hostEquals: 'genai.shanghaitech.edu.cn'}, {hostEquals: 'ids.shanghaitech.edu.cn'}]})

chrome.tabs.onRemoved.addListener(tabId => unwatch(tabId).catch(() => {}))

// 同一个 index.html 既能当侧栏，也能开成整页标签；已开着就聚焦，别叠一堆副本。
async function openTab() {
  const url = chrome.runtime.getURL('index.html')
  const [existing] = await chrome.tabs.query({url})
  if (existing) {
    await chrome.tabs.update(existing.id, {active: true})
    if (existing.windowId != null) await chrome.windows.update(existing.windowId, {focused: true})
    return existing.id
  }
  return (await chrome.tabs.create({url})).id
}
chrome.commands.onCommand.addListener(command => { if (command === 'open-tab') openTab() })

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id) return respond({ok: false, error: '请求来源不可信。'})
  if (message.type === 'credential:get')
    return chrome.storage.session.get(CREDENTIAL)
      .then(async stored => {
        const credential = stored[CREDENTIAL]
        const valid = credential && (!credential.exp || credential.exp > Date.now())
        return respond(valid ? {ok: true, credential} : {ok: false, error: '本机暂无有效凭证。'})
      }), true
  if (message.type === 'credential:login')
    return chrome.tabs.create({url: LOGIN_URL, active: true})
      .then(tab => mark(tab.id, 'started').then(() => respond({ok: true}))), true
  if (message.type === 'credential:read-tab')
    return readAnyTab().then(credential => respond(credential ? {ok: true, credential}
      : {ok: false, error: '没有已登录的 GenAI 标签页，请先在官网登录。'})), true
  if (message.type === 'credential:set')
    return saveCredential(message.credential?.token)
      .then(credential => respond(credential ? {ok: true, credential} : {ok: false, error: '凭证无效或已过期。'})), true
  if (message.type === 'credential:clear')
    return chrome.storage.session.remove(CREDENTIAL).then(() => respond({ok: true})), true
  if (message.type === 'ui:open-tab') return openTab().then(tabId => respond({ok: true, tabId}), () => respond({ok: true}))
  if (message.type === 'search-key:set')
    return (async () => {
      const all = (await chrome.storage.session.get(SEARCH_KEYS))[SEARCH_KEYS] || {}
      if (message.remember && message.key) all[message.engine] = message.key
      else delete all[message.engine]
      await chrome.storage.session.set({[SEARCH_KEYS]: all})
      respond({ok: true, remembered: !!all[message.engine], count: Object.keys(all).length})
    })(), true
  if (message.type === 'search-key:get')
    return (async () => {
      const all = (await chrome.storage.session.get(SEARCH_KEYS))[SEARCH_KEYS] || {}
      const key = all[message.engine]
      respond(key ? {ok: true, key, engine: message.engine} : {ok: false, error: '该引擎没有已保存的密钥。'})
    })(), true
  if (message.type === 'search-key:clear')
    return chrome.storage.session.remove(SEARCH_KEYS).then(() => respond({ok: true})), true
  return respond({ok: false, error: '未知请求。'})
})
