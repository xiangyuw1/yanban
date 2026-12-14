// 文件仅在发送时上传。文档 ID 与当前会话和模型绑定。
function attachmentPicker() {
  const picker = $('picker'), list = $('attachments')
  const items = []
  const images = 'jpg jpeg png webp gif'.split(' ')
  const docs = 'pdf docx txt csv xls xlsx ppt pptx html htm md markdown json log'.split(' ')
  const code = 'py pyw ipynb js jsx mjs ts tsx java c h cpp hpp cs go rs rb php sh bash sql r jl m tex yaml yml xml toml css vue swift kt scala'.split(' ')
  picker.accept = [...images,...docs,...code].map(ext => '.' + ext).join(',')
  $('attach').onclick = () => picker.click()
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
        if (!picker.disabled) remove(i => i === item)
      }
      list.append(button)
    }
  }
  function remove(match) {
    for (const item of items.filter(match)) {
      if (item.preview) URL.revokeObjectURL(item.preview)
      items.splice(items.indexOf(item), 1)
    }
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
      else items.push({file, image, name:file.name + (code.includes(ext) ? '.txt' : ''),
        preview:image ? URL.createObjectURL(file) : null})
    }
    draw()
    say(errors.join('；') || '发送时上传至校方。文档会持续引用，点 × 移除。')
  }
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
  async function upload(token, group, model, signal) {
    const params = new URLSearchParams({chatGroupId:group, aiType:model})
    const fileIds = [], imageUrls = []
    let root, width, height
    for (const item of items) {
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
      if (image) {
        imageUrls.push(item.id)
        width = item.width
        height = item.height
      } else fileIds.push(item.id)
    }
    const fields = {}
    if (fileIds.length) fields.fileIds = fileIds
    if (imageUrls.length) Object.assign(fields,{imageUrls,imageUrl:imageUrls[0],width,height})
    return fields
  }
  return {
    upload, pending:() => items.some(i => !i.sent),
    names:() => items.map(i => i.file.name).join('、'),
    clear:() => remove(() => true),
    commit() {
      for (const item of items) item.sent = true
      remove(i => i.image)
    }
  }
}
