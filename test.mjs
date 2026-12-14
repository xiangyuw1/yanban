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
