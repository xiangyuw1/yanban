// ==UserScript==
// @name         GenAI 凭证桥（研伴）
// @namespace    https://github.com/wangblog0/webgenai
// @version      1
// @description  把上海科技大学 GenAI 登录后的访问令牌转发给自己的研伴站点，密码不经过任何第三方
// @match        https://genai.shanghaitech.edu.cn/*
// @run-at       document-start
// @grant        none
// ==/UserScript==

// 只改这一行：填你自己部署的地址（必须 https，且与浏览器地址栏完全一致，不带结尾斜杠）。
const RELAY = 'https://yanban.example.com'

const TOKEN = 'yanban-bridge-v1'
const LS_KEYS = ['pro__Access-Token', 'Access-Token']

const isJwt = value => /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$/.test((value || '').trim())

function readCredential() {
  let found = null
  try { found = new URL(location.href).searchParams.get('token') } catch (ignored) {}
  if (!isJwt(found)) found = null
  if (!found) {
    for (const key of LS_KEYS) {
      const raw = localStorage.getItem(key) || ''
      if (isJwt(raw)) { found = raw.trim(); break }
      try {
        const stored = JSON.parse(raw)
        if (stored && isJwt(stored.value)) { found = stored.value.trim(); break }
      } catch (ignored) {}
    }
  }
  if (!found) return null
  let exp = null
  try {
    const payload = found.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
    exp = JSON.parse(atob(payload + '='.repeat((4 - payload.length % 4) % 4))).exp || null
  } catch (ignored) {}
  return {token: found, exp: exp ? exp * 1000 : null}
}

function relay() {
  if (!window.opener || window.opener.closed) return false
  const credential = readCredential()
  if (!credential || (credential.exp && credential.exp < Date.now())) return false
  try { window.opener.postMessage({type: 'genai-bridge', token: TOKEN, credential}, RELAY) } catch (ignored) { return false }
  return true
}

relay()
if (!window.__genaiBridgeTimer) {
  window.__genaiBridgeTimer = true
  for (const delay of [400, 1200, 3000, 7000, 15000]) setTimeout(relay, delay)
  let last = ''
  setInterval(() => {
    const now = localStorage.getItem('pro__Access-Token') || ''
    if (now !== last) { last = now; relay() }
  }, 1000)
  document.addEventListener('visibilitychange', () => { if (!document.hidden) relay() })
}
