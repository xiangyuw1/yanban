const base = 'https://genai.shanghaitech.edu.cn/htk/'
async function request(path,token,options) {
  const response = await fetch(base + path,{
    ...options, credentials:'omit', redirect:'error', cache:'no-store',
    headers:{'X-Access-Token':token,...(typeof options.body === 'string' ? {'Content-Type':'application/json'} : {})}
  })
  if (!response.ok) throw Error('GenAI 请求失败 HTTP '+response.status+'，请检查接口权限与参数。')
  return response
}

// handlers: {content, reasoning, stage, usage}，全部可选。
// 上游在 [DONE] 之后还会补一帧 {"other":...}（用量 + netResults 来源），随后才关闭连接，
// 因此收到 [DONE] 不能直接返回，要继续排空（带宽限超时，防止连接不关闭时挂住）。
async function streamReply(response, handlers) {
  const h = typeof handlers === 'function' ? {content:handlers} : (handlers || {})
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let pending = '', finish = null, ended = false
  const next = () => ended
    ? Promise.race([reader.read(), new Promise(resolve => setTimeout(() => resolve({grace:true}), 800))])
    : reader.read()
  try {
    while (true) {
      const {done, value, grace} = await next()
      if (grace) break
      const lines = (pending + (value || '')).split('\n')
      pending = done ? '' : lines.pop()
      for (let line of lines) {
        line = line.trim()
        if (!line || /^(event:|id:|retry:|:)/.test(line)) continue
        const data = line.replace(/^data:\s*/, '')
        if (data === '[DONE]') { ended = true; continue }
        let item
        try { item = JSON.parse(data) }
        catch { throw Error('GenAI 返回格式异常，请检查登录状态。') }
        if (item.success === false || item.error || (item.code >= 400 && !item.choices))
          throw Error('GenAI 拒绝请求：' + (item.message || '请检查接口凭证和模型权限。'))
        if (item.stage) { h.stage?.(item.stage, item.count); continue }
        if (item.other) { h.usage?.(parseOther(item.other)); continue }
        const choice = item.choices?.[0]
        const delta = choice?.delta || choice?.message || {}
        const think = delta.reasoning_content ?? delta.reasoning
        if (typeof think === 'string' && think) h.reasoning?.(think)
        if (typeof delta.content === 'string' && delta.content) h.content?.(delta.content)
        if (choice?.finish_reason != null) finish = choice.finish_reason
      }
      if (done) break
    }
    if (!ended && finish == null) throw Error('回复意外中断，本轮未加入上下文。')
    return finish
  } finally { await reader.cancel().catch(()=>{}) }
}

function parseOther(raw) {
  let other
  try { other = typeof raw === 'string' ? JSON.parse(raw) : raw }
  catch { return {links:[], usage:null} }
  const {promptTokens, completionTokens, totalTokens, answerGroupId} = other || {}
  return {
    usage: totalTokens != null ? {promptTokens, completionTokens, totalTokens} : null,
    answerGroupId,
    links: (other?.netResults?.links || []).filter(l => /^https?:\/\//i.test(l.link || '')),
  }
}

// 来源合并：不同域名转载同一篇稿件时（实测 netGo 一批里出现同稿 4 个镜像）只保留一条，
// 并把招标采购类公告降到最后——它们与问题几乎无关，但会占掉 20 个槽位。
const NOISY_TITLE = /询价|采购|中标|结果公告|招标|竞争性磋商/
// 转载镜像的标题只差站点后缀（「…加息25个基点_新浪财经_新浪网」vs「…_腾讯新闻」），
// 所以整题比对压不住；去掉后缀段再取前 16 字作键，短标题不参与去重。
function titleKey(title) {
  const base = String(title || '').toLowerCase().split(/[_|｜—–-]/)[0].replace(/[\s\p{P}\p{S}]+/gu, '')
  return base.length >= 16 ? base.slice(0, 16) : base.length >= 8 ? base : ''
}

function sourceKey(row) {
  const url = String(row.url || '').toLowerCase()
    .replace(/^[a-z]+:\/\//, '').replace(/^www\./, '').replace(/[?#].*$/, '').replace(/\/$/, '')
  return [url, titleKey(row.title)]
}

function dedupeSources(rows) {
  const urls = new Set(), titles = new Set(), kept = []
  for (const row of rows) {
    if (!/^https?:\/\//i.test(row.url || '')) continue
    const [url, title] = sourceKey(row)
    if (urls.has(url) || (title && titles.has(title))) continue
    urls.add(url)
    if (title) titles.add(title)
    kept.push(row)
  }
  return kept
}

function mergeSources(rows) {
  const kept = dedupeSources(rows)
  return kept.filter(r => !NOISY_TITLE.test(r.title || '')).concat(kept.filter(r => NOISY_TITLE.test(r.title || '')))
}
