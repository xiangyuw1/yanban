import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import assert from 'node:assert/strict'

const stub = () => ({
  value:'', textContent:'', hidden:null, disabled:null, checked:false, open:false, title:'',
  className:'', appended:[], options:[],
  replaceChildren(){ this.appended = [] }, append(...items){ this.appended.push(...items) },
  add(option){ this.options.push(option) },
})
const panel = () => {
  const fields = {}
  return {fields, get: id => fields[id] ??= stub()}
}
const jwt = (exp, username) => 'eyJhbGciOiJIUzI1NiJ9.' +
  Buffer.from(JSON.stringify({exp, username})).toString('base64url') + '.sIg_xxxx'
const modelRecords = [
  {aiType:'deepseek-chat', rootAiType:'xinference', simpleName:'DeepSeek-Chat', enableDeepThink:1,
   thinkingFieldValue:'{"thinking": true, "reasoning_effort": "high"}'},
  {aiType:'qwen-instruct', rootAiType:'xinference', simpleName:'Qwen-3.8', enableDeepThink:0},
]
const modelJson = async () => ({success:true, result:{records:modelRecords}})

// ---------- token.js：凭证只认官方域名 ----------
const helpers = runInNewContext(readFileSync('ui/token.js','utf8') +
  ';({tokenFromUrl, tokenFromStorage, jwtExpiry, jwtAccount})', {URL, atob: s => Buffer.from(s,'base64').toString('binary')})
const signed = jwt(1_800_000_000, 'demo-user')
assert.equal(helpers.tokenFromUrl('https://genai.shanghaitech.edu.cn/?token=' + signed), signed)
assert.equal(helpers.tokenFromUrl('https://genai.shanghaitech.edu.cn?token=' + signed), signed, '302 目标无斜杠')
assert.equal(helpers.tokenFromUrl('https://genai.shanghaitech.edu.cn/dialogue?redirect=%2F'), null)
assert.equal(helpers.tokenFromUrl('https://evil.example.com/?token=' + signed), null, '跨站 URL 里的 token 不接受')
assert.equal(helpers.tokenFromUrl('https://genai.shanghaitech.edu.cn.evil.example/?token=' + signed), null)
assert.equal(helpers.tokenFromUrl('not a url'), null)
assert.equal(helpers.tokenFromStorage(JSON.stringify({value:signed, expire:'2026-12-15T12:00:00Z'})), signed, 'vue-ls 结构')
assert.equal(helpers.tokenFromStorage(signed), signed, '裸 token')
assert.equal(helpers.tokenFromStorage('{"value":"nope"}'), null)
assert.equal(helpers.tokenFromStorage(null), null)
assert.equal(helpers.jwtExpiry(signed), 1_800_000_000_000)
assert.equal(helpers.jwtAccount(signed), 'demo-user')
assert.equal(helpers.jwtExpiry('garbage'), null)

// ---------- genai.js：流式协议 ----------
const parsed = []
const stream = runInNewContext(readFileSync('ui/genai.js','utf8') +
  ';({streamReply, parseOther})', {TextDecoderStream, setTimeout, Promise})
const frames = [
  'data: {"stage":"searching"}',
  'data:{"stage":"searched","count":20}',
  'data: {"choices":[{"delta":{"reasoning_content":"先想"}}]}',
  'data: {"choices":[{"delta":{"content":"答"}}]}',
  'data: {"choices":[{"delta":{"content":"案"},"finish_reason":"stop"}]}',
  'data: [DONE]',
  'data:{"other":' + JSON.stringify(JSON.stringify({totalTokens:5770, promptTokens:4376, completionTokens:1394,
    answerGroupId:'1449', netResults:{links:[{num:1, title:'来源一', link:'https://a.example/x', snippet:'s'},
      {num:2, title:'坏', link:'javascript:evil'}]}})) + '}',
]
const finish = await stream.streamReply(
  new Response(frames.join('\n\n') + '\n\n'),
  {content:t=>parsed.push(['c',t]), reasoning:t=>parsed.push(['r',t]),
   stage:(s,c)=>parsed.push(['s',s,c]), usage:u=>parsed.push(['u',u.links.length,u.usage.totalTokens])})
assert.equal(finish, 'stop')
assert.deepEqual(parsed, [['s','searching',undefined],['s','searched',20],['r','先想'],['c','答'],['c','案'],['u',1,5770]],
  'other 帧在 [DONE] 之后到达，仍要解析出来源与用量')
const parsedOther = stream.parseOther('{"netResults":{"links":[{"link":"https://a"}]}}')
assert.equal(parsedOther.usage, null)
assert.equal(parsedOther.links.length, 1)
assert.equal(parsedOther.links[0].link, 'https://a')
assert.equal(stream.parseOther('not json').links.length, 0)
await assert.rejects(stream.streamReply(new Response('data: {}'), () => {}), /中断/)
await assert.rejects(stream.streamReply(new Response('data: {"success":false,"message":"该模型无使用权限"}'), () => {}), /该模型无使用权限/)
await stream.streamReply(new Response('data: {"choices":[{"delta":{"content":"x"},"finish_reason":"length"}]}\ndata: [DONE]\n\n'), () => {})

// ---------- app.js 网页模式：外部检索 + 载荷 ----------
const {fields, get: byId} = panel()
const getElementById = byId
let request, asked = []
const context = {
  document:{getElementById, createElement: () => stub()}, location:{protocol:'https:'},
  AbortSignal, AbortController, TextDecoderStream, setTimeout, URL,
  Option: class {constructor(text,value){this.text=text;this.value=value}},
  fetch: async (url, options={}) => {
    asked.push(url)
    request = {url, options}
    if (String(url).includes('aiModel/list')) return {ok:true, json: modelJson}
    const results = [{url:'https://example.org',description:'brave',content:'tavily',text:'exa'},{url:'javascript:bad'}]
    return {ok:true, json: async () => String(url).includes('brave')
      ? {web:{results: results.map(({url,description}) => ({url,description}))}}
      : {results: results.map(r => ({...r, content: String(url).includes('exa') ? undefined : r.content, description: undefined}))}}
  },
}
runInNewContext(readFileSync('ui/app.js','utf8'), context)
runInNewContext(readFileSync('ui/genai.js','utf8'), context)
const submit = () => fields.compose.onsubmit({preventDefault(){}})
getElementById('access').value = 'fixture'
getElementById('limit').value = '30000'
getElementById('question').value = '中文 & test'
getElementById('online').checked = true
await submit()
assert.match(fields.status.textContent, /API Key/)
fields.key.value = 'test-key'
for (const engine of ['Brave','Exa','Tavily']) {
  fields.engine.value = engine
  await submit()
  assert.equal(request.options.credentials, 'omit')
  assert.ok(!request.url.includes('test-key'))
  assert.ok(fields.draft.value.includes(engine.toLowerCase()))
  assert.ok(!fields.draft.value.includes('javascript:'))
}
const web = {fields, get: byId, context}
context.fetch = async (url, options={}) => {request = {url, options}; return {ok:true, json: modelJson}}
await getElementById('refresh').onclick()
assert.deepEqual(getElementById('model').options.map(o => o.value), ['deepseek-chat','qwen-instruct'])
assert.match(fields.status.textContent, /2 个模型、1 个可开深度思考/)

await round(web, {model:'deepseek-chat', question:'第一问', think:true, native:false, token:'fixture'})
let payload = JSON.parse(request.options.body)
assert.equal(payload.thinking, true, '后端标记可思考的模型才透传 thinking')
assert.equal(payload.netGo, undefined, '不勾选就不发 netGo')
assert.equal(payload.rootAiType, 'xinference')
assert.equal(payload.aiType, 'deepseek-chat')
assert.equal(request.options.headers['X-Access-Token'], 'fixture')
const turn = fields.thread.appended.at(-1)
const byClass = cls => turn.appended.find(el => el.className === cls)
assert.equal(byClass('net-src').appended.length, 0, '无 netResults 时不渲染来源')
assert.equal(byClass('usage').appended.length, 0)
assert.match(byClass('usage').textContent, /total 3/)
assert.equal(web.fields.question.value, '', '成功后清空输入框')

await round(web, {model:'qwen-instruct', question:'第二问', think:true, native:true, token:'fixture'})
payload = JSON.parse(request.options.body)
assert.equal(payload.thinking, undefined, '无思考参数的模型不得发送 thinking')
assert.equal(payload.netGo, true, '官网联网开关透传 netGo')
assert.equal(payload.aiType, 'qwen-instruct')
assert.deepEqual(payload.messages, [{role:'user',content:'第一问'},{role:'assistant',content:'ok 来源'}], '多轮上下文保留')
const cited = fields.thread.appended.at(-1)
assert.equal(cited.appended.find(el => el.className === 'net-src').appended.length, 1, 'netGo 来源渲染成链接')
assert.equal(cited.appended.find(el => el.className === 'net-src').appended[0].href, 'https://a.example/1')

async function round({context, get}, {model, question, think, native, token}) {
  context.fetch = async (url, options={}) => {
    request = {url, options}
    if (String(url).includes('aiModel/list')) return {ok:true, json: modelJson}
    const body = ['data: {"choices":[{"delta":{"content":"ok 来"}}]}',
      'data: {"choices":[{"delta":{"content":"源"},"finish_reason":"stop"}]}',
      'data: [DONE]',
      native ? 'data:{"other":' + JSON.stringify(JSON.stringify({totalTokens:3, promptTokens:1, completionTokens:2,
        netResults:{links:[{num:1,title:'来源',link:'https://a.example/1'}]}})) + '}'
      : 'data:{"other":' + JSON.stringify(JSON.stringify({totalTokens:3, promptTokens:1, completionTokens:2})) + '}',
    ].join('\n\n')
    return new Response(body + '\n\n')
  }
  get('model').value = model
  get('question').value = question
  get('think').checked = think
  get('native').checked = native
  get('online').checked = false
  get('access').value = token
  await get('compose').onsubmit({preventDefault(){}})
}

// 思考档位提示（只读展示，来自后端模型配置）
getElementById('model').value = 'qwen-instruct'
context.syncThink()
assert.equal(getElementById('think').disabled, true, '不可思考模型禁用开关')
assert.equal(getElementById('think').checked, false)
getElementById('model').value = 'deepseek-chat'
context.syncThink()
assert.match(getElementById('think').title, /reasoning_effort/)

// 凭证失效与错误提示
getElementById('online').checked = false
getElementById('question').value = '认证过期'
context.fetch = async () => ({ok:false, status:401})
await submit()
assert.match(fields.status.textContent, /401/)
getElementById('question').value = '裸问题'
await submit()
assert.equal(fields.draft.value, '裸问题')
assert.match(fields.status.textContent, /HTTP 401/)

// 上游判定凭证失效 → 引导重新登录
context.fetch = async () => new Response('data: {"success":false,"message":"Token失效，请重新登录","code":500}\n\n')
getElementById('question').value = '过期后再问'
await submit()
assert.match(fields.status.textContent, /Token失效/)
assert.match(getElementById('cred').textContent, /凭证已失效，请重新登录/)

// renderTurn：思维链 / 来源 / 用量落到 DOM
const card = context.renderTurn('题目')
card.reasoning('一段思考')
card.content('正文')
card.sources([{num:1, title:'标题', link:'https://a.example'}])
card.usage({promptTokens:1, completionTokens:2, totalTokens:3})
assert.equal(card.text(), '正文')
const article = fields.thread.appended.at(-1)
const find = cls => article.appended.find(el => el.className === cls)
assert.equal(find('think').hidden, false)
assert.match(find('think').appended[0].textContent, /思维链 · 4 字符/)
assert.equal(find('net-src').appended[0].href, 'https://a.example')
assert.match(find('usage').textContent, /total 3/)

// ---------- app.js 扩展模式：自动取凭证 ----------
const side = panel()
const messages = []
let storageListener
const live = jwt(Math.floor(Date.now()/1000) + 3600, 'demo-user')
const ext = {
  document:{getElementById: side.get, createElement: () => stub()}, location:{protocol:'chrome-extension:'},
  AbortSignal, setTimeout, URL, TextDecoderStream, AbortController,
  Option: class {constructor(text,value){this.text=text;this.value=value}},
  chrome:{
    runtime:{sendMessage: async message => { messages.push(message); return message.type === 'credential:get'
      ? {ok:true, credential:{token:live, account:'demo-user', exp:Date.now()+3600e3}} : {ok:true} }},
    storage:{onChanged:{addListener: fn => storageListener = fn}, session:{remove: async () => {}}},
  },
  fetch: async (url, options={}) => {request = {url, options}; return new Response('data: {"choices":[{"delta":{"content":"好"},"finish_reason":"stop"}]}\ndata: [DONE]\n\n')},
}
runInNewContext(readFileSync('ui/app.js','utf8'), ext)
runInNewContext(readFileSync('ui/genai.js','utf8'), ext)
await new Promise(resolve => setImmediate(resolve))
assert.deepEqual(messages.map(m => m.type), ['credential:get'], '打开侧栏即尝试复用已存凭证')
assert.match(side.get('cred').textContent, /已连接 demo-user，凭证剩余约 1 小时/)
assert.equal(side.get('access').value, '', 'token 不写进可见输入框')
side.get('login').onclick()
assert.deepEqual(messages.map(m => m.type), ['credential:get','credential:login'])
storageListener({genaiCredential:{newValue:{token:live, account:'demo-user', exp:Date.now()+3600e3}}}, 'session')
assert.match(side.get('cred').textContent, /已连接 demo-user/)
storageListener({genaiCredential:{newValue:{token:live, account:'demo-user', exp:Date.now()-1000}}}, 'session')
assert.match(side.get('cred').textContent, /凭证已过期，请重新登录/)
side.get('limit').value = '30000'
side.get('model').value = 'deepseek-chat'
side.get('question').value = '无凭证发送'
request = null
await side.get('compose').onsubmit({preventDefault(){}})
assert.match(side.get('status').textContent, /登录/, '凭证过期后拒绝发送并提示重新登录')
assert.equal(request, null, '过期凭证不会被用于请求')
await side.get('forget').onclick()
assert.match(side.get('cred').textContent, /凭证已清除/)
assert.deepEqual(messages.map(m => m.type), ['credential:get','credential:login','credential:clear'])

// ---------- background.js：跟随官方登录页取回凭证 ----------
const sw = {events: {}, store: {}, closed: [], URL, atob: s => Buffer.from(s, 'base64').toString('binary')}
const store = sw.store
sw.chrome = {
  sidePanel:{setPanelBehavior(){}},
  storage:{session:{
    get: async key => key ? {[key]: store[key]} : {...store},
    set: async object => Object.assign(store, object),
    remove: async key => { delete store[key] },
  }},
  tabs:{
    create: async ({url}) => { sw.events.created = url; return {id:7} },
    remove: async id => sw.closed.push(id),
    query: async () => [{id:9}],
    onRemoved:{addListener: fn => sw.events.removed = fn},
  },
  scripting:{executeScript: async ({target}) => [{result: [storageRead[target.tabId] ?? null, null]}]},
  webNavigation:{onCommitted:{addListener: fn => sw.events.committed = fn}},
  runtime:{id:'ext', onMessage:{addListener: fn => sw.events.message = fn}},
}
sw.importScripts = file => runInNewContext(readFileSync('ui/' + file,'utf8'), sw)
const storageRead = {}
runInNewContext(readFileSync('ui/background.js','utf8'), sw)
const ask = type => new Promise(resolve => sw.events.message({type}, {id:'ext'}, resolve))
const commit = (tabId, url) => sw.events.committed({tabId, frameId:0, url})
const future = jwt(Math.floor(Date.now()/1000) + 7200, 'demo-user')
const stale = jwt(Math.floor(Date.now()/1000) - 60, 'demo-user')

assert.equal((await ask('credential:get')).ok, false, '初始无凭证')
const login = await ask('credential:login')
assert.equal(login.ok, true)
assert.equal(sw.events.created, 'https://genai.shanghaitech.edu.cn/htk/user/login', '打开的是官方登录入口')

await commit(7, 'https://ids.shanghaitech.edu.cn/authserver/login?service=x')
assert.equal(store.genaiCredential, undefined, 'CAS 页面不写凭证')
await commit(11, 'https://genai.shanghaitech.edu.cn?token=' + future)
assert.equal(store.genaiCredential, undefined, '非本扩展打开的标签页不接管')

await commit(7, 'https://genai.shanghaitech.edu.cn?token=' + stale)
assert.equal(store.genaiCredential, undefined, '过期 token 不采用')
await commit(7, 'https://genai.shanghaitech.edu.cn?token=' + future)
assert.equal(store.genaiCredential.token, future, '地址栏里的 token 被回收')
assert.equal(store.genaiCredential.exp, (Math.floor(Date.now()/1000) + 7200) * 1000)
assert.deepEqual(sw.closed, [7], '取到凭证后关闭登录页')
assert.match((await ask('credential:get')).credential.account, /demo-user/)

// 地址栏没有 token 时，走过 CAS 的标签页才允许读 localStorage 兜底
await ask('credential:login')
await commit(7, 'https://ids.shanghaitech.edu.cn/authserver/login?service=x')
storageRead[7] = JSON.stringify({value: future, expire:'2026-12-16'})
delete store.genaiCredential
await commit(7, 'https://genai.shanghaitech.edu.cn/dialogue')
assert.equal(store.genaiCredential.token, future, '兜底读取 localStorage')

// 用户中途关掉登录页 → 不再跟踪该标签页
sw.events.removed(7)
delete store.genaiCredential
await commit(7, 'https://genai.shanghaitech.edu.cn?token=' + future)
assert.equal(store.genaiCredential, undefined, '已关闭的标签页不再接管')

storageRead[9] = stale
assert.equal((await ask('credential:read-tab')).ok, false, '过期会话不回填')
storageRead[9] = future
assert.equal((await ask('credential:read-tab')).credential.token, future)
await ask('credential:clear')
assert.equal((await ask('credential:get')).ok, false, '清除后需要重新登录')
assert.equal((await ask('something:else')).ok, false)
