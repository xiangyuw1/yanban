import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import assert from 'node:assert/strict'
const fields = {}
const getElementById = id => fields[id] ??= {replaceChildren(){},append(){},value:''}
let request
const context = {
  document:{getElementById,createElement:()=>({})},location:{protocol:'https:'},AbortSignal,
  fetch:async (url,options)=>{
    request={url,options}
    const results=[{url:'https://example.org',description:'brave',content:'tavily',text:'exa'},{url:'javascript:bad'}]
    return {ok:true,json:async()=>url.includes('brave')?{web:{results:results.map(({url,description})=>({url,description}))}}:{results:results.map(r=>({...r,content:url.includes('exa')?undefined:r.content,description:undefined}))}}
  }
}
runInNewContext(readFileSync('ui/app.js','utf8'),context)
getElementById('access').value='fixture'
getElementById('limit').value='30000'
const realChat=context.chat
context.chat=async()=>{}
const submit=()=>fields.compose.onsubmit({preventDefault(){}})
getElementById('question').value='中文 & test'
getElementById('online').checked=true
await submit()
assert.match(fields.status.textContent,/API Key/)
fields.key.value='test-key'
for(const engine of ['Brave','Exa','Tavily']){
  fields.engine.value=engine
  await submit()
  assert.equal(request.options.credentials,'omit')
  assert.ok(!request.url.includes('test-key'))
  assert.ok(fields.draft.value.includes(engine.toLowerCase()))
  assert.ok(!fields.draft.value.includes('javascript:'))
}
context.fetch=async()=>({ok:false,status:401})
await submit()
assert.match(fields.status.textContent,/401/)
fields.online.checked=false
await submit()
assert.equal(fields.draft.value,fields.question.value)
context.chat=realChat
Object.assign(context,{TextDecoderStream,AbortController})
runInNewContext(readFileSync('ui/genai.js','utf8'),context)
context.document.createElement=()=>({textContent:'',append(text){if(typeof text==='string')this.textContent+=text}})
getElementById('model').value='deepseek-chat'
context.fetch=async(url,options)=>{
  assert.equal(url,'https://genai.shanghaitech.edu.cn/htk/chat/start/chat')
  assert.equal(options.headers['X-Access-Token'],'fixture')
  request=JSON.parse(options.body)
  const bytes=new TextEncoder().encode('data: {"choices":[{"delta":{"content":"中"}}]}\r\ndata: {"choices":[{"delta":{"content":"文"},"finish_reason":"stop"}]}')
  return new Response(new ReadableStream({start(c){for(const b of bytes)c.enqueue(Uint8Array.of(b));c.close()}}))
}
await submit()
assert.equal(request.messages.length,0)
fields.question.value='继续'
await submit()
assert.equal(request.chatInfo,'继续')
assert.equal(request.messages[1].content,'中文')
assert.equal(request.rootAiType,'xinference')
await assert.rejects(context.streamReply(new Response('data: {}'),()=>{}),/中断/)
