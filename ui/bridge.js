// 服务器托管版的中转件。两种用法共用：
// 1) 作为油猴脚本 / 书签注入到 genai 页面：把 token 主动 postMessage 给用户站点。
// 2) 作为本项目的首个脚本加载：把旧版本遗留在 localStorage 的明文凭证搬进 sessionStorage。
// 注入侧不需要本项目源码，把 GENAI_BRIDGE_TOKEN 与 allowed 换成自己的值即可。

// <GENAI_BRIDGE>
var GENAI_BRIDGE_TOKEN = 'yanban-bridge-v1'
var GENAI_BRIDGE_ALLOWED = ['http://localhost:8080', 'http://127.0.0.1:8099']
var GENAI_BRIDGE_LS_KEYS = ['pro__Access-Token', 'Access-Token']
// </GENAI_BRIDGE>

function genaiBridgeJwt(raw) {
  if (typeof raw !== 'string' || !raw) return null
  var direct = raw.trim()
  var token = /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$/.test(direct) ? direct : null
  if (!token) {
    try {
      var stored = JSON.parse(direct)
      var value = stored && stored.value
      if (typeof value === 'string' && /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$/.test(value.trim())) token = value.trim()
    } catch (ignored) {}
  }
  if (!token) return null
  var exp = null
  try {
    var payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
    exp = JSON.parse(atob(payload + '='.repeat((4 - payload.length % 4) % 4))).exp || null
  } catch (ignored) {}
  return {token: token, exp: exp ? exp * 1000 : null}
}

function genaiBridgeFromUrl() {
  try { return genaiBridgeJwt(new URL(location.href).searchParams.get('token')) } catch (ignored) { return null }
}
function genaiBridgeFromStorage() {
  for (var i = 0; i < GENAI_BRIDGE_LS_KEYS.length; i++) {
    var found = genaiBridgeJwt(localStorage.getItem(GENAI_BRIDGE_LS_KEYS[i]))
    if (found) return found
  }
  return null
}

// —— 注入侧：只在 genai 域里运行，且只发给白名单里的父窗口 ——
function genaiBridgePost() {
  if (!/^genai\.shanghaitech\.edu\.cn$/.test(location.hostname)) return false
  if (!window.opener || window.opener.closed) return false
  var found = genaiBridgeFromUrl() || genaiBridgeFromStorage()
  if (!found || (found.exp && found.exp < Date.now())) return false
  for (var i = 0; i < GENAI_BRIDGE_ALLOWED.length; i++) {
    try {
      window.opener.postMessage({type: 'genai-bridge', token: GENAI_BRIDGE_TOKEN, credential: found}, GENAI_BRIDGE_ALLOWED[i])
    } catch (ignored) {}
  }
  return true
}

if (/^genai\.shanghaitech\.edu\.cn$/.test(location.hostname) && window.opener) {
  genaiBridgePost()
  setTimeout(genaiBridgePost, 800)
  setTimeout(genaiBridgePost, 2500)
  setTimeout(genaiBridgePost, 6000)
  try {
    var last = ''
    setInterval(function () {
      var now = localStorage.getItem('pro__Access-Token') || ''
      if (now !== last) { last = now; genaiBridgePost() }
    }, 1000)
  } catch (ignored) {}
}

// —— 本站侧：搬离旧版明文，避免刷新后回到「不持久化」的假象 ——
function genaiBridgeMigrate() {
  var moved = []
  var legacy = {
    'yanban.search.keys': 'genaiSearchKeys',
    'yanban.credential': 'genaiCredential',
    'yanban.native': 'genaiNativeChecked',
    'yanban.think': 'genaiThinkChecked',
  }
  for (var from in legacy) {
    var raw
    try { raw = localStorage.getItem(from) } catch (ignored) { continue }
    if (raw === null) continue
    try {
      sessionStorage.setItem(legacy[from], raw)
      localStorage.removeItem(from)
      moved.push(from)
    } catch (ignored) {}
  }
  return moved
}
try { genaiBridgeMigrate() } catch (ignored) {}
