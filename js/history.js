// 会话历史：平台自己就把每个会话存在服务端（/htk/ai/history/*），所以本扩展不需要往磁盘写任何东西，
// 官网上开始的会话也能在这里继续聊；反过来，这里发起的会话在官网历史栏同样看得见。
// chatGroupId 由前端生成（19 位，与平台雪花 id 同形），服务端按它归组。

const HISTORY = {
  async list(token, options = {}) {
    const page = options.page || 1, size = options.size || 40
    let query = `ai/history/listByContentGroup?pageNo=${page}&pageSize=${size}`
    if (options.keyword) query += '&question=' + encodeURIComponent(options.keyword)
    const data = await (await request(query, token, {signal: AbortSignal.timeout(20000)})).json()
    if (!data.success) throw Error('历史读取失败：' + (data.message || '请检查凭证。'))
    const result = data.result || {}
    return {total: result.total || 0, records: result.records || [], page, size}
  },
  async read(token, chatGroupId) {
    const data = await (await request('ai/history/getByChatGroupId?chatGroupId=' + encodeURIComponent(chatGroupId),
      token, {signal: AbortSignal.timeout(30000)})).json()
    if (!data.success) throw Error('会话读取失败：' + (data.message || '请检查凭证。'))
    return data.result || []
  },
  rename(token, chatGroupId, title) { return post(token, 'ai/history/group/rename', {chatGroupId, title}) },
  pin(token, chatGroupIds, pinned) { return post(token, 'ai/history/group/pin', {chatGroupIds, pinned}) },
  remove(token, chatGroupIds) { return post(token, 'ai/history/group/delete', {chatGroupIds}) },
}

async function post(token, path, body) {
  const data = await (await request(path, token, {
    method: 'POST', body: JSON.stringify(body), signal: AbortSignal.timeout(20000),
  })).json()
  if (!data.success) throw Error((data.message || '操作失败。'))
  return data
}

function newGroupId() {
  return String(Date.now()) + String(Math.floor(Math.random() * 1e6)).padStart(6, '0')
}

// 列表里的 question 常常是我们注入的检索前言 + 真问题，标题优先用平台 title，否则取注入段落之后那句
function sessionTitle(row) {
  const raw = String(row.title || row.question || '').trim()
  const afterContext = raw.includes('\n\n') ? raw.slice(raw.lastIndexOf('\n\n') + 2) : raw
  const cleaned = afterContext.replace(/^以下网页资料.*$/m, '').trim()
  return (cleaned || raw || '未命名会话').replace(/\s+/g, ' ').slice(0, 46)
}

// 部分模型（实测 chatglm）把推理写成 <tink> 段，且平台有时只存了这一段、正文为空：
// 那种情况下把推理当正文显示，否则恢复出来的轮次是一片空白。
function splitThink(answer) {
  const text = String(answer || '')
  const matched = text.match(/^\s*<(think|tink)>([\s\S]*?)<\/\1>\s*/)
  if (!matched) return {think: '', answer: text.trim()}
  const think = matched[2].trim()
  const rest = text.slice(matched[0].length).trim()
  return rest ? {think, answer: rest} : {think: '', answer: think}
}

function historySources(raw) {
  if (!raw) return []
  let parsed
  try { parsed = typeof raw === 'string' ? JSON.parse(raw) : raw } catch { return [] }
  const links = Array.isArray(parsed) ? parsed : (parsed?.links || parsed?.netResults?.links || [])
  return links.filter(l => /^https?:\/\//i.test(l.link || l.url || ''))
    .map(l => ({url: l.link || l.url, title: l.title, from: '校方', note: String(l.snippet || '').slice(0, 140)}))
}

const SEARCH_MARK = /^\s*(?:```[a-zA-Z]*\s*)?<search>/i
const MATERIALS_MARK = /^web_search 返回以下资料/

// 平台会把检索轮也存进会话：一行 answer 是 <search>…，紧接着一行 question 是资料块、
// answer 才是真正回答。还原时把这两行配成一轮，资料不进上下文，只还原成来源列表。
function parseMaterials(text) {
  const rows = []
  for (const block of String(text || '').split(/\n\n/)) {
    const matched = block.match(/^\[(\d+)\] ([^\n]*)\n(https?:\/\/\S+)\n?([\s\S]*)$/)
    if (matched) rows.push({num: Number(matched[1]), title: matched[2], url: matched[3], from: '外部', note: matched[4].slice(0, 140)})
  }
  return rows
}

// 服务端返回顺序未文档化，统一按 createTime 升序，并把每轮拆成可续聊的 messages
function historyTurns(rows) {
  const ordered = [...rows].sort((a, b) => String(a.createTime || '').localeCompare(String(b.createTime || '')))
  const messages = []
  const turns = []
  for (let i = 0; i < ordered.length; i++) {
    const row = ordered[i]
    const images = Array.isArray(row.imageUrls) ? row.imageUrls : String(row.imageUrl || '').split(',')
    const message = userMessage(row.question, images.map(url => String(url).trim()).filter(Boolean))
    const parts = splitThink(row.answer)
    if (SEARCH_MARK.test(String(row.answer || ''))) {
      const call = parseSearchRequest(row.answer)
      const next = ordered[i + 1]
      const finalAnswer = next && MATERIALS_MARK.test(String(next.question || '')) ? splitThink(next.answer) : null
      if (finalAnswer) {
        if (row.question) messages.push(message)
        if (finalAnswer.answer) messages.push({role: 'assistant', content: finalAnswer.answer})
        turns.push({
          group: row.chatGroupId, aiType: (next && next.aiType) || row.aiType, time: row.createTime,
          question: row.question || '', answer: finalAnswer.answer, think: finalAnswer.think,
          search: call ? call.queries : [], sources: parseMaterials(next.question),
          usage: next && next.promptTokens ? {promptTokens: next.promptTokens} : null,
        })
        i++
        continue
      }
      turns.push({
        group: row.chatGroupId, aiType: row.aiType, time: row.createTime, question: row.question || '',
        answer: '', think: '', search: call ? call.queries : [], sources: [], usage: null,
      })
      if (row.question) messages.push(message)
      continue
    }
    if (MATERIALS_MARK.test(String(row.question || ''))) continue   // 孤立的资料行（前一行缺失）直接跳过
    if (row.question) messages.push(message)
    if (parts.answer) messages.push({role: 'assistant', content: parts.answer})
    turns.push({
      group: row.chatGroupId, aiType: row.aiType, time: row.createTime,
      question: row.question || '', answer: parts.answer, think: parts.think,
      search: [], sources: historySources(row.netSearchContent),
      usage: row.promptTokens ? {promptTokens: row.promptTokens} : null,
    })
  }
  return {turns, messages}
}
function userMessage(text, urls) {
  return {role:'user',content:urls?.length ? [{type:'text',text},
    ...urls.map(url => ({type:'image_url',image_url:{url,detail:'high'}}))] : text}
}
