// 凭证处理：只从官方域名取 token，不接触学号密码。纯函数，供 background.js 与测试复用。
const GENAI_ORIGIN = 'https://genai.shanghaitech.edu.cn'

function tokenFromUrl(url) {
  let parsed
  try { parsed = new URL(url) } catch { return null }
  if (parsed.origin !== GENAI_ORIGIN) return null
  const token = parsed.searchParams.get('token')
  return isJwt(token) ? token : null
}

function isJwt(token) {
  return typeof token === 'string' && /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$/.test(token.trim())
}

function tokenFromStorage(raw) {
  if (typeof raw !== 'string' || !raw) return null
  const direct = raw.trim()
  if (isJwt(direct)) return direct
  try {
    const stored = JSON.parse(direct)
    return isJwt(stored?.value) ? stored.value.trim() : null
  } catch { return null }
}

function jwtExpiry(token) {
  try {
    const payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
    return JSON.parse(atob(payload + '='.repeat((4 - payload.length % 4) % 4))).exp * 1000 || null
  } catch { return null }
}

function jwtAccount(token) {
  try {
    const payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
    return JSON.parse(atob(payload + '='.repeat((4 - payload.length % 4) % 4))).username || null
  } catch { return null }
}
