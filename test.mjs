import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import assert from 'node:assert/strict'

const stub = () => ({
  value:'', textContent:'', hidden:null, disabled:null, checked:false, open:false, title:'',
  className:'', appended:[], options:[],
  replaceChildren(){ this.appended = [] }, append(...items){ this.appended.push(...items) },
  focus(){}, add(option){ this.options.push(option) },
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
  ';({streamReply, parseOther, mergeSources})', {TextDecoderStream, setTimeout, Promise})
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

// mergeSources：转载镜像去重、非 http 丢弃、采购公告降权
const mirror = stream.mergeSources([
  {url:'https://finance.eastmoney.com/a/202610293912783266.html', title:'投票结果10:2,美联储不加息,沃什宣布减少利率决议次数', from:'校方'},
  {url:'https://news.qq.com/rain/a/20261029A0223P00', title:'投票结果10:2，美联储不加息，沃什宣布减少利率决议次数', from:'校方'},
  {url:'https://www.sohu.com/a/1094127636_115362?scm=10004.1242260', title:'投票结果 10:2 美联储不加息 沃什宣布减少利率决议次数', from:'校方'},
  {url:'https://api.exa.ai/x', title:'空', from:'外部'},
  {url:'javascript:evil', title:'坏', from:'外部'},
  {url:'https://lib.example/faq', title:'图书馆讨论室预约及签到规则是什么?', from:'校方'},
  {url:'https://www.shanghaitech.edu.cn/2026/1209/c1428a1130635/page.htm', title:'上海科技大学游泳健身中心智能场馆设备租赁服务询价公告', from:'校方'},
])
assert.deepEqual([...mirror].map(r => r.url), [
  'https://finance.eastmoney.com/a/202610293912783266.html',
  'https://api.exa.ai/x',
  'https://lib.example/faq',
  'https://www.shanghaitech.edu.cn/2026/1209/c1428a1130635/page.htm',
], '同稿镜像只留一条，坏协议丢弃，询价公告排到最后')
assert.equal(stream.mergeSources([{url:'https://a/x', title:'Slide 1'}, {url:'https://a/y', title:'Slide 1'}]).length, 2,
  '短标题不作为去重键')
assert.equal(stream.mergeSources([{url:'https://a/x', title:'T'}, {url:'http://www.a/x#frag', title:'T2'}]).length, 1,
  '协议/www/锚点视为同一 URL')

// 2026-12-14 实测 netGo 返回的一批转载稿：站点后缀不同，整题比对压不住
const mirrors = stream.mergeSources([
  {url:'https://a/1', title:'无视特朗普降息呼吁!美联储12:0全票通过加息25个基点,明年还要加2-3次_大风号_凤凰网'},
  {url:'https://b/2', title:'美联储,加息25个基点!美股剧震_新浪财经_新浪网'},
  {url:'https://c/3', title:'无视特朗普降息呼吁!美联储12:0全票通过加息25个基点,明年还要加2-3次_腾讯新闻'},
  {url:'https://d/4', title:'美联储加息25个基点 点阵图释放更“鹰”信号 美股震荡_腾讯新闻'},
  {url:'https://e/5', title:'美联储加息25个基点 点阵图释放更“鹰”信号 美股震荡_广州日报大洋网'},
  {url:'https://f/6', title:'美联储如期加息25基点,通胀压力难消,市场紧盯明年利率走向'},
  {url:'https://g/7', title:'美联储如期加息25基点,通胀压力难消,市场紧盯明年利率走向|日本央行|货币政策|新西兰'},
  {url:'https://h/8', title:'美联储如期加息25基点,通胀压力难消,市场紧盯明年利率走向_新浪财经_新浪网'},
])
assert.equal(mirrors.length, 4, '8 条转载镜像压成 4 条独立稿件')
assert.deepEqual([...mirrors].map(r => r.url), ['https://a/1', 'https://b/2', 'https://d/4', 'https://f/6'])

// 服务器托管版要摸到的浏览器面：两个 storage 袋、message 监听、弹窗、确认框
function webBag(init = {}) {
  const bag = {session:{...init.session}, local:{...init.local}, opened:[], replaced:[], listeners:{}, confirmAnswer:true}
  bag.env = {
    sessionStorage:{getItem: k => k in bag.session ? bag.session[k] : null,
      setItem: (k, v) => { bag.session[k] = String(v) }, removeItem: k => { delete bag.session[k] }},
    localStorage:{getItem: k => k in bag.local ? bag.local[k] : null,
      setItem: (k, v) => { bag.local[k] = String(v) }, removeItem: k => { delete bag.local[k] }},
    history:{replaceState: (state, title, url) => bag.replaced.push(url)},
    addEventListener: (type, fn) => { bag.listeners[type] = fn },
    confirm: () => bag.confirmAnswer,
    window:{open: url => { bag.opened.push(url); return {closed:false} }, location:{href:''}, alert(){}},
    location:{protocol:'https:', href:init.href || 'https://yanban.example/'},
    atob: s => Buffer.from(s, 'base64').toString('binary'),
  }
  return bag
}

// ---------- app.js 网页模式：外部检索 + 载荷 ----------
const {fields, get: byId} = panel()
const getElementById = byId
let request, asked = []
const webEnv = webBag()
const context = {
  ...webEnv.env,
  document:{getElementById, createElement: () => stub()}, location:{protocol:'https:', href:'https://yanban.example/'},
  clearTimeout, AbortSignal, AbortController, TextDecoderStream, setTimeout, URL,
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
runInNewContext(readFileSync('ui/markdown-it.min.js','utf8'), context)
runInNewContext(readFileSync('ui/app.js','utf8'), context)
runInNewContext(readFileSync('ui/genai.js','utf8'), context)
const submit = () => fields.compose.onsubmit({preventDefault(){}})
getElementById('access').value = 'fixture'
getElementById('limit').value = '30000'
getElementById('question').value = '中文 & test'
getElementById('online').checked = true
await submit()
const realChat = context.chat
let lastExternal = null
context.chat = async (aiType, maxToken, query, chatInfo, external) => { lastExternal = external }
await submit()
assert.match(fields.status.textContent, /校方 netGo/, '无密钥时退回校方检索并说明其缺陷')
assert.equal(getElementById('native').checked, true, '退回时打开 netGo')
assert.deepEqual([...(lastExternal || [])], [], '退回时没有外部来源')
context.chat = realChat
getElementById('native').checked = false
getElementById('engine').value = 'Tavily'
getElementById('remember').checked = true
getElementById('key').value = 'test-key'
await getElementById('key').onchange()
assert.match(getElementById('keynote').textContent, /本标签页会话（sessionStorage/, '网页版默认只落 sessionStorage')
assert.equal(JSON.parse(webEnv.session.genaiSearchKeys).Tavily, 'test-key')
assert.equal(webEnv.local.genaiSearchKeys, undefined, '未勾选持久化时不写磁盘')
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
assert.match(cited.appended.find(el => el.className === 'net-src').appended[0].textContent, /\[校方\]/)

// 外部检索 + 校方 netGo：同一篇稿件只留先到的外部条目
context.fetch = async (url, options={}) => {
  request = {url, options}
  if (String(url).includes('tavily'))
    return {ok:true, json: async () => ({results:[{url:'https://a.example/1', title:'来源', content:'外部正文片段'}]})}
  return new Response('data: {"choices":[{"delta":{"content":"合并"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\ndata:{"other":'
    + JSON.stringify(JSON.stringify({netResults:{links:[{num:1, title:'来源', link:'https://a.example/1'}]}})) + '}\n\n')
}
getElementById('online').checked = true
getElementById('key').value = 'k'
getElementById('engine').value = 'Tavily'
getElementById('native').checked = true
getElementById('model').value = 'deepseek-chat'
getElementById('question').value = '并集问题'
await submit()
const merged = fields.thread.appended.at(-1).appended.find(el => el.className === 'net-src')
assert.equal(merged.appended.length, 1, '同稿镜像合并成一条')
assert.match(merged.appended[0].textContent, /^\[外部\] 1\. 来源/)
assert.ok(fields.draft.value.includes('外部正文片段'), '外部正文进入请求副本')
assert.equal(JSON.parse(request.options.body).netGo, true)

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
card.sources([{url:'https://a.example', title:'标题', from:'外部'}])
card.usage({promptTokens:1, completionTokens:2, totalTokens:3})
assert.equal(card.text(), '正文')
const article = fields.thread.appended.at(-1)
const find = cls => article.appended.find(el => el.className === cls)
assert.equal(find('think').hidden, false)
assert.match(find('think').appended[0].textContent, /思维链 · 4 字符/)
assert.equal(find('net-src').appended[0].href, 'https://a.example')
assert.match(find('usage').textContent, /total 3/)
assert.match(find('net-src').appended[0].textContent, /^\[外部\] 1\. 标题/)

const anon = context.renderTurn('无标题来源')
anon.sources([{url:'https://docs.example.io/pdf/guide.pdf', from:'外部'}, {url:'https://a.example', title:'标题', note:'片段', from:'校方'}])
const anonSrc = fields.thread.appended.at(-1).appended.find(el => el.className === 'net-src')
assert.match(anonSrc.appended[0].textContent, /\[外部\] 1\. docs\.example\.io/, '缺标题时退回域名而不是整条 URL')
assert.match(anonSrc.appended[1].title, /仅给约 100 字摘要/, '校方来源标注只有摘要')

// ---------- app.js 扩展模式：自动取凭证 ----------
const side = panel()
const messages = []
const keyStore = {}
let storageListener
const live = jwt(Math.floor(Date.now()/1000) + 3600, 'demo-user')
keyStore.Tavily = 'fixture-key'
const saved = []
const ext = {
  ...webBag().env,
  document:{getElementById: side.get, createElement: () => stub()}, location:{protocol:'chrome-extension:', href:'chrome-extension://abcdefghijklmnop/'},
  clearTimeout, AbortSignal, setTimeout, URL, TextDecoderStream, AbortController,
  Option: class {constructor(text,value){this.text=text;this.value=value}},
  chrome:{
    runtime:{sendMessage: async message => {
      messages.push(message)
      if (message.type === 'credential:get') return {ok:true, credential:{token:live, account:'demo-user', exp:Date.now()+3600e3}}
      if (message.type === 'credential:set') { saved.push(message.credential); return {ok:true, credential:message.credential} }
      if (message.type === 'search-key:set') {
        if (message.remember && message.key) keyStore[message.engine] = message.key
        else delete keyStore[message.engine]
        return {ok:true, remembered:!!keyStore[message.engine]}
      }
      if (message.type === 'search-key:get')
        return keyStore[message.engine] ? {ok:true, key:keyStore[message.engine], engine:message.engine} : {ok:false, error:'该引擎没有已保存的密钥。'}
      if (message.type === 'search-key:clear') { for (const k of Object.keys(keyStore)) delete keyStore[k]; return {ok:true} }
      return {ok:true}
    }},
    storage:{onChanged:{addListener: fn => storageListener = fn}, session:{remove: async () => {}}},
  },
  fetch: async (url, options={}) => {request = {url, options}; return new Response('data: {"choices":[{"delta":{"content":"好"},"finish_reason":"stop"}]}\ndata: [DONE]\n\n')},
}
side.get('engine').value = 'Tavily'
runInNewContext(readFileSync('ui/markdown-it.min.js','utf8'), ext)
runInNewContext(readFileSync('ui/app.js','utf8'), ext)
runInNewContext(readFileSync('ui/genai.js','utf8'), ext)
await new Promise(resolve => setImmediate(resolve))
const sent = () => messages.filter(m => m.type !== 'credential:set').map(m => m.type)
assert.deepEqual(sent(), ['credential:get', 'search-key:get'], '打开侧栏即复用凭证与检索密钥')
assert.ok(messages.some(m => m.type === 'credential:set'), '插件版接到的凭证同样经 background 落到 storage.session')
assert.match(side.get('cred').textContent, /已连接 demo-user，凭证剩余约 1 小时/)
assert.equal(side.get('access').value, '', 'token 不写进可见输入框')
side.get('login').onclick()
assert.deepEqual(sent(), ['credential:get', 'search-key:get', 'credential:login'])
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
assert.deepEqual(sent(),
  ['credential:get', 'search-key:get', 'credential:login', 'credential:clear', 'credential:clear'],
  '发现过期就清掉存储，再手动清除也不会出错')

// 检索密钥：仅内存持久化、按引擎分别保存、可清除
assert.match(side.get('keynote').textContent, /已记住 Tavily 密钥/, '打开侧栏即恢复已存密钥')
assert.equal(side.get('key').value, 'fixture-key', '恢复的密钥填回输入框')
keyStore.Brave = undefined
side.get('engine').value = 'Brave'
await side.get('engine').onchange()
assert.equal(side.get('key').value, '', '换到没有密钥的引擎时清空')
assert.match(side.get('keynote').textContent, /未保存/)
side.get('engine').value = 'Tavily'
await side.get('engine').onchange()
assert.equal(side.get('key').value, 'fixture-key', '换回来自动填')
side.get('key').value = 'rotated-key'
side.get('remember').checked = false
await side.get('key').onchange()
assert.equal(keyStore.Tavily, undefined, '不勾选就不落存储')
assert.match(side.get('keynote').textContent, /未保存/)
side.get('remember').checked = true
await side.get('key').onchange()
assert.equal(keyStore.Tavily, 'rotated-key')
side.get('question').value = '带密钥提问'
side.get('access').value = 'fixture'
side.get('limit').value = '30000'
side.get('online').checked = true
await side.get('compose').onsubmit({preventDefault(){}})
assert.equal(keyStore.Tavily, 'rotated-key', '发送时也会顺带保存当前密钥')
await side.get('forgetKey').onclick()
assert.equal(keyStore.Tavily, undefined, '清除密钥')
assert.equal(side.get('key').value, '')

// ---------- background.js：跟随官方登录页取回凭证 ----------
let uiTab = false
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
    create: async ({url}) => { sw.events.created = url; return {id: uiTab ? 12 : 7} },
    remove: async id => sw.closed.push(id),
    query: async ({url} = {}) => !url ? [] : String(url).includes('index.html')
      ? (uiTab ? [{id:12, windowId:2}] : []) : [{id:9}],
    update: async (id, props) => { sw.events.updated = [id, props] },
    onRemoved:{addListener: fn => sw.events.removed = fn},
  },
  windows:{update: async (id, props) => { sw.events.focusedWindow = [id, props] }},
  scripting:{executeScript: async ({target}) => [{result: [storageRead[target.tabId] ?? null, null]}]},
  webNavigation:{onCommitted:{addListener: fn => sw.events.committed = fn}},
  runtime:{id:'ext', getURL: path => 'chrome-extension://abcdef/' + path,
    onMessage:{addListener: fn => sw.events.message = fn}},
  commands:{onCommand:{addListener: fn => sw.events.command = fn}},
}
sw.importScripts = file => runInNewContext(readFileSync('ui/' + file,'utf8'), sw)
const storageRead = {}
runInNewContext(readFileSync('ui/background.js','utf8'), sw)
const ask = payload => new Promise(resolve => sw.events.message(typeof payload === 'string' ? {type:payload} : payload, {id:'ext'}, resolve))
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

// background.js 里的同一套规则
await ask({type:'search-key:set', engine:'Exa', key:'k-exa', remember:true})
assert.equal((await ask({type:'search-key:get', engine:'Exa'})).key, 'k-exa')
await ask({type:'search-key:set', engine:'Exa', key:'k-exa', remember:false})
assert.equal((await ask({type:'search-key:get', engine:'Exa'})).ok, false, 'remember:false 等于删除')
await ask({type:'search-key:set', engine:'Brave', key:'k-brave', remember:true})
await ask({type:'search-key:clear'})
assert.equal((await ask({type:'search-key:get', engine:'Brave'})).ok, false)

// 流式片段合并后渲染，保留原文供多轮上下文使用。
const mdTurn = context.renderTurn('Markdown')
const raw = '# 标题\n\n**加粗**\n\n|列|\n|---|\n|值|\n\n```js\nx < y\n```\n\n<img src=x> [链接](javascript:bad)'
mdTurn.content(raw.slice(0, 8))
mdTurn.content(raw.slice(8))
mdTurn.finish()
const html = fields.thread.appended.at(-1).appended.find(el => el.className === 'reply').innerHTML
assert.equal(mdTurn.text(), raw)
assert.match(html, /<h1>标题<\/h1>/)
assert.match(html, /<strong>加粗<\/strong>/)
assert.match(html, /<table>/)
assert.match(html, /x &lt; y/)
assert.doesNotMatch(html, /<img|href="javascript:/)

// ---------- 服务器托管版：桥接接收、存储降级、深链清理 ----------
{
  const legacy = jwt(Math.floor(Date.now()/1000) + 7200, 'demo-user')
  const second = jwt(Math.floor(Date.now()/1000) + 3600, 'other-user')
  const bag = webBag({local:{
    'yanban.search.keys': JSON.stringify({Tavily:'legacy-key'}),
    'yanban.credential': JSON.stringify({token: legacy, account:'demo-user', exp: Date.now()+7200e3}),
    'yanban.native':'true', 'yanban.think':'true',
  }, href:'https://yanban.example/'})
  const p = panel()
  const env = {...bag.env, document:{getElementById: p.get, createElement: () => stub()},
    AbortSignal, AbortController, TextDecoderStream, setTimeout, URL,
    Option: class {constructor(t,v){this.text=t;this.value=v}},
    fetch: async (url, options={}) => {request = {url, options}
      return new Response('data: {"choices":[{"delta":{"content":"好"},"finish_reason":"stop"}]}\ndata: [DONE]\n\n')}}
  runInNewContext(readFileSync('ui/markdown-it.min.js','utf8'), env)
  runInNewContext(readFileSync('ui/bridge.js','utf8'), env)
  assert.equal(bag.local['yanban.credential'], undefined, '旧版明文 localStorage 字段被清除')
  assert.equal(JSON.parse(bag.session.genaiCredential).token, legacy, '搬进 sessionStorage')
  assert.equal(JSON.parse(bag.session.genaiSearchKeys).Tavily, 'legacy-key')
  runInNewContext(readFileSync('ui/token.js','utf8') + '\n' + readFileSync('ui/genai.js','utf8'), env)
  runInNewContext(readFileSync('ui/app.js','utf8'), env)
  await new Promise(r => setImmediate(r))
  assert.match(p.get('cred').textContent, /已连接 demo-user/, 'sessionStorage 里的凭证自动接上')
  assert.equal(p.get('access').value, '', 'token 不写进输入框')
  p.get('access').value = ''
  p.get('limit').value = '30000'
  p.get('question').value = '接上的凭证能用吗'
  p.get('online').checked = false
  await p.get('compose').onsubmit({preventDefault(){}})
  assert.equal(request.options.headers['X-Access-Token'], legacy, '恢复的凭证直接用于请求')

  // 桥接：只认共享口令 + 白名单来源
  const receive = bag.listeners.message
  receive({data:{type:'genai-bridge', token:'wrong', credential:{token:second}}, origin:'https://yanban.example/'})
  assert.notEqual(p.get('cred').textContent, '')
  receive({data:{type:'genai-bridge', token:'yanban-bridge-v1', credential:{token:second, account:'other-user'}}, origin:'https://evil.example'})
  assert.match(p.get('status').textContent, /未授权来源/, '白名单外的 origin 丢弃')
  assert.equal(request.options.headers['X-Access-Token'], legacy, '未授权凭证没有被采用')
  p.get('bridge').value = 'https://relay.example  https://second.example'
  receive({data:{type:'genai-bridge', token:'yanban-bridge-v1', credential:{token:second, account:'other-user', exp:Date.now()+3600e3}}, origin:'https://relay.example'})
  assert.match(p.get('cred').textContent, /已连接 other-user/, '白名单里的自定义 origin 生效')
  assert.equal(JSON.parse(bag.session.genaiCredential).token, second, '接到的凭证写入 sessionStorage')

  p.get('login').onclick()
  assert.deepEqual(bag.opened, ['https://genai.shanghaitech.edu.cn/htk/user/login'], '网页版打开官方登录入口')
  assert.match(p.get('status').textContent, /桥接脚本/)
  p.get('grab').onclick()
  assert.match(p.get('status').textContent, /读不到跨域标签页/)

  // localStorage 落盘要显式勾选，且确认框可否决
  bag.confirmAnswer = false
  p.get('persist').checked = true
  p.get('persist').onchange()
  await new Promise(r => setImmediate(r))
  assert.equal(p.get('persist').checked, false, '拒绝确认则不落盘')
  assert.equal(bag.local.genaiCredential, undefined)
  bag.confirmAnswer = true
  p.get('persist').checked = true
  p.get('persist').onchange()
  await new Promise(r => setImmediate(r))
  assert.equal(JSON.parse(bag.local.genaiCredential).token, second, '勾选后写入 localStorage')
  p.get('key').value = 'tvly-new'
  p.get('remember').checked = true
  await p.get('key').onchange()
  assert.match(p.get('keynote').textContent, /localStorage/)
  p.get('persist').checked = false
  p.get('persist').onchange()
  await new Promise(r => setImmediate(r))
  assert.equal(bag.local.genaiCredential, undefined, '取消勾选即清除落盘副本')
  await p.get('wipe').onclick()
  assert.equal(bag.session.genaiCredential, undefined, '一键清除本机数据')
  assert.equal(p.get('key').value, '')
}

// 深链 ?token= 收进来后要抹掉地址栏
{
  const deep = jwt(Math.floor(Date.now()/1000) + 600, 'demo-user')
  const bag = webBag({href: 'https://yanban.example/?token=' + deep + '&from=mail'})
  const p = panel()
  const env = {...bag.env, document:{getElementById: p.get, createElement: () => stub()}, AbortSignal, setTimeout, URL,
    TextDecoderStream, AbortController, Option: class {}, fetch: async () => ({ok:true, json: async () => ({success:true, result:{records:[]}})})}
  runInNewContext(readFileSync('ui/markdown-it.min.js','utf8'), env)
  runInNewContext(readFileSync('ui/token.js','utf8') + '\n' + readFileSync('ui/genai.js','utf8'), env)
  runInNewContext(readFileSync('ui/app.js','utf8'), env)
  await new Promise(r => setImmediate(r))
  assert.match(p.get('cred').textContent, /已连接 demo-user/, '深链 token 被接住')
  assert.equal(bag.replaced.length, 1)
  assert.ok(!String(bag.replaced[0]).includes('token'), '地址栏不再残留 token')
  assert.match(String(bag.replaced[0]), /from=mail/, '其它参数保留')
}

// 注入侧：genai 页面里把 token 主动发给父窗口
{
  const fresh = jwt(Math.floor(Date.now()/1000) + 900, 'demo-user')
  const posts = []
  const injected = {
    location:{hostname:'genai.shanghaitech.edu.cn', href:'https://genai.shanghaitech.edu.cn/dialogue'},
    localStorage:{getItem: k => k === 'pro__Access-Token' ? JSON.stringify({value: fresh, expire:'2026-12-15T00:00:00Z'}) : null},
    window:{opener:{closed:false, postMessage: (payload, target) => posts.push([payload, target])}},
    atob: s => Buffer.from(s, 'base64').toString('binary'), setTimeout: () => 0, setInterval: () => 0, document:{addEventListener(){}},
  }
  runInNewContext(readFileSync('ui/bridge.js','utf8'), injected)
  assert.equal(posts.length, 2, '对允许列表逐个投递')
  assert.equal(posts[0][0].type, 'genai-bridge')
  assert.equal(posts[0][0].token, 'yanban-bridge-v1')
  assert.equal(posts[0][0].credential.token, fresh)
  assert.deepEqual(posts.map(p => p[1]), ['http://localhost:8080', 'http://127.0.0.1:8099'])

  const strangers = {...injected, window:{opener:{closed:false, postMessage: (payload, target) => posts.push([payload, target])}}}
  strangers.location = {hostname:'evil.example', href:'https://evil.example/'}
  runInNewContext(readFileSync('ui/bridge.js','utf8'), strangers)
  assert.equal(posts.length, 2, '非官网页面不投递')

  const noOpener = {...injected, window:{}}
  runInNewContext(readFileSync('ui/bridge.js','utf8'), noOpener)
  assert.equal(posts.length, 2, '不是我们打开的窗口就不投递')
}

// 整页标签：没有就新建，已有就聚焦，不叠副本
assert.equal((await ask({type:'ui:open-tab'})).ok, true)
assert.equal(sw.events.created, 'chrome-extension://abcdef/index.html', '后台直接开扩展页面')
uiTab = true
delete sw.events.created
await ask({type:'ui:open-tab'})
assert.equal(sw.events.created, undefined, '已开着的就不新建')
assert.equal(JSON.stringify(sw.events.updated), '[12,{"active":true}]')
assert.equal(JSON.stringify(sw.events.focusedWindow), '[2,{"focused":true}]')
sw.events.command('open-tab')
assert.equal(JSON.stringify(sw.events.updated), '[12,{"active":true}]', '快捷键走同一条路径')
sw.events.command('other')
assert.equal(JSON.stringify(sw.events.updated), '[12,{"active":true}]', '无关命令忽略')
