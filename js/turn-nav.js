(() => {
  const thread = document.getElementById('thread')
  const nav = document.getElementById('turnNav')
  const preview = document.getElementById('turnPreview')
  let current
  let target

  function showPreview(button) {
    const box = button.getBoundingClientRect()
    preview.textContent = button.ariaLabel
    preview.hidden = false
    const y = box.top + box.height / 2 - preview.offsetHeight / 2
    preview.style.top = Math.max(8, Math.min(y, innerHeight - preview.offsetHeight - 8)) + 'px'
  }

  function highlight(button) {
    if (current === button) return
    current?.removeAttribute('aria-current')
    current = button
    if (!button) return
    button.setAttribute('aria-current', 'location')
    if (!nav.matches(':hover, :focus-within')) {
      const top = button.offsetTop
      if (top < nav.scrollTop || top + button.offsetHeight > nav.scrollTop + nav.clientHeight)
        nav.scrollTop = top - nav.clientHeight / 2
    }
  }

  function syncPosition() {
    // 靠近末尾的几条提问可能共享同一个滚动终点。
    if (target && thread.scrollTop === target.scrollTop) return
    target = null
    const turns = thread.children
    let index = turns.length - 1
    if (thread.scrollTop + thread.clientHeight < thread.scrollHeight - 2) {
      const top = thread.getBoundingClientRect().top + 32
      while (index > 0 && turns[index].getBoundingClientRect().top > top) index--
    }
    highlight(nav.children[index])
  }

  function addMarker(turn) {
    const prompt = turn.firstElementChild
    const button = document.createElement('button')
    button.type = 'button'
    button.ariaLabel = prompt.textContent
    button.onmouseenter = button.onfocus = () => showPreview(button)
    button.onmouseleave = button.onblur = () => { preview.hidden = true }
    button.onclick = () => {
      preview.hidden = true
      prompt.scrollIntoView({block:'start', inline:'nearest'})
      target = {scrollTop:thread.scrollTop}
      highlight(button)
      prompt.getAnimations().forEach(animation => animation.cancel())
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
        const styles = getComputedStyle(document.documentElement)
        const flash = styles.getPropertyValue('--flash').trim() || '#a7ddc6'
        const tint = styles.getPropertyValue('--tint').trim() || '#e1f2ea'
        prompt.animate([{background:flash}, {background:tint}], 850)
      }
    }
    nav.append(button)
  }

  // 只观察轮次增删，流式更新回复正文时保留已有按钮和焦点。
  new MutationObserver(changes => {
    if (changes.some(change => change.removedNodes.length)) {
      nav.replaceChildren()
      preview.hidden = true
    }
    target = null
    for (let i = nav.childElementCount; i < thread.childElementCount; i++)
      addMarker(thread.children[i])
    syncPosition()
  }).observe(thread, {childList:true})
  thread.addEventListener('scroll', syncPosition)
  new ResizeObserver(syncPosition).observe(thread)
  nav.onscroll = () => {
    const button = nav.querySelector('button:hover, button:focus-visible')
    if (button) showPreview(button)
    else preview.hidden = true
  }
  nav.onkeydown = event => {
    if (event.key === 'Escape') preview.hidden = true
  }
})()
