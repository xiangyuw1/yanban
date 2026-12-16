const THEME_KEY = 'yanban.theme'
const THEMES = {auto: '跟随系统', light: '浅色', dark: '深色'}

function readStoredTheme() {
  try {
    const saved = localStorage.getItem(THEME_KEY)
    return saved === 'light' || saved === 'dark' ? saved : 'auto'
  } catch { return 'auto' }
}

function systemPrefersDark() {
  return typeof matchMedia === 'function' && !!matchMedia('(prefers-color-scheme: dark)')?.matches
}

function resolvedTheme(mode = readStoredTheme()) {
  return mode === 'auto' ? (systemPrefersDark() ? 'dark' : 'light') : mode
}

function setRootTheme(mode) {
  const valid = mode === 'light' || mode === 'dark' ? mode : 'auto'
  const root = document.documentElement
  if (root) {
    if (root.dataset) root.dataset.theme = valid
    else root.setAttribute?.('data-theme', valid)
  }
  return valid
}

setRootTheme(readStoredTheme())
