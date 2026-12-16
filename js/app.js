const $ = id => document.getElementById(id)
const extension = location.protocol === 'chrome-extension:'
const say = message => $('status').textContent = message
const setCred = message => $('cred').textContent = message
const send = message => extension ? chrome.runtime.sendMessage(message) : Promise.resolve({ok:false,error:'需要安装浏览器插件后才能自动取凭证，请先粘贴访问令牌。'})
let held = null
let models = new Map()
const readToken = () => held || $('access').value.trim()
const newOption = (text, value) => { const el = document.createElement('option'); el.textContent = text; el.value = value; return el }
const isImageModel = m => /image|dall|flux/i.test((m.aiType || '') + ' ' + (m.aiName || ''))

// 后台用 chrome.storage.local 保存登录凭证和选择记住的检索密钥。
const dropCredential = () => send({type:'credential:clear'})

const markdown = markdownit({html:false, breaks:true}).disable('image')

// 在 Markdown 处理反斜杠和下划线前读完整公式，代码段由原有规则处理。
const mathEnds = new Map([['$$', '$$'], ['$', '$'], ['\\(', '\\)'], ['\\[', '\\]']])
markdown.inline.ruler.before('escape', 'math', (state, silent) => {
  const {src, pos, posMax} = state
  if (src[pos] !== '$' && src[pos] !== '\\') return false
  const open = src[pos] === '$' && src[pos + 1] !== '$' ? '$' : src.slice(pos, pos + 2)
  const close = mathEnds.get(open)
  if (!close) return false
  const start = pos + open.length
  if (open === '$' && /\s/.test(src[start])) return false
  for (let i = start; i + close.length <= posMax; i++) {
    if (!src.startsWith(close, i)) {
      if (src[i] === '\\') i++
      continue
    }
    // 避免把“$5 到 $10”识别成公式。
    if (open === '$' && (/\s/.test(src[i - 1]) || /\d/.test(src[i + 1]))) return false
    const content = src.slice(start, i).trim()
    if (!content || (open === '$' && /^\d+(?:\.\d+)?[，。；]/.test(content))) return false
    if (!silent) {
      const token = state.push('math', '', 0)
      token.content = content
      token.markup = open
    }
    state.pos = i + close.length
    return true
  }
  return false
})
markdown.renderer.rules.math = (tokens, index) => {
  const {content, markup} = tokens[index]
  try {
    return katex.renderToString(content, {
      displayMode: markup === '$$' || markup === '\\[',
      trust: false, maxSize: 20, maxExpand: 500, strict: 'ignore',
    })
  } catch {
    return markdown.utils.escapeHtml(markup + content + mathEnds.get(markup))
  }
}
markdown.validateLink = url => /^https?:\/\//i.test(url)
markdown.renderer.rules.link_open = (tokens, index, options, env, renderer) => {
  tokens[index].attrSet('target', '_blank')
  tokens[index].attrSet('rel', 'noopener noreferrer')
  return renderer.renderToken(tokens, index, options)
}

if (!extension) setCred('请在此填写校方授权的 API 访问令牌。')
$('question').onkeydown = event => {
  if (typeof attachments !== 'undefined' && attachments.handleKey(event)) return
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return
  event.preventDefault()
  if (!$('build').disabled) $('compose').requestSubmit()
}
$('question').onfocus = () => { $('options').open = false }

$('fill').hidden = $('pop').hidden = !extension
$('login').hidden = $('forget').hidden = $('wipe').hidden = !extension
$('online').onchange = () => { if ($('online').checked) $('settings').open = true }

let currentTheme = readStoredTheme()
function syncThemeUI(mode = currentTheme) {
  currentTheme = setRootTheme(mode)
  $('theme').value = currentTheme
  const actual = resolvedTheme(currentTheme)
  const detail = currentTheme === 'auto' ? `（当前${THEMES[actual]}）` : ''
  const label = '外观：' + THEMES[currentTheme] + detail
  $('themeBtn').ariaLabel = label
  $('themeBtn').title = label + '，点击切换'
}
function applyTheme(mode) {
  const valid = mode === 'light' || mode === 'dark' ? mode : 'auto'
  try {
    if (valid === 'auto') localStorage.removeItem(THEME_KEY)
    else localStorage.setItem(THEME_KEY, valid)
  } catch {}
  syncThemeUI(valid)
}
function nextTheme(mode = currentTheme) {
  const order = systemPrefersDark() ? ['auto', 'light', 'dark'] : ['auto', 'dark', 'light']
  return order[(order.indexOf(mode) + 1) % order.length]
}
$('theme').onchange = () => {
  applyTheme($('theme').value)
  say('外观已切换为「' + THEMES[currentTheme] + '」。')
}
$('themeBtn').onclick = () => {
  applyTheme(nextTheme())
  say('外观已切换为「' + THEMES[currentTheme] + '」。')
}
if (typeof matchMedia === 'function')
  matchMedia('(prefers-color-scheme: dark)')?.addEventListener?.('change', () => syncThemeUI(currentTheme))
if (typeof addEventListener === 'function')
  addEventListener('storage', event => {
    if (!event || !event.key || event.key === THEME_KEY) syncThemeUI(readStoredTheme())
  })
syncThemeUI(currentTheme)

function keyNote(engine, remembered) {
  $('keynote').textContent = remembered
    ? `已记住 ${engine} 密钥到本机，重启浏览器后自动回填。`
    : `${engine} 密钥未保存，只留在本页输入框。`
}
async function rememberKey() {
  const engine = $('engine').value, key = $('key').value.trim()
  const result = await send({type:'search-key:set', engine, key, remember: $('remember').checked})
  keyNote(engine, result.remembered)
}
async function restoreKey(engine) {
  return (await send({type:'search-key:get', engine})).key ?? null
}
$('engine').onchange = async () => {
  $('key').value = ''
  const found = await restoreKey($('engine').value)
  if (found) $('key').value = found
  keyNote($('engine').value, !!found)
}
$('key').onchange = () => rememberKey()
$('remember').onchange = rememberKey
$('forgetKey').onclick = async () => {
  await send({type:'search-key:clear'})
  $('key').value = ''
  keyNote($('engine').value, false)
}

function showCredential(credential) {
  if (!credential?.token) return
  if (credential.exp && credential.exp < Date.now()) {
    held = null
    dropCredential()
    return setCred('凭证已过期，请重新登录。')
  }
  held = credential.token
  $('access').value = ''
  const left = Math.round((credential.exp - Date.now()) / 3.6e6 * 10) / 10
  setCred('已连接 ' + (credential.account || jwtAccount(credential.token) || '校内账号') + '，凭证剩余约 ' + (credential.exp ? left + ' 小时' : '未知时长')
    + '。')
  loadModels()          // 已登录就顺手把模型列表拉上，不用手点「加载模型」
}

$('login').onclick = async () => {
  const result = await send({type:'credential:login'})
  say(result.ok ? '已打开官方登录页，完成登录后凭证自动回填并关闭该页。' : result.error)
}
$('forget').onclick = async () => { await dropCredential(); held = null; setCred('凭证已清除。') }
$('pop').onclick = async () => {
  try {
    await openPageTab()
    say('已聚焦或新建独立标签页，侧栏那份仍在（快捷键 Alt + Shift + G）。')
  } catch (error) {
    say('打开失败：' + (error.message || error))
  }
}
// 不经后台：侧栏文档每次打开都从磁盘重读，但 service worker 只有重载扩展才更新，
// 走消息会让旧 SW 回「未知请求」。开标签页本身不需要额外权限。
async function openPageTab() {
  const url = chrome.runtime.getURL('index.html')
  const [existing] = await chrome.tabs.query({url})
  if (existing) {
    await chrome.tabs.update(existing.id, {active: true})
    if (existing.windowId != null) await chrome.windows.update(existing.windowId, {focused: true})
    return existing.id
  }
  return (await chrome.tabs.create({url})).id
}
$('wipe').onclick = async () => {
  await Promise.all([dropCredential(), send({type:'search-key:clear'})])
  scrubDisk()
  applyTheme('auto')
  keyNote($('engine').value, false)
  held = null
  $('key').value = ''
  $('access').value = ''
  setCred('本机数据已清除。')
  say('凭证与检索密钥已清除。')
}
$('access').oninput = () => { held = null }

// 早期网页版实验可能把令牌/密钥写进过磁盘，一次性扫掉（本插件版从不写 localStorage）。
function scrubDisk() {
  for (const key of ['genaiCredential', 'genaiSearchKeys', 'yanban.credential', 'yanban.search.keys', 'yanban.native', 'yanban.think']) {
    try { localStorage.removeItem(key) } catch {}
  }
}
scrubDisk()

if (extension) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.genaiCredential?.newValue) showCredential(changes.genaiCredential.newValue)
  })
}
restore()
async function restore() {
  const credential = (await send({type:'credential:get'})).credential
  if (credential) showCredential(credential)
  const stored = await restoreKey($('engine').value)
  if (stored) {
    $('key').value = stored
    keyNote($('engine').value, true)
  }
}

async function search(engine, key, query, signal) {
  const headers = {'Content-Type':'application/json'}
  let url, options
  if (engine === 'Brave') {
    url = 'https://api.search.brave.com/res/v1/web/search?count=5&q=' + encodeURIComponent(query)
    options = {headers:{'X-Subscription-Token':key}}
  } else {
    const exa = engine === 'Exa'
    url = exa ? 'https://api.exa.ai/search' : 'https://api.tavily.com/search'
    if (exa) headers['x-api-key'] = key
    else headers.Authorization = 'Bearer ' + key
    const params = exa ? {query,numResults:5,contents:{text:{maxCharacters:1200}}} : {query,max_results:5}
    options = {method:'POST', headers, body:JSON.stringify(params)}
  }
  const response = await fetch(url,{...options,credentials:'omit',redirect:'error',signal:AbortSignal.any([signal, AbortSignal.timeout(30000)])})
  if (!response.ok) throw Error('搜索失败 HTTP ' + response.status + '，请检查密钥、配额和网络。')
  const data = await response.json()
  return (data.web?.results || data.results || []).filter(r=>/^https?:\/\//i.test(r.url)).slice(0,5)
    .map(r=>({title:r.title || r.url,url:r.url,text:(r.content || r.description || r.text || '').slice(0,1200)}))
}

const attachments = attachmentPicker()

function removeChildNode(parent, child) {
  child.remove?.()
  if (Array.isArray(parent.appended)) {
    const idx = parent.appended.indexOf(child)
    if (idx >= 0) parent.appended.splice(idx, 1)
  }
}

async function copyText(value, button, label, doneNote) {
  if (!value) return
  try {
    if (!navigator?.clipboard?.writeText) throw Error()
    await navigator.clipboard.writeText(value)
    if (button) {
      button.textContent = '已复制'
      setTimeout(() => { button.textContent = label }, 1400)
    }
    say(doneNote)
  } catch {
    $('draft').value = value
    $('result').hidden = false
    $('draft').select?.()
    say('剪贴板不可用，已放入设置中的请求副本供手动复制。')
  }
}

async function submitTurn(query, rerun = null) {
  if ($('build').disabled) return
  const style = STYLE_PRESETS[$('depth').value] ?? $('depth').value
  $('result').hidden = true
  if (!query) return say('请输入问题。')
  const token = readToken()
  const model = $('model').value
  if (!token) $('options').open = true
  if (!token) return say(extension ? '请先用校内账号登录，或粘贴访问令牌。' : '请先填写校方授权的 API 访问令牌。')
  if (rerun?.fromCard) truncateTurnsFrom(rerun.fromCard)
  $('options').open = false
  busy(true)
  $('sources').replaceChildren()
  say('')
  try {
    // 检索由模型按需发起，这里不再预先把资料塞进问题
    let notice = ''
    if ($('online').checked && !$('key').value.trim()) {
      $('settings').open = true
      $('native').checked = true
      notice = '没有检索密钥，本轮改用校方 netGo：结果不可复现，且只有约 100 字摘要，别当事实依据。'
      say(notice)
    }
    rememberKey()
    $('draft').value = [query, style && `（措辞）${style}`].filter(Boolean).join('\n\n')
    $('result').hidden = false
    await chat(model, query, style, rerun)
    if (notice) say(notice)
  } catch(error) {
    const message = error.name === 'AbortError' ? '已停止，本轮未加入上下文。'
      : error instanceof TypeError ? '连接失败，请检查校园网、跨域限制和凭证格式。' : error.message
    if (/Token失效|重新登录/.test(message)) {
      held = null
      setCred('凭证已失效，请重新登录。')
    }
    say(message)
  } finally { busy(false); $('question').focus() }
}

$('compose').onsubmit = async event => {
  event.preventDefault()
  if ($('build').disabled) return
  const query = $('question').value.trim() || (attachments.pending() ? '请分析所附文件。' : '')
  return submitTurn(query)
}

$('copy').onclick = async () => {
  try { await navigator.clipboard.writeText($('draft').value); say('已复制，可粘贴到官网。') }
  catch { $('draft').select(); say('请手动复制选中的文字。') }
}

function insertDraft(value) {
  const fields = [...document.querySelectorAll('textarea:not(:disabled):not([readonly])')]
    .filter(el=>el.getClientRects().length && !el.closest('form[action*="login"]'))
  if (fields.length !== 1 || fields[0].value) return false
  const field = fields[0]
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,value)
  field.dispatchEvent(new Event('input',{bubbles:true}))
  field.focus()
  return true
}

$('fill').onclick = async () => {
  try {
    const [tab] = await chrome.tabs.query({active:true,currentWindow:true})
    if (new URL(tab.url).origin !== 'https://genai.shanghaitech.edu.cn') throw Error()
    const [response] = await chrome.scripting.executeScript({
      target:{tabId:tab.id},func:insertDraft,args:[$('draft').value]
    })
    say(response.result ? '已填入，请核对后在官网发送。' : '无法确定唯一空白输入框，请复制后粘贴。')
  } catch { say('请先打开并登录 GenAI 聊天页，或复制后粘贴。') }
}

// 平台配置里的长度参数：实测 maxToken 不影响输出长度也不做请求校验（GPT/DeepSeek/GLM 上
// maxToken=8 仍输出 4276 字），官网自己就固定用 base-config 的值，所以我们也不摆到界面上。
const config = { maxTokens: 16384, messageRound: 0 }
async function loadConfig(token) {
  const data = await (await request('base-config/detail', token, {signal: AbortSignal.timeout(15000)})).json()
  if (data.success && data.result?.maxTokens) {
    config.maxTokens = Number(data.result.maxTokens) || config.maxTokens
    config.messageRound = Number(data.result.messageRound) || 0
  }
  return config
}

const historyMessages = []
const turnCards = []
let chatBusy = false
let groupId = newGroupId()
let sessionRows = [], sessionPage = 1, sessionTotal = 0
let controller
function truncateTurnsFrom(card) {
  const idx = turnCards.indexOf(card)
  if (idx < 0) return
  historyMessages.length = card.historyStart
  for (let i = idx; i < turnCards.length; i++) removeChildNode($('thread'), turnCards[i].element)
  turnCards.length = idx
}
function busy(active) {
  chatBusy = active
  if (active) attachments.closeMenu()
  for (const id of ['build','attach','reattach','picker','model','access','refresh','reset','question','native','think','online','depth','engine','key','login','forget','remember','forgetKey','pop','wipe','reload','find','more','materials'])
    $(id).disabled = active
  $("sessionList").inert = active
  for (const card of turnCards) card.setBusy(active)
  if (!active) syncThink()
}
async function loadModels(force) {
  if (!readToken()) return say('请先登录，或填写 API 访问令牌。')
  if (!force && models.size) return false          // 自动加载只跑一次，手动刷新用 force
  busy(true)
  say('正在加载模型…')
  try {
    const res = await request('ai/aiModel/list?pageNo=1&pageSize=999&showStatusList=2,3&_t='+Date.now(),readToken(),{signal:AbortSignal.timeout(20000)})
    const data = await res.json()
    const records = (data.result?.records || []).filter(m => m.aiType && !isImageModel(m))
    if (!data.success || !records.length) throw Error('未能读取模型，请检查接口权限。')
    models = new Map()
    const trigger = $('model').querySelector?.('button')
    $('model').replaceChildren(...(trigger ? [trigger] : []))
    for (const m of records) {
      models.set(m.aiType,{root:m.rootAiType, think:m.enableDeepThink==1, effort:String(m.thinkingFieldValue||'').slice(0,40)})
      const option = newOption(m.simpleName || m.aiName || m.aiType, m.aiType)
      const mode = m.enableDeepThink == 1 ? '可开启深度思考' : '无深度思考开关'
      option.setAttribute?.('data-hint', option.textContent === m.aiType ? mode : m.aiType + ' · ' + mode)
      $('model').add(option)
    }
    syncThink()
    try { await loadConfig(readToken()) } catch {}
    say('模型列表已更新，'+records.length+' 个模型、'+[...models.values()].filter(m=>m.think).length+' 个可开深度思考。'+
      `（长度参数 ${config.maxTokens}、平台保留 ${config.messageRound || '不限'} 轮，均取自站点配置）`)
    return true
  } catch { say('模型加载失败，请检查凭证、网络和跨域权限。') ; return false }
  finally { busy(false) }
}
$('refresh').onclick = () => loadModels(true)
function syncThink() {
  const info = models.get($('model').value)
  if (!info) return
  $('think').disabled = !info.think
  if (!info.think) $('think').checked = false
  $('think').title = info.think ? '开启后平台向上游注入 '+(info.effort || 'thinking=true') : '该模型没有深度思考参数'
}
$('model').onchange = syncThink
$('reset').onclick = () => {
  historyMessages.length = 0
  turnCards.length = 0
  attachments.clear()
  groupId = newGroupId()
  $('thread').replaceChildren()
  $('result').hidden = true
  $('draft').value = $('question').value = ''
  $('sources').replaceChildren()
  say('')
}
$('access').onchange = () => { if (historyMessages.length) $('reset').click() }
$('stop').onclick = () => controller?.abort()

function renderTurn(query, options = {}) {
  const rawQuestion = options.question ?? query
  const historyStart = options.historyStart ?? historyMessages.length
  const attachedNames = options.attachedNames || ''
  const turnItems = options.turnItems || null
  let presetFiles = options.presetFiles ? {...options.presetFiles} : {}

  const turn = document.createElement('article')
  const title = document.createElement('strong')
  title.textContent = query

  const promptActions = document.createElement('div')
  promptActions.className = 'prompt-actions'
  const copyPromptBtn = document.createElement('button')
  copyPromptBtn.type = 'button'
  copyPromptBtn.className = 'copy-prompt'
  copyPromptBtn.textContent = '复制'
  copyPromptBtn.title = copyPromptBtn.ariaLabel = '复制提问'
  copyPromptBtn.onclick = () => copyText(rawQuestion, copyPromptBtn, '复制', '已复制提问。')
  const editPromptBtn = document.createElement('button')
  editPromptBtn.type = 'button'
  editPromptBtn.className = 'edit-prompt'
  editPromptBtn.textContent = '修改'
  editPromptBtn.title = editPromptBtn.ariaLabel = '修改提问并重新发送'
  editPromptBtn.disabled = chatBusy
  promptActions.append(copyPromptBtn, editPromptBtn)

  const editBox = document.createElement('div')
  editBox.className = 'prompt-edit'
  editBox.hidden = true
  const editInput = document.createElement('textarea')
  editInput.className = 'edit-input'
  editInput.rows = 2
  editInput.maxLength = 5000
  editInput.ariaLabel = '修改提问'
  const editFoot = document.createElement('div')
  editFoot.className = 'edit-foot'
  if (attachedNames) {
    const attachNote = document.createElement('span')
    attachNote.className = 'edit-attach'
    attachNote.textContent = '📎 ' + attachedNames
    editFoot.append(attachNote)
  }
  const cancelBtn = document.createElement('button')
  cancelBtn.type = 'button'
  cancelBtn.className = 'edit-cancel'
  cancelBtn.textContent = '取消'
  const sendEditBtn = document.createElement('button')
  sendEditBtn.type = 'button'
  sendEditBtn.className = 'edit-send'
  sendEditBtn.textContent = '重新发送'
  sendEditBtn.disabled = chatBusy
  editFoot.append(cancelBtn, sendEditBtn)
  editBox.append(editInput, editFoot)

  const think = document.createElement('details')
  think.className = 'think'
  think.hidden = true
  const thinkTitle = document.createElement('summary')
  thinkTitle.textContent = '思维链'
  const thinkBody = document.createElement('div')
  think.append(thinkTitle, thinkBody)
  const reply = document.createElement('div')
  reply.className = 'reply'
  const links = document.createElement('div')
  links.className = 'net-src'
  links.hidden = true
  const meta = document.createElement('small')
  meta.className = 'usage'
  meta.hidden = true
  const failNote = document.createElement('p')
  failNote.className = 'turn-fail'
  failNote.textContent = '（本轮未加入上下文）'
  failNote.hidden = true

  const replyActions = document.createElement('div')
  replyActions.className = 'reply-actions'
  replyActions.hidden = true
  const copyReplyBtn = document.createElement('button')
  copyReplyBtn.type = 'button'
  copyReplyBtn.className = 'copy-reply'
  copyReplyBtn.textContent = '复制'
  copyReplyBtn.title = copyReplyBtn.ariaLabel = '复制回答'
  copyReplyBtn.onclick = () => copyText(text, copyReplyBtn, '复制', '已复制回答。')
  const retryReplyBtn = document.createElement('button')
  retryReplyBtn.type = 'button'
  retryReplyBtn.className = 'retry-reply'
  retryReplyBtn.textContent = '重试'
  retryReplyBtn.title = retryReplyBtn.ariaLabel = '重新生成回答'
  retryReplyBtn.disabled = chatBusy
  replyActions.append(copyReplyBtn, retryReplyBtn)

  turn.append(title, promptActions, editBox, think, reply, links, meta, failNote, replyActions)
  $('thread').append(turn)
  const thread = $('thread')
  thread.scrollTop = thread.scrollHeight
  let timer
  function renderReply() {
    timer = null
    const follow = thread.scrollHeight - thread.clientHeight - thread.scrollTop < 80
    reply.innerHTML = markdown.render(text)
    if (follow) thread.scrollTop = thread.scrollHeight
  }
  let text = '', thought = '', rows = []
  function paint() {
    // 已发给模型的外部来源编号不能因后续批次重新排序。
    const merged = dedupeSources([...rows.filter(r => r.from === '外部'), ...mergeSources(rows.filter(r => r.from !== '外部'))])
    links.hidden = !merged.length
    links.replaceChildren()
    merged.forEach((row, i) => {
      const anchor = document.createElement('a')
      anchor.href = row.url
      anchor.target = '_blank'
      anchor.rel = 'noreferrer'
      anchor.title = (row.note || '') + (row.from === '校方' ? '　·　校方检索仅给约 100 字摘要' : '')
      const label = row.title || String(row.url).replace(/^https?:\/\/(www\.)?/, '').split('/')[0]
      anchor.textContent = `[${row.from}] ${i + 1}. ${label.slice(0, 90)}`
      links.append(anchor)
    })
  }

  function closeEdit() {
    editBox.hidden = true
    title.hidden = false
    promptActions.hidden = false
  }
  function openEdit() {
    if (chatBusy) return
    editInput.value = rawQuestion
    title.hidden = true
    promptActions.hidden = true
    editBox.hidden = false
    editInput.focus()
  }
  function submitEdit() {
    if (chatBusy) return
    const edited = editInput.value.trim()
    if (!edited) return say('请输入问题。')
    closeEdit()
    return submitTurn(edited, {fromCard: card, attachedNames, turnItems, presetFiles})
  }
  editPromptBtn.onclick = openEdit
  cancelBtn.onclick = closeEdit
  sendEditBtn.onclick = submitEdit
  editInput.onkeydown = event => {
    if (event.key === 'Escape') { event.preventDefault(); closeEdit(); return }
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault()
      return submitEdit()
    }
  }
  retryReplyBtn.onclick = () => {
    if (chatBusy) return
    return submitTurn(rawQuestion, {fromCard: card, attachedNames, turnItems, presetFiles})
  }

  const card = {
    element: turn,
    historyStart,
    text: () => text,
    setPresetFiles(next) { presetFiles = next ? {...next} : {} },
    setBusy(active) {
      editPromptBtn.disabled = active
      sendEditBtn.disabled = active
      retryReplyBtn.disabled = active
    },
    clearReply() {
      text = ''
      clearTimeout(timer)
      renderReply()
    },
    content(chunk) {
      text += chunk
      if (!timer) timer = setTimeout(renderReply, 60)
    },
    finish() {
      clearTimeout(timer)
      renderReply()
      copyReplyBtn.hidden = !text
      replyActions.hidden = false
    },
    reasoning(chunk) {
      thought += chunk
      think.hidden = false
      thinkBody.append(chunk)
      thinkTitle.textContent = '思维链 · ' + thought.length + ' 字符'
    },
    sources(extra) {
      if (!extra?.length) return
      rows = rows.concat(extra)
      paint()
    },
    usage(usage) {
      if (!usage) return
      const part = key => usage[key] == null ? null : `${key} ${usage[key]}`
      const bits = [part('promptTokens'), part('completionTokens'), part('totalTokens')].filter(Boolean)
      if (bits.length) card.note('tokens　' + bits.join(' · '))
    },
    note(text) {
      if (!text) return
      meta.hidden = false
      meta.textContent = meta.textContent ? meta.textContent + '　·　' + text : text
    },
    fail() { failNote.hidden = false },
  }
  turnCards.push(card)
  return card
}

function renderSourceLinks(rows) {
  for (const row of rows) {
    const link = document.createElement('a')
    link.href = row.url
    link.target = '_blank'
    link.rel = 'noreferrer'
    link.textContent = (row.title || row.url)
    $('sources').append(link)
  }
}

// 流式回调：开头几十字符先缓冲，判断模型是不是在请求检索；正文照旧增量渲染
function streamHandlers(turn, agentic) {
  let head = '', pending = null
  let candidate = null
  const handlers = {
    content(chunk) {
      if (!agentic) return turn.content(chunk)
      // 前言可能已经流式显示。先扣住标签，确认是命令后再撤下前言。
      if (candidate !== null) {
        candidate += chunk
        if (candidate.length <= 1800) return
        turn.content(candidate)
        candidate = null
        return
      }
      if (pending !== null) {
        pending += chunk
        if (/<\/search>/i.test(pending) || pending.length > 1500) throw new SearchCall(pending)
        return
      }
      if (turn.text().length <= SEARCH_PREFACE_LIMIT && chunk.includes('<')) {
        const buffer = (head || '') + chunk
        const start = buffer.indexOf('<')
        const prefix = buffer.slice(start, start + '<search>'.length).toLowerCase()
        if ('<search>'.startsWith(prefix) &&
            searchPreface(turn.text() + buffer.slice(0, start))) {
          candidate = buffer
          head = null
          return
        }
      }
      if (head === null) return turn.content(chunk)
      head += chunk
      if (startsSearch(head)) {
        pending = head
        head = null
        if (/<\/search>/i.test(pending)) throw new SearchCall(pending)
        return
      }
      if (head.length >= 16) {
        turn.content(head)
        head = null
      }
    },
    reasoning: chunk => turn.reasoning(chunk),
    stage: (stage,count) => say(stage === 'searching' ? '校方检索中…' : '校方检索到 '+(count ?? '若干')+' 条（同问题重查结果会不同）'),
    usage: result => {
      turn.sources(result.links.map(l => ({url:l.link, title:l.title, from:'校方', note:(l.snippet || '').slice(0,140)})))
      turn.usage(result.usage)
    },
    // 流结束但既没闭合标签也没转正文：按检索请求收尾
    flush() {
      if (candidate !== null) {
        const tag = prefacedSearch(turn.text() + candidate)
        if (tag) {
          turn.clearReply()
          throw new SearchCall(tag)
        }
        turn.content(candidate)
      }
      if (pending !== null) throw new SearchCall(pending)
      if (head) { turn.content(head); head = null }
    },
  }
  return handlers
}

async function chat(aiType, question, style, rerun = null) {
  const chatInfo = question
  const historyStart = historyMessages.length
  const isRerun = !!rerun
  controller = new AbortController()
  $('stop').hidden = false
  say('等待 GenAI 回复…')
  const info = models.get(aiType) || {}
  const key = $('key').value.trim()
  const agentic = $('online').checked && !!key
  if (agentic) rememberKey()
  let files = isRerun && rerun.presetFiles ? {...rerun.presetFiles} : {}
  const turnItems = isRerun ? (rerun.turnItems || null) : attachments.snapshot()
  const exchanges = []
  let remaining = agentic ? MAX_SEARCH_ROUNDS : 0
  const payloadFor = (extra, finalText) => {
    const payload = {chatInfo: finalText, messages: [...historyMessages, ...extra], type:'3', stream:true,
      aiType, aiSecType:'1', promptTokens:0, chatGroupId: groupId,
      rootAiType: info.root || (/^(gpt|o3|o4-mini)/i.test(aiType) ? 'azure' : 'xinference'), maxToken: config.maxTokens}
    if (!exchanges.length) Object.assign(payload, files)
    else if (files.fileIds) payload.fileIds = files.fileIds
    if (info.think && $('think').checked) payload.thinking = true
    if ($('native').checked) payload.netGo = true
    const system = systemText(remaining > 0, style)
    if (system) payload.messages = [{role:'system', content: system}, ...payload.messages]
    return payload
  }
  const names = isRerun ? (rerun.attachedNames || '') : attachments.names()
  const turn = renderTurn(names ? question + ' 📎 ' + names : question, {
    question, historyStart, attachedNames: names, turnItems, presetFiles: files,
  })
  const ask = async (extra, finalText) => {
    const response = await request('chat/start/chat', readToken(), {
      method:'POST', body:JSON.stringify(payloadFor(extra, finalText)), signal: controller.signal,
    })
    const handlers = streamHandlers(turn, agentic)
    const reason = await streamReply(response, handlers)
    handlers.flush()
    return reason
  }
  let emptyRounds = 0
  const searched = new Set()
  const sources = []
  const {signal} = controller
  const trace = $('materials').value
  try {
    if (turnItems?.length) {
      files = await attachments.upload(readToken(), groupId, aiType, controller.signal, turnItems)
      turn.setPresetFiles(files)
      say('等待 GenAI 回复…')
    }
    const message = userMessage(chatInfo, files.imageUrls)
    let reason, input = chatInfo
    const extra = []
    while (true) {
      signal.throwIfAborted()
      try {
        reason = await ask(extra, input)
        break
      } catch (error) {
        if (!(error instanceof SearchCall)) throw error
        signal.throwIfAborted()
        if (!remaining) throw Error('检索已结束，但模型仍请求检索，未返回正文。')
        const call = parseSearchRequest(error.raw)
        if (!call) throw Error('模型返回的检索请求解析不出来：' + error.raw.slice(0, 80))
        const queries = call.queries.filter(query => {
          const normalized = query.toLowerCase().replace(/\s+/g, ' ')
          if (searched.size >= MAX_SEARCH_QUERIES || searched.has(normalized)) return false
          searched.add(normalized)
          return true
        })
        const offset = sources.length
        if (queries.length) say(`第 ${exchanges.length + 1} 轮检索：` + queries.join(' / '))
        const batch = await runWebSearch($('engine').value, key, queries,
          (engine, key, query) => search(engine, key, query, signal))
        signal.throwIfAborted()
        const rows = dedupeSources([...sources, ...batch]).slice(offset)
        // 整批重复不调用外部服务，允许模型换词重试一次。
        emptyRounds = rows.length ? 0 : emptyRounds + 1
        const queriesLeft = MAX_SEARCH_QUERIES - searched.size
        remaining = emptyRounds >= 2 || !queriesLeft ? 0 : remaining - 1
        sources.push(...rows)
        turn.sources(rows)
        renderSourceLinks(rows)
        const tag = '<search>' + JSON.stringify({queries: queries.length ? queries : call.queries}) + '</search>'
        extra.push(exchanges.length ? {role:'user', content:input} : message, {role:'assistant', content:tag})
        input = materialsBlock(rows, question, offset, remaining, queriesLeft)
        exchanges.push({tag, rows, queries, offset, materials:input})
        $('draft').value += '\n\n' + tag + '\n\n' + input
        say(remaining ? '模型正在核对资料…' : '正在综合资料作答…')
      }
    }
    signal.throwIfAborted()
    if (!turn.text()) throw Error('模型未返回正文。')
    historyMessages.push(message)
    if (trace) {
      for (const {tag, rows, queries, offset, materials} of exchanges) {
        historyMessages.push({role:'assistant', content:tag},
          {role:'user', content:trace === 'full' ? materials : materialsStub(rows, queries, offset)})
      }
    }
    historyMessages.push({role:'assistant', content: turn.text()})
    if (!isRerun) {
      attachments.commit()
      $('question').value = ''
    }
    if (reason === 'length') say('已达到长度限制。')
    else if (exchanges.length) say(`已按模型要求检索 ${sources.length} 条资料并作答（留痕：${TRACE_MODES[trace] || trace}）。`)
    else say('')
  } catch(error) {
    turn.fail()
    throw error
  } finally {
    turn.finish()
    controller = null
    $('stop').hidden = true
  }
}

// ---------- 历史会话（服务端为准，插件不写磁盘） ----------
function showHistory(open) {
  const toggle = $('historyBtn')
  $('drawer').hidden = !open
  toggle.ariaExpanded = String(open)
  toggle.title = toggle.ariaLabel = open ? '收起历史会话' : '展开历史会话'
  if (!open) return toggle.focus()
  $('options').open = false
  if (!$('sessionList').inert) return loadSessions(true)
}
$('historyBtn').onclick = () => showHistory($('historyBtn').ariaExpanded !== 'true')
$('shade').onclick = () => showHistory(false)
document.onkeydown = event => {
  if (event.key === 'Escape' && attachments.closeMenu()) return
  if (event.key === 'Escape' && !$('drawer').hidden) showHistory(false)
}
$('reload').onclick = () => loadSessions(true)
$('find').onchange = () => { sessionKeyword = $('find').value.trim(); return loadSessions(true) }
$('more').onclick = () => loadSessions(false)
let sessionKeyword = ''

async function loadSessions(reset, quiet) {
  const hint = $('historyHint')
  if (!readToken()) {
    $('sessionList').replaceChildren()
    $('more').hidden = true
    hint.textContent = '请在设置中登录后查看历史会话。'
    return
  }
  hint.textContent = '正在加载…'
  const page = reset ? 1 : sessionPage + 1
  if (!quiet) say('正在读取历史会话…')
  try {
    const found = await HISTORY.list(readToken(), {page, size: 40, keyword: sessionKeyword})
    sessionPage = page
    sessionTotal = found.total
    sessionRows = reset ? found.records : sessionRows.concat(found.records)
    paintSessions()
    hint.textContent = sessionRows.length ? '' : sessionKeyword ? '未找到相关会话' : '暂无历史会话'
    if (!quiet) say(`共 ${found.total} 个会话，已载入 ${sessionRows.length} 个。`)
  } catch (error) { hint.textContent = error.message || String(error) }
}

function paintSessions() {
  const list = $('sessionList')
  list.replaceChildren()
  $('more').hidden = sessionRows.length >= sessionTotal
  for (const row of sessionRows) {
    const node = document.createElement('li')
    const title = document.createElement('button')
    title.className = 'session-open'
    title.textContent = sessionTitle(row)
    title.title = (row.createTime || '') + '\n' + row.chatGroupId
    title.onclick = () => openSession(row.chatGroupId)
    const pin = document.createElement('button')
    pin.className = 'session-pin'
    pin.textContent = '置顶'
    pin.onclick = () => act(() => HISTORY.pin(readToken(), [row.chatGroupId], true), '已置顶')
    const rename = document.createElement('button')
    rename.className = 'session-rename'
    rename.textContent = '改名'
    rename.onclick = () => {
      const title2 = prompt('会话名称', sessionTitle(row))
      if (title2 === null) return
      return act(() => HISTORY.rename(readToken(), row.chatGroupId, title2.trim()), '已改名')
    }
    const del = document.createElement('button')
    del.className = 'session-del'
    del.textContent = '删除'
    del.onclick = () => {
      if (!confirm('从校方服务器删除这个会话？不可恢复。')) return
      return act(() => HISTORY.remove(readToken(), [row.chatGroupId]), '已删除', () => loadSessions(true, true))
    }
    const actions = document.createElement('details')
    actions.name = 'session-actions'
    const menu = document.createElement('summary')
    menu.textContent = '•••'
    menu.ariaLabel = '会话操作'
    actions.append(menu, pin, rename, del)
    node.append(title, actions)
    list.append(node)
  }
}

async function act(run, done, then) {
  say('正在提交…')
  try {
    await run()
    say(done + '。')
    if (then) return then()
    loadSessions(true, true)
  } catch (error) { say(error.message || String(error)) }
}

async function openSession(chatGroupId) {
  say('正在载入会话…')
  try {
    const rows = await HISTORY.read(readToken(), chatGroupId)
    const restored = historyTurns(rows)
    if (!restored.turns.length) return say('这个会话没有可恢复的消息。')
    attachments.clear()
    groupId = chatGroupId
    historyMessages.length = 0
    turnCards.length = 0
    for (const message of restored.messages) historyMessages.push(message)
    $('thread').replaceChildren()
    for (const turn of restored.turns) {
      const presetFiles = turn.images?.length ? {imageUrls: turn.images, imageUrl: turn.images[0]} : {}
      const card = renderTurn(turn.question, {
        question: turn.question,
        historyStart: turn.msgIndex,
        presetFiles,
      })
      if (turn.think) card.reasoning(turn.think)
      card.content(turn.answer)
      card.sources(turn.sources)
      card.usage(turn.usage && {promptTokens: turn.usage.promptTokens})
      if (turn.search?.length) card.note('本轮由模型发起检索：' + turn.search.join(' / '))
      card.finish()
    }
    const last = [...restored.turns].reverse().find(t => t.aiType)
    if (last && models.has(last.aiType)) {
      $('model').value = last.aiType
      syncThink()
    }
    showHistory(false)
    $('result').hidden = true
    say(`已载入 ${restored.turns.length} 轮，接着问就会继续在这个会话里（${groupId}）。`)
  } catch (error) { say(error.message || String(error)) }
}
