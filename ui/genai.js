const base = 'https://genai.shanghaitech.edu.cn/htk/'
async function request(path,token,options) {
  const response = await fetch(base + path,{
    ...options, credentials:'omit', redirect:'error', cache:'no-store',
    headers:{'X-Access-Token':token,...(options.body ? {'Content-Type':'application/json'} : {})}
  })
  if (!response.ok) throw Error('GenAI 请求失败 HTTP '+response.status+'，请检查接口权限与参数。')
  return response
}

async function streamReply(response, append) {
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let pending = ''
  try {
    while (true) {
      const {done,value} = await reader.read()
      const lines = (pending + (value || '')).split('\n')
      pending = done ? '' : lines.pop()
      for (let line of lines) {
        line = line.trim()
        if (!line || /^(event:|id:|retry:|:)/.test(line)) continue
        const data = line.replace(/^data:\s*/, '')
        if (data === '[DONE]') return
        let item
        try { item = JSON.parse(data) }
        catch { throw Error('GenAI 返回格式异常，请检查登录状态。') }
        if (item.error || item.success === false || (item.code >= 400 && !item.choices))
          throw Error('GenAI 拒绝请求，请检查接口凭证和模型权限。')
        const choice = item.choices?.[0]
        const text = choice?.delta?.content ?? choice?.message?.content
        if (typeof text === 'string') append(text)
        if (choice?.finish_reason != null) return choice.finish_reason
      }
      if (done) throw Error('回复意外中断，本轮未加入上下文。')
    }
  } finally { await reader.cancel().catch(()=>{}) }
}
