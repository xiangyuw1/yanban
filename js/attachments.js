// 文件仅在发送时上传。文档 ID 与当前会话和模型绑定；已传附件保留在当前会话池中供后续轮次再次引用。
function attachmentPicker() {
  const picker = $('picker'), list = $('attachments'), menu = $('attachMenu')
  const reattach = $('reattach'), input = $('question')
  const items = [], archive = []
  let mention = null, filterText = '', activeIndex = 0, keyboardNav = false
  const images = 'jpg jpeg png webp gif'.split(' ')
  const docs = 'pdf docx txt csv xls xlsx ppt pptx html htm md markdown json log'.split(' ')
  const code = 'py pyw ipynb js jsx mjs ts tsx java c h cpp hpp cs go rs rb php sh bash sql r jl m tex yaml yml xml toml css vue swift kt scala'.split(' ')
  picker.accept = [...images,...docs,...code].map(ext => '.' + ext).join(',')
  $('attach').onclick = () => picker.click()
  reattach.hidden = true
  menu.hidden = true

  const sameFile = (a, b) => a.name === b.name && a.size === b.size &&
    (a.lastModified == null || b.lastModified == null || a.lastModified === b.lastModified)

  function visibleArchive() {
    const q = filterText.trim().toLowerCase()
    return q ? archive.filter(item => item.file.name.toLowerCase().includes(q)) : archive
  }

  function syncTrigger() {
    reattach.hidden = !archive.length
    if (!archive.length) closeMenu()
  }

  function closeMenu() {
    if (menu.hidden) return false
    menu.hidden = true
    mention = null
    filterText = ''
    activeIndex = 0
    keyboardNav = false
    return true
  }

  function stripMention() {
    if (!mention) return
    const {start, end} = mention
    const current = input.value
    if (current.slice(start, end).startsWith('@')) {
      input.value = current.slice(0, start) + current.slice(end)
      input.setSelectionRange?.(start, start)
    }
    mention = null
    filterText = ''
  }

  function toggleItem(item, include) {
    const exists = items.includes(item)
    if (include && !exists) {
      items.push(item)
      draw()
      say('已引用 ' + item.file.name + '。')
    } else if (!include && exists) {
      detach(i => i === item)
      say('已取消引用 ' + item.file.name + '。')
    } else if (include) {
      say('已在引用列表中：' + item.file.name + '。')
    }
  }

  function drawMenu() {
    syncTrigger()
    if (menu.hidden) return
    menu.replaceChildren()
    const rows = visibleArchive()
    if (activeIndex >= rows.length) activeIndex = Math.max(0, rows.length - 1)
    const head = document.createElement('div')
    head.className = 'attach-head'
    head.textContent = rows.length ? '已上传附件（勾选加入本轮引用）' : '没有匹配的已上传附件'
    menu.append(head)
    rows.forEach((item, idx) => {
      const row = document.createElement('label')
      row.className = 'attach-row' + (idx === activeIndex ? ' active' : '')
      const box = document.createElement('input')
      box.type = 'checkbox'
      box.checked = items.includes(item)
      box.onchange = () => {
        if (picker.disabled) return
        const wasMention = !!mention
        keyboardNav = false
        stripMention()
        toggleItem(item, box.checked)
        if (wasMention) drawMenu()
        input.focus()
      }
      row.append(box)
      if (item.preview) {
        const img = document.createElement('img')
        img.src = item.preview
        img.alt = ''
        row.append(img)
      }
      const name = document.createElement('span')
      name.textContent = item.file.name
      const kind = document.createElement('small')
      kind.textContent = item.image ? '图片' : '文档'
      row.append(name, kind)
      menu.append(row)
    })
  }

  function draw() {
    list.replaceChildren()
    for (const item of items) {
      const button = document.createElement('button')
      button.type = 'button'
      button.title = '移除 ' + item.file.name
      if (item.preview) {
        const img = document.createElement('img')
        img.src = item.preview
        img.alt = ''
        button.append(img)
      }
      const label = document.createElement('span')
      label.textContent = (item.sent ? '继续引用 · ' : '') + item.file.name
      button.append(label, '×')
      button.onclick = () => {
        if (!picker.disabled) detach(i => i === item)
      }
      list.append(button)
    }
    drawMenu()
  }

  function detach(match) {
    for (const item of items.filter(match)) {
      if (item.preview && !archive.includes(item)) URL.revokeObjectURL(item.preview)
      items.splice(items.indexOf(item), 1)
    }
    draw()
  }

  function clear() {
    for (const item of new Set([...items, ...archive])) {
      if (item.preview) URL.revokeObjectURL(item.preview)
    }
    items.length = 0
    archive.length = 0
    closeMenu()
    draw()
  }

  function add(files) {
    if (picker.disabled) return
    const errors = []
    for (const file of files) {
      const ext = file.name.split('.').pop().toLowerCase()
      const image = images.includes(ext)
      if (!image && !docs.includes(ext) && !code.includes(ext)) errors.push(file.name + ' 格式不支持')
      else if (!file.size || file.size >= 20*1024*1024) errors.push(file.name + ' 为空或达到 20 MB')
      else if (items.some(i => sameFile(i.file, file))) continue
      else {
        const existing = archive.find(i => sameFile(i.file, file))
        items.push(existing || {file, image, name:file.name + (code.includes(ext) ? '.txt' : ''),
          preview:image ? URL.createObjectURL(file) : null})
      }
    }
    draw()
    say(errors.join('；') || '发送时上传至校方。文档会持续引用，点 × 移除；后续可点「＠ 引用附件」或输入 @ 再次引用。')
  }

  function findMention() {
    if (!archive.length || input.disabled) return null
    const pos = input.selectionStart ?? input.value.length
    const before = input.value.slice(0, pos)
    const matched = before.match(/(?:^|[\s，。！？；：、（(“"‘'\[])@([^\s@]*)$/)
    if (!matched) return null
    const token = '@' + matched[1]
    return {start: pos - token.length, end: pos, query: matched[1]}
  }

  reattach.onclick = () => {
    if (picker.disabled || !archive.length) return
    if (!menu.hidden && !mention) { closeMenu(); return }
    mention = null
    filterText = ''
    activeIndex = 0
    keyboardNav = false
    menu.hidden = false
    drawMenu()
  }

  input.oninput = () => {
    const found = findMention()
    if (found) {
      mention = {start: found.start, end: found.end}
      filterText = found.query
      activeIndex = 0
      keyboardNav = true
      menu.hidden = false
      drawMenu()
    } else {
      closeMenu()
    }
  }

  function handleKey(event) {
    if (menu.hidden || event.isComposing) return false
    if (event.key === 'Escape') {
      event.preventDefault()
      closeMenu()
      return true
    }
    const rows = visibleArchive()
    if (!rows.length) return false
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      keyboardNav = true
      activeIndex = (activeIndex + 1) % rows.length
      drawMenu()
      return true
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      keyboardNav = true
      activeIndex = (activeIndex - 1 + rows.length) % rows.length
      drawMenu()
      return true
    }
    if ((event.key === 'Enter' || event.key === 'Tab') && (mention || keyboardNav)) {
      event.preventDefault()
      const chosen = rows[activeIndex]
      const fromMention = !!mention
      stripMention()
      toggleItem(chosen, fromMention ? true : !items.includes(chosen))
      closeMenu()
      return true
    }
    if (event.key === 'Enter' && !event.shiftKey) closeMenu()
    return false
  }

  document.addEventListener?.('click', event => {
    if (menu.hidden) return
    const target = event.target
    if (menu.contains?.(target) || reattach.contains?.(target) || target === input) return
    closeMenu()
  })

  picker.onchange = () => { add(picker.files); picker.value = '' }
  $('compose').onpaste = event => {
    if (!event.clipboardData?.files.length) return
    event.preventDefault()
    add(event.clipboardData.files)
  }
  $('compose').ondragover = event => event.preventDefault()
  $('compose').ondrop = event => {
    event.preventDefault()
    add(event.dataTransfer.files)
  }

  async function upload(token, group, model, signal, source = items) {
    const params = new URLSearchParams({chatGroupId:group, aiType:model})
    const fileIds = [], imageUrls = []
    let root, width, height
    for (const item of source) {
      const {file, image, name} = item
      if (item.group !== group || item.model !== model || !item.id) {
        say('正在上传 ' + file.name + '…')
        const body = new FormData()
        body.append('file', name === file.name ? file : file.slice(0,file.size,'text/plain'), name)
        body.append('biz', image ? 'chat/image' : 'temp')
        if (image) {
          body.append('uploadType','local')
          if (!root) {
            const dict = await (await request('sys/dict/getDictItems/file_url',token,{signal})).json()
            root = dict.result?.[0]?.value?.replace(/\/+$/, '')
            if (!root) throw Error(dict.message || '无法获取校方图片地址。')
          }
          const bitmap = await createImageBitmap(file)
          item.width = bitmap.width
          item.height = bitmap.height
          bitmap.close()
        }
        const path = image ? 'sys/common/upload' : 'chat/upload/chat/file?' + params
        const data = await (await request(path, token, {method:'POST', body, signal})).json()
        const id = image ? data.result?.url : data.result?.fileId
        if (!id || data.success === false) throw Error(file.name + ' 上传失败。' + (data.message || ''))
        Object.assign(item,{group,model,id:image ? root + '/sys/common/static/' + id : id})
      }
      if (!archive.includes(item)) archive.push(item)
      if (image) {
        imageUrls.push(item.id)
        width = item.width
        height = item.height
      } else fileIds.push(item.id)
    }
    syncTrigger()
    const fields = {}
    if (fileIds.length) fields.fileIds = fileIds
    if (imageUrls.length) Object.assign(fields,{imageUrls,imageUrl:imageUrls[0],width,height})
    return fields
  }

  return {
    upload, pending:() => items.some(i => !i.sent),
    snapshot:() => [...items],
    names:() => items.map(i => i.file.name).join('、'),
    clear, closeMenu, handleKey,
    commit() {
      for (const item of items) {
        item.sent = true
        if (!archive.includes(item)) archive.push(item)
      }
      detach(i => i.image)
      syncTrigger()
    }
  }
}
