// oxlint-disable-next-line no-unused-vars -- invoked by the native Flow worker
function flowStep(job, action, arg) {
  if (location.origin !== 'https://flow.google.com' || !document.body || document.readyState === 'loading') return 'wait'
  const visible = e => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden'
  const all = (sel, root = document) => [...root.querySelectorAll(sel)].filter(visible)
  const text = e => [...new Set([e.innerText,e.getAttribute('aria-label'),e.title].filter(Boolean))].join(' ').replace(/\s+/g,' ').trim()
  const buttons = (root = document) => all('button,[role=button],[role=tab],[role=option],[role=radio],[role=menuitem],[role=menuitemradio]',root)
  const find = (re,root) => buttons(root).find(e => re.test(text(e)))
  const enabled = e => e && !e.closest('[disabled],[aria-disabled=true],[inert]')
  const selected = e => e.matches('[aria-pressed=true],[aria-checked=true],[aria-selected=true],[data-state=active],[data-state=checked],[data-selected=true]') || /(?:^|\s)(?:check|✓)(?:\s|$)/.test(text(e))
  const click = e => {
    if (!enabled(e)) return false
    if (e.hasAttribute('aria-haspopup') || e.hasAttribute('data-radix-collection-item')) {
      e.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,pointerType:'mouse'}))
      e.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,button:0,pointerType:'mouse'}))
      if (!e.isConnected || e.getAttribute('aria-expanded') === 'true') return true
    }
    e.click()
    return true
  }
  const editor = all('[contenteditable=true],textarea').filter(e=>!e.closest('[role=dialog],aside,nav') && !e.disabled).at(-1)
  const draft = () => (editor?.value ?? editor?.innerText ?? '').replace(/[\u200b\ufeff]/g,'').trim()
  const path = location.pathname
  const project = /^\/(?:[^/]+\/)?project\/[^/]+\/?$/.test(path)
  if (action === 'home') {
    if (draft()) return 'draft'
    return path === '/' ? 'ok' : 'navigate'
  }
  if (action === 'create') {
    if (path !== '/' || draft()) return 'draft'
    const tour = all('[role=dialog],[role=tooltip]').find(e=>/Welcome to the new Flow|欢迎使用新版 Flow/i.test(text(e)))
    if (tour && click(find(/^(Skip|跳过)$/i,tour))) return 'wait'
    const create = find(/新建项目|创建项目|新项目|new project/i) || all('div,span').find(e=>/^(新建项目|New project)$/i.test(e.innerText.trim()))
    if (create && click(create)) return 'created'
    const projects = find(/(?:^|\s)(?:项目|Projects)(?:\s|$)/i)
    if (projects && !selected(projects) && !document.getElementById(job.id)) {
      const marker = document.createElement('span')
      marker.id = job.id
      document.body.append(marker)
      click(projects)
    }
    return 'wait'
  }
  if (action === 'project') return project && editor ? path : 'wait'
  if (action!=='clean' && (!project || path !== job.path)) return 'changed'
  const key = job.id
  if (action === 'init') {
    if (!editor) return 'wait'
    if (draft() || window[key]) return 'draft'
    window[key] = { step:0, files:[], seen:new Set(), uploaded:0, links:[], sent:false }
    return 'ok'
  }
  const s = window[key]
  if (!s) return 'changed'
  if (action === 'clean') {
    s.restoreDownload?.()
    for (const link of s.links) URL.revokeObjectURL(link)
    delete window[key]
    return 'ok'
  }
  if (action === 'chunk') {
    if (s.sent || arg.index !== s.files.length) return 'changed'
    const bytes = Uint8Array.from(atob(arg.data),c=>c.charCodeAt(0))
    ;(s.parts ??= []).push(bytes)
    if (arg.last) {
      s.files.push(new File(s.parts,'reference-'+(arg.index+1)+'.'+arg.ext,{type:arg.mime}))
      s.parts=[]
    }
    return 'ok'
  }
  const media = () => all(job.video ? 'video' : 'img').filter(e=>!e.closest('aside,nav,header,[role=dialog]'))
  const src = e => e.currentSrc || e.src || e.querySelector('source')?.src
  const statuses = all('[role=alert],[role=status],[data-sonner-toast]').map(text).join(' ')
  if (/生成失败|已达每日上限|额度不足|点数不足|generation failed|daily limit reached|not enough credits/i.test(statuses)) return 'failed'
  if (action === 'result') {
    if (!s.sent) return 'changed'
    if (s.error) return s.error
    if (s.blob) return s.blob
    if (s.deadline && Date.now()>s.deadline) {
      s.restoreDownload?.()
      return 'original-timeout'
    }
    if (s.fetching) return 'downloading'
    // Keep the bytes supplied by Flow. Decoding here checks dimensions only.
    const receive = async (source, preview) => {
      s.fetching=true
      s.deadline=Date.now()+90000
      try {
        const response=await fetch(source)
        if (!response.ok) throw Error()
        const blob=await response.blob()
        if (!blob.size || blob.size > (job.video?1024:128)*1024*1024 || !blob.type.startsWith(job.video?'video/':'image/')) throw Error()
        if (!job.video) {
          const bitmap=await createImageBitmap(blob)
          const {width,height}=bitmap
          bitmap.close()
          const minEdge=job.resolution==='2K'?1800:768
          if (Math.max(width,height)<minEdge || Math.abs(width*preview.height/(height*preview.width)-1)>.04) {
            s.error='small-original'
            return
          }
        }
        if (window[key]!==s) return
        s.blob=URL.createObjectURL(blob)
        s.links.push(s.blob)
      } catch { s.error='media-error' }
      finally { s.fetching=false }
    }
    const moreRe=/more_vert|更多操作|more options|^(更多|more)$/i
    const downloadRe=/^(?:download\s*)?(?:下载|download)(?:\s*(?:chevron_right|arrow_right))?$/i
    if (s.menu) {
      const {preview,previous}=s.menu
      const options=buttons().filter(b=>!previous.has(b) && enabled(b))
      const originals=options.filter(b=>/原始大小|原始尺寸|原图|original (?:size|resolution)/i.test(text(b)) &&
        !/升级|放大|upscale|upgrade|积分|点数|credits/i.test(text(b)))
      if (originals.length===1) {
        const item=originals[0]
        const tier=text(item).match(/\b([12]K)\b/i)?.[1]
        if (tier && job.resolution && tier.toUpperCase()!==job.resolution) return 'small-original'
        s.menu=null
        const link=item.closest('a[href]') || item.querySelector('a[href]')
        if (link && /^(https:|blob:)/.test(link.href)) {
          void receive(link.href,preview)
          return 'downloading'
        }
        // Flow can click a detached download anchor and immediately revoke its blob.
        // Capture only the programmatic image download during this menu action.
        const proto=HTMLAnchorElement.prototype
        const old=Object.getOwnPropertyDescriptor(proto,'click')
        const originalClick=proto.click
        function capture(...args) {
          if (window[key]!==s || location.pathname!==job.path || !this.href.startsWith('blob:https://flow.google.com/') ||
              !this.hasAttribute('download') || !/\.(png|jpe?g|webp)$/i.test(this.download)) return originalClick.apply(this,args)
          s.restoreDownload()
          void receive(this.href,preview)
        }
        const interrupt=e=>{
          if (!e.isTrusted) return
          s.restoreDownload?.()
          s.error='media-error'
        }
        const timer=setTimeout(()=>s.restoreDownload?.(),60000)
        document.addEventListener('pointerdown',interrupt,true)
        document.addEventListener('keydown',interrupt,true)
        s.restoreDownload=()=>{
          clearTimeout(timer)
          document.removeEventListener('pointerdown',interrupt,true)
          document.removeEventListener('keydown',interrupt,true)
          if (proto.click===capture) {
            if (old) Object.defineProperty(proto,'click',old)
            else delete proto.click
          }
          s.restoreDownload=null
        }
        proto.click=capture
        s.deadline=Date.now()+60000
        s.fetching=true
        try { item.click() } catch { s.restoreDownload?.();return 'media-error' }
        return 'downloading'
      }
      const downloads=options.filter(b=>downloadRe.test(text(b)))
      if (!s.menu.opened && downloads.length===1) {
        s.menu.opened=true
        const target=downloads[0]
        target.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,pointerType:'mouse'}))
        click(target)
      }
      return 'downloading'
    }
    if (s.sentAt && !s.acknowledged) {
      if ((editor && !draft()) || all('[role=progressbar]').some(el=>!s.oldProgress.has(el) && !el.closest('aside,nav,header')) ||
        (statuses!==s.oldStatus && /已加入队列|queued/i.test(statuses))) s.acknowledged=true
      else if (Date.now()-s.sentAt>30000 && draft()===s.prompt && !media().some(el=>src(el) && !s.seen.has(src(el)))) return 'unconfirmed'
    }
    for (const el of media()) {
      const url = src(el)
      if (!url || s.seen.has(url) || !/^(https:|blob:)/.test(url)) continue
      if (!job.video && (!el.complete || Math.max(el.naturalWidth,el.naturalHeight)<256)) continue
      if (el.closest('form,[contenteditable=true]') || /参考图|reference|avatar/i.test(el.alt || '')) continue
      if (s.hovered!==url || Date.now()-s.hoverAt>3000) {
        s.hovered=url
        s.hoverAt=Date.now()
        const box=el.getBoundingClientRect()
        const pos={bubbles:true,clientX:box.left+box.width/2,clientY:box.top+box.height/2,pointerType:'mouse'}
        for (const type of ['pointerover','pointermove']) el.dispatchEvent(new PointerEvent(type,pos))
        for (const type of ['mouseover','mousemove']) el.dispatchEvent(new MouseEvent(type,pos))
      }
      let card = el.parentElement
      while (card && card !== document.body && !find(moreRe,card) && !find(downloadRe,card) && !card.querySelector('a[download][href]')) card=card.parentElement
      if (!card || card===document.body || all(job.video?'video':'img',card).filter(i=>job.video || Math.max(i.naturalWidth,i.naturalHeight)>=256).length!==1) {
        if (!job.video && s.nativeHover!==url) {
          s.nativeHover=url
          s.deadline=Date.now()+15000
          el.scrollIntoView({block:'nearest'})
          const box=el.getBoundingClientRect()
          return 'hover:'+JSON.stringify([box.left+box.width/2,box.top+box.height/2])
        }
        continue
      }
      const link = card.querySelector('a[download][href]')
      const original = link?.href || (job.video ? url : '')
      const preview={width:el.naturalWidth,height:el.naturalHeight}
      s.seen.add(url)
      if (/^(https:|blob:)/.test(original)) void receive(original,preview)
      else {
        const direct=find(downloadRe,card)
        s.menu={preview,previous:new Set(buttons()),opened:!!direct}
        s.deadline=Date.now()+12000
        click(direct || find(moreRe,card))
      }
      return 'downloading'
    }
    return 'wait'
  }
  if (action === 'save') {
    if (!s.sent || !s.blob || s.blob !== arg) return 'changed'
    const a = document.createElement('a')
    a.href=s.blob
    a.download=job.video?'flow.mp4':'flow.png'
    s.blob=null
    s.deadline=0
    document.body.append(a)
    a.click()
    a.remove()
    return 'ok'
  }
  if (!editor || s.sent) return 'changed'
  if (s.verify) {
    const {button, value, pattern} = s.verify
    if (button.isConnected && visible(button) && ['aria-pressed','aria-checked','aria-selected','data-state','data-selected'].some(key=>button.hasAttribute(key)) && !selected(button)) return 'mismatch'
    if (value) {
      const options = buttons().filter(b=>pattern.test(text(b)) && !/[×x]\s*[1-4]/i.test(text(b)))
      if (options.length === 1 && !options[0].innerText.includes(value)) return 'mismatch'
    }
    s.verify=null
  }
  const exact = value => new RegExp('(?:^|\\s)'+value.replace(/[.*+?^$()|[\]\\]/g,'\\$&')+'(?=\\s|$)','i')
  const near = re => buttons().filter(b=>re.test(text(b))).at(-1)
  const settings = () => near(/(?:Nano Banana|Omni 1\.2|视频|Video).*(?:[×x]\s*[1-4]|[1-4]\s*[×x])|生成设置|generation settings/i)
  const panelOpen = () => settings()?.getAttribute('aria-expanded')==='true' ||
    (find(/^[x×]\s*1$/i) && find(/^[x×]\s*2$/i))
  const dismissPanel = () => {
    if (s.dismissed) return 'panel-open'
    s.dismissed=true
    return 'escape-panel'
  }
  if (action === 'configure') {
    const mode = job.video ? /(?:^|\s)(视频|Video)(?:\s|$)/i : /(?:^|\s)(图片|Image)(?:\s|$)/i
    const items = [mode]
    if (job.video) items.push(job.mode==='frames'?/(^|\s)(帧|Frames)($|\s)/i:/(^|\s)(素材|Ingredients)($|\s)/i)
    items.push('model','ratio')
    if (!job.video && job.model==='Nano Banana 3') {
      const level={low:/^(低|Low)$/i,medium:/^(中|Medium)$/i,high:/^(高|High)$/i}[job.thinking]
      if (!level || !/^[12]K$/.test(job.resolution)) return 'mismatch'
      items.push(exact(job.resolution), level)
    }
    if (job.video) items.push(exact(job.resolution),'duration')
    items.push(new RegExp('^[×x]\\s*'+job.count+'$','i'))
    const part = items[s.step]
    if (!part) {
      if (panelOpen()) return dismissPanel()
      s.dismissed=false
      return 'ok'
    }
    if (!s.step && !s.opened) {
      const button=settings()
      if (button && click(button)) { s.opened=true; return 'wait' }
      if (!find(/^[x×]\s*1$/i)) return 'wait'
    }
    if (part==='duration') {
      const slider = all('input[type=range],[role=slider]').at(-1)
      if (!slider) return 'wait'
      const native=slider instanceof HTMLInputElement
      const n=Number(native?slider.value:slider.getAttribute('aria-valuenow'))
      if (n !== job.duration) {
        if (native) {
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(slider,String(job.duration))
          for (const type of ['input','change']) slider.dispatchEvent(new Event(type,{bubbles:true}))
        } else slider.dispatchEvent(new KeyboardEvent('keydown',{key:n<job.duration?'ArrowRight':'ArrowLeft',bubbles:true}))
        return 'wait'
      }
    } else if (part==='model' || part==='ratio') {
      const re=part==='model'? /Nano Banana|Omni |Veo |Imagen /i : /\b\d{1,2}:\d{1,2}\b/
      const value=part==='model'?job.model:job.ratio
      const matches=buttons().filter(b=>re.test(text(b)) && b!==settings())
      const target=matches.find(b=>exact(value).test(text(b)) && !(value==='Nano Banana 2' && /Lite/.test(text(b))))
      if (target && (selected(target) || (matches.length===1 && !s.dropdown))) {
        s.dropdown=false
      } else if (target && (s.dropdown || matches.length>1)) {
        if (!click(target)) return 'wait'
        s.verify={button:target,value,pattern:re}
        s.dropdown=false
      } else {
        if (!s.dropdown && matches.length===1 && click(matches[0])) s.dropdown=true
        return 'wait'
      }
    } else {
      const button=buttons().filter(b=>part.test(text(b)) && b!==settings()).at(-1)
      if (!button || (!selected(button) && !click(button))) return 'wait'
      s.verify={button}
    }
    s.step++
    return 'wait'
  }
  if (action === 'upload') {
    const file=s.files[s.uploaded]
    if (!file) return s.uploaded===job.refs?'ok':'changed'
    const thumbnails=()=>all('img').filter(el=>!el.closest('header,aside,nav,[role=dialog]') && el.getBoundingClientRect().top>innerHeight*.48).map(src).filter(Boolean)
    if (s.uploading) {
      if (all('[role=progressbar],[aria-busy=true]').length) return 'wait'
      const modal=all('[role=dialog],[role=listbox]').at(-1)
      if (modal) {
        const apply=find(/^(裁剪并保存|保存裁剪|Crop and save|添加到提示词|Add to prompt)$/i,modal)
        if (apply && !s.applied && click(apply)) s.applied=true
        return 'wait'
      }
      if (!thumbnails().some(url=>!s.before.includes(url))) return 'wait'
      s.applied=false
      s.pasted=false
      s.uploaded++
      s.uploading=false
      s.added=false
      return 'wait'
    }
    const input=[...document.querySelectorAll('input[type=file]')].filter(e=>!e.disabled && !e.closest('aside,nav,header') && (!e.accept || /image|\*|\.png|\.jpg/.test(e.accept))).at(-1)
    if (job.mode!=='frames' && !s.pasted && !s.added && !input) {
      const data=new DataTransfer()
      data.items.add(file)
      s.before=thumbnails()
      s.pasted=true
      editor.focus()
      const paste=new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true})
      if (!editor.dispatchEvent(paste)) s.uploading=true
      return 'wait'
    }
    if (!input || (job.mode==='frames' && !s.added)) {
      if (!s.added) {
        const add=near(job.mode==='frames' ? (s.uploaded?/尾帧|end frame/i:/首帧|start frame/i) : /^(add|添加|添加素材|\+|add_circle|add ingredients)$/i)
        if (add && click(add)) s.added=true
      }
      return 'wait'
    }
    const transfer=new DataTransfer()
    transfer.items.add(file)
    s.before=thumbnails()
    s.uploading=true
    input.files=transfer.files
    for (const type of ['input','change']) input.dispatchEvent(new Event(type,{bubbles:true}))
    return 'wait'
  }
  if (action === 'fill') {
    if (draft()) return 'draft'
    editor.focus()
    if (!document.execCommand('insertText',false,arg)) return 'editor'
    s.prompt=arg.trim()
    return 'ok'
  }
  if (action === 'submit') {
    if (!s.prompt || draft() !== s.prompt || s.uploaded!==job.refs) return 'editor'
    if (panelOpen()) return dismissPanel()
    const summary=settings()
    if (summary) {
      const label=text(summary)
      const count=label.match(/[×x]\s*([1-4])\b/i)
      const ratio=label.match(/\b\d{1,2}:\d{1,2}\b/)
      if ((count && Number(count[1])!==job.count) || (ratio && ratio[0]!==job.ratio) ||
        (!job.video && /Nano Banana/i.test(label) && !label.includes(job.model))) return 'mismatch'
    }
    // Bind the action to the composer, never to a gallery card or global navigation.
    let root=editor.parentElement
    while (root && summary && !root.contains(summary)) root=root.parentElement
    if (!root) return 'no-toolbar'
    const isSend=b=>[b.innerText,b.getAttribute('aria-label'),b.title,b.getAttribute('data-testid'),
      ...[...b.querySelectorAll('i,span,[aria-hidden=true],svg title')].map(i=>i.textContent)]
      .some(v=>/^(?:(?:arrow_forward|arrow_right_alt|send)\s*)?(?:开始生成|生成(?:图片|视频)?|发送|创建|Start generation|Generate(?: image| video)?|Create|Send|arrow_forward|arrow_right_alt|(?:submit|send|generate)-button)(?:\s*[(（][^()（）]{1,24}[)）])?$/i.test(v?.trim())) ||
      (b.matches('button[type=submit]') && b.form?.contains(editor))
    const allowed=b=>b!==summary && !b.closest('header,aside,nav,[role=dialog],[role=menu],[role=listbox]') && !b.hasAttribute('aria-haspopup')
    // The action group can be a sibling of the editor/settings wrapper.
    while (root.parentElement && root!==document.body && !buttons(root).some(b=>allowed(b) && isSend(b))) {
      const parent=root.parentElement
      if (parent===document.body || parent.getBoundingClientRect().height>Math.max(360,innerHeight*.65)) break
      root=parent
    }
    if (root!==document.body && all('[role=progressbar],[aria-busy=true]',root).length) return 'composer-busy'
    const candidates=buttons(root).filter(b=>allowed(b) && isSend(b))
    const row=summary?.getBoundingClientRect()
    const local=row && candidates.filter(b=>{
      const r=b.getBoundingClientRect()
      return r.left>=row.right-2 && r.top<row.bottom && r.bottom>row.top
    })
    const targets=row ? local : candidates
    if (!targets.length) return 'no-send'
    if (targets.length!==1) return 'multiple-send'
    const start=targets[0]
    if (!enabled(start)) return 'disabled-send'
    if (job.refs && all('img').filter(el=>!el.closest('header,aside,nav,[role=dialog]') && el.getBoundingClientRect().top>innerHeight*.48).length<job.refs) return 'mismatch'
    const rect=start.getBoundingClientRect()
    const x=rect.left+rect.width/2, y=rect.top+rect.height/2
    if (x<0 || y<0 || x>=innerWidth || y>=innerHeight) {
      start.scrollIntoView({block:'nearest',inline:'nearest'})
      return 'outside-send'
    }
    const point=[[0,0],[-.28,0],[.28,0],[0,-.28],[0,.28],[-.24,-.24],[.24,.24]]
      .map(([dx,dy])=>[x+dx*rect.width,y+dy*rect.height])
      .find(([px,py])=>start.contains(document.elementFromPoint(px,py)))
    if (!point) {
      const hit=document.elementFromPoint(x,y)
      if (!hit || root===document.body || !root.contains(hit) ||
          hit.closest('button,[role=button],a,input,[role=dialog],[role=menu]') ||
          all('dialog[open],[aria-modal=true],[role=alertdialog]').length) return 'covered-send'
      // Keyboard activation only when the composer itself owns the hit area.
      start.focus({preventScroll:true})
      if (document.activeElement!==start || !enabled(start) || draft()!==s.prompt) return 'covered-send'
    }
    s.seen=new Set(media().map(src))
    s.oldProgress=new Set(all('[role=progressbar]'))
    s.oldStatus=statuses
    s.sent=true
    s.sentAt=Date.now()
    s.files=[]
    return point ? JSON.stringify(point) : 'keyboard-send'
  }
  return 'changed'
}
