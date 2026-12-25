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
  const editor = all('[contenteditable=true],textarea').filter(e=>!e.closest('[role=dialog],aside,nav') && !e.disabled &&
    e.getAttribute('aria-hidden') !== 'true' && !e.matches('.g-recaptcha-response,textarea[name="g-recaptcha-response"]')).at(-1)
  const draft = () => (editor?.value ?? editor?.innerText ?? '').replace(/[\u200b\ufeff]/g,'').trim()
  const samePrompt = (actual, expected) =>
    actual.replace(/[\s\u200b\ufeff]+/g,'').trim() === expected.replace(/[\s\u200b\ufeff]+/g,'').trim()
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
    // Never leave a draft that this task inserted into an otherwise empty editor.
    if (!s.sent && s.prompt && editor && samePrompt(draft(), s.prompt)) {
      editor.focus()
      document.execCommand('selectAll', false)
      document.execCommand('delete', false)
    }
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
    const receive = async (source, preview, fallback) => {
      s.fetching=true
      s.deadline=Date.now()+90000
      try {
        const response=await fetch(source, fallback ? {signal:AbortSignal.timeout(15000)} : undefined)
        if (!response.ok) throw Error()
        const blob=await response.blob()
        if (!blob.size || blob.size > (job.video?1024:128)*1024*1024) throw Error()
        if (job.video) {
          // A player can expose a streaming manifest or an octet-stream MP4.
          // Rust validates the complete container before importing the asset.
          if (await blob.slice(4,8).text()!=='ftyp') throw Error()
        } else if (!blob.type.startsWith('image/')) throw Error()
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
        if (fallback) s.seen.add(s.videoURL)
        s.blob=URL.createObjectURL(blob)
        s.links.push(s.blob)
      } catch {
        if (window[key]!==s || location.pathname!==job.path) return
        if (fallback) {
          s.retryVideo={el:fallback,url:s.videoURL}
          s.deadline=Date.now()+30000
          s.nativeHover=null
        } else s.error='media-error'
      }
      finally { s.fetching=false }
    }
    const armDownload=(preview,trigger,waitForFetch)=>{
      s.restoreDownload?.()
      const proto=HTMLAnchorElement.prototype
      const old=Object.getOwnPropertyDescriptor(proto,'click')
      const originalClick=proto.click
      function capture(...args) {
        if (window[key]!==s || location.pathname!==job.path || !this.href.startsWith('blob:https://flow.google.com/') ||
            !this.hasAttribute('download') || !(job.video ? /\.mp4$/i : /\.(png|jpe?g|webp)$/i).test(this.download)) return originalClick.apply(this,args)
        s.menu=null
        s.retryVideo=null
        s.restoreDownload()
        void receive(this.href,preview)
      }
      const interrupt=e=>{
        if (!e.isTrusted) return
        s.restoreDownload?.()
        s.error='media-error'
      }
      // Preparing a 2K original can take over a minute. Abort on user input
      // so an unrelated manual download cannot be claimed by this task.
      const timeout=job.video?90000:150000
      const timer=setTimeout(()=>s.restoreDownload?.(),timeout+5000)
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
      s.deadline=Date.now()+timeout
      if (waitForFetch) s.fetching=true
      let ok
      try { ok=trigger() } catch { s.restoreDownload();return false }
      if (ok===false) { s.restoreDownload();return false }
      return true
    }
    // A single-result project also has a more_vert button in its header.
    const moreRe=/^(?:more_vert\s*)?(?:更多操作|更多选项|more options|更多|more)?$/i
    const tileMore=root=>buttons(root).find(b=>text(b) && moreRe.test(text(b)) &&
      !b.closest('header,nav,aside,[role=banner]') && !/项目|project/i.test(b.getAttribute('aria-label')||''))
    const downloadRe=/^(?:download\s*)?(?:下载|download)(?:\s*(?:chevron_right|arrow_right))?$/i
    if (s.menu) {
      const {preview,previous}=s.menu
      const options=buttons().filter(b=>!previous.has(b) && enabled(b))
      const originals=options.filter(b=>{
        const label=text(b)
        if (/升级|放大|重塑|upscale|upgrade|积分|点数|credits|GIF/i.test(label)) return false
        if (!job.video) return /原始大小|原始尺寸|原图|original (?:size|resolution)/i.test(label)
        const tier=label.match(/(?:^|\D)(\d{3,4}p)/i)?.[1]
        return /原始大小|原始尺寸|原始分辨率|original/i.test(label) &&
          (!tier || tier.toUpperCase()===job.resolution.toUpperCase())
      })
      if (originals.length===1) {
        const item=originals[0]
        const tier=text(item).match(/\b([12]K)\b/i)?.[1]
        if (!job.video && tier && job.resolution && tier.toUpperCase()!==job.resolution) return 'small-original'
        s.menu=null
        const link=item.closest('a[href]') || item.querySelector('a[href]')
        if (link && /^(https:|blob:)/.test(link.href)) {
          void receive(link.href,preview)
          return 'downloading'
        }
        // Flow can click a detached download anchor and immediately revoke its blob.
        // Capture only the programmatic media download during this menu action.
        if (!armDownload(preview,()=>item.click(),true)) return 'media-error'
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
      else if (Date.now()-s.sentAt>30000 && samePrompt(draft(),s.prompt) && !media().some(el=>src(el) && !s.seen.has(src(el)))) return 'unconfirmed'
    }
    const hover = (el,url) => {
      if (s.nativeHover!==url) {
        s.nativeHover=url
        s.nativeAt=0
        s.nativeTries=0
        if (!job.video) s.deadline=Date.now()+30000
      }
      if (s.nativeTries<8 && (!s.nativeAt || Date.now()-s.nativeAt>1200)) {
        s.nativeAt=Date.now()
        s.nativeTries++
        el.scrollIntoView({block:'nearest'})
        const box=el.getBoundingClientRect()
        const left=Math.max(0,box.left), right=Math.min(innerWidth,box.right)
        const top=Math.max(0,box.top), bottom=Math.min(innerHeight,box.bottom)
        if (right>left && bottom>top) return 'hover:'+JSON.stringify([(left+right)/2,(top+bottom)/2])
      }
    }
    // Flow may only mount a video player after hovering the new poster.
    if (job.video && !s.retryVideo && !media().some(el=>src(el) && !s.seen.has(src(el)))) {
      for (const el of all('video,img')) {
        if (el.closest('aside,nav,header,form,[role=dialog],[contenteditable=true]')) continue
        const key=el.poster || src(el) || el
        if (s.posters?.has(key) || s.seen.has(key)) continue
        const rect=el.getBoundingClientRect()
        if (Math.max(rect.width,rect.height)<140) continue
        const point=hover(el,key)
        if (point) return point
        break
      }
    }
    for (const el of media()) {
      const url = src(el)
      if (s.retryVideo && s.retryVideo.el!==el && s.retryVideo.url!==url) continue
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
      const tile=el.closest('flow-image-tile,flow-video-tile,[role=listitem],article')
      while (card && card !== document.body && !tileMore(card) && !find(downloadRe,card) && !card.querySelector('a[download][href]')) {
        card=card===tile ? null : card.parentElement
      }
      if (!card || card===document.body || all(job.video?'video':'img',card).filter(i=>job.video || Math.max(i.naturalWidth,i.naturalHeight)>=256).length!==1) {
        const point=hover(el,url)
        if (point) return point
        continue
      }
      const link = card.querySelector('a[download][href]')
      const original = s.retryVideo ? '' : link?.href || (job.video ? url : '')
      const preview={width:el.naturalWidth,height:el.naturalHeight}
      const direct=find(downloadRe,card)
      if (job.video && !s.retryVideo && !direct) {
        s.videoURL=url
        void receive(original,preview,el)
        return 'downloading'
      }
      s.seen.add(url)
      s.retryVideo=null
      if (!job.video && /^(https:|blob:)/.test(original)) void receive(original,preview)
      else if (direct) {
        // Both image and video hotbars can download directly. Keep the menu
        // watcher for legacy cards whose download button opens resolution options.
        s.menu={preview,previous:new Set(buttons()),opened:true}
        if (!armDownload(preview,()=>click(direct),false)) return 'media-error'
      } else {
        s.menu={preview,previous:new Set(buttons()),opened:!!direct}
        s.deadline=Date.now()+12000
        if (!click(direct || tileMore(card))) return 'media-error'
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
  const composer = () => {
    const summary = settings()
    let el = editor
    while (el && el !== document.body) {
      if (el.matches('flow-prompt-box,.base-prompt-box,.prompt-box-body') || (summary && el.contains(summary))) return el
      el = el.parentElement
    }
    return null
  }
  const referenceImages = () => {
    const usable = el => !el.closest('header,aside,nav,[role=dialog],[contenteditable=true]')
    const chips = all('img').filter(el => usable(el) && (el.matches('.chip-image') ||
      !!el.closest('flow-ingredient-bar,flow-ingredient-chip,.ingredient-bar-container,.chip-image-wrapper')))
    if (chips.length) return chips
    const box = composer()
    return all('img').filter(el => usable(el) &&
      ((box && box.contains(el)) || el.getBoundingClientRect().top > innerHeight * .48))
  }
  // Material icon ligatures are text nodes in innerText but not visible labels.
  const plainText = e => {
    const copy = e.cloneNode(true)
    for (const icon of copy.querySelectorAll('mat-icon,.material-icons,.material-symbols-outlined,.material-symbols-rounded,.google-symbols,[aria-hidden=true]')) icon.remove()
    return [...new Set([copy.textContent,e.getAttribute('aria-label'),e.title].filter(Boolean))].join(' ').replace(/\s+/g,' ').trim()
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
      const current=Number(native?slider.value:slider.getAttribute('aria-valuenow'))
      const min=Number(native?slider.min:slider.getAttribute('aria-valuemin'))
      const max=Number(native?slider.max:slider.getAttribute('aria-valuemax'))
      const label=slider.closest('flow-duration-slider,.duration-slider-section')?.querySelector('.duration-slider-value')?.textContent || ''
      const shown=Number(label.match(/\d+/)?.[0])
      // Flow's native range is 0-based (0 = 3 s); the backend job carries seconds.
      const offset=Number.isFinite(shown) && shown>0 ? shown-current : (min===0 && max===12 ? 3 : 0)
      const target=job.duration-offset
      if (!Number.isFinite(target) || target<min || target>max) return 'mismatch'
      if (current !== target) {
        if (native) {
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(slider,String(target))
          for (const type of ['input','change']) slider.dispatchEvent(new Event(type,{bubbles:true}))
        } else slider.dispatchEvent(new KeyboardEvent('keydown',{key:current<target?'ArrowRight':'ArrowLeft',bubbles:true}))
        return 'wait'
      }
      if (Number.isFinite(shown) && shown>0 && shown!==job.duration) return 'mismatch'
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
    const thumbnails=()=>referenceImages().map(src).filter(Boolean)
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
    // Contenteditable editors normalize blank lines and whitespace when the
    // prompt is inserted. Compare and send the text that actually landed.
    const inserted=draft()
    if (!inserted) return 'editor'
    s.prompt=inserted
    return 'ok'
  }
  if (action === 'submit') {
    if (!s.prompt || !samePrompt(draft(), s.prompt) || s.uploaded!==job.refs) return 'editor'
    if (panelOpen()) return dismissPanel()
    const modalOpen=()=>all('dialog[open],[aria-modal=true],[role=alertdialog],dialog:modal').some(el=>!el.contains(editor))
    if (modalOpen()) return 'modal-send'
    const summary=settings()
    if (summary) {
      const label=plainText(summary)
      const count=label.match(/[×x]\s*([1-4])\b/i)
      const ratio=label.match(/\b\d{1,2}:\d{1,2}\b/)
      const seconds=job.video && label.match(/(\d+)\s*(?:秒|s\b)/i)
      if ((count && Number(count[1])!==job.count) || (ratio && ratio[0]!==job.ratio) ||
        (seconds && Number(seconds[1])!==job.duration) ||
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
    if (job.refs && referenceImages().length<job.refs) return 'mismatch'
    const rect=start.getBoundingClientRect()
    const x=rect.left+rect.width/2, y=rect.top+rect.height/2
    if (x<0 || y<0 || x>=innerWidth || y>=innerHeight) {
      start.scrollIntoView({block:'nearest',inline:'nearest'})
      return 'outside-send'
    }
    const point=[[0,0],[-.28,0],[.28,0],[0,-.28],[0,.28],[-.24,-.24],[.24,.24],[-.24,.24],[.24,-.24],
      [-.41,0],[.41,0],[0,-.41],[0,.41]]
      .map(([dx,dy])=>[x+dx*rect.width,y+dy*rect.height])
      .find(([px,py])=>start.contains(document.elementFromPoint(px,py)))
    if (!point) {
      const hit=document.elementFromPoint(x,y)
      if (!hit) return 'outside-send'
      // Suggestions and tooltips can be rendered in a portal after filling the prompt.
      // Dismiss once, then let the next poll revalidate the entire composer.
      if (hit.closest('[role=menu],[role=listbox],[role=tooltip]')) {
        if (s.dismissedOverlay) return 'covered-send'
        s.dismissedOverlay=true
        return 'escape-panel'
      }
      if (hit.closest('button,[role=button],a,input,textarea,[contenteditable=true],[role=dialog],[tabindex],[onclick]')) return 'covered-send'
      if (root===document.body || !root.contains(hit)) {
        // A transparent decoration can live outside the toolbar. Require the
        // actual send button directly underneath it, never a full-page backdrop.
        const layer=hit.getBoundingClientRect()
        const style=getComputedStyle(hit)
        if (!summary || !hit.matches('div:empty,span:empty') ||
            layer.height>Math.max(96,rect.height*2) ||
            style.backgroundColor!=='rgba(0, 0, 0, 0)' || style.backgroundImage!=='none' ||
            !start.contains(document.elementsFromPoint(x,y)[1])) return 'covered-send'
      }
      start.focus({preventScroll:true})
      if (modalOpen()) return 'modal-send'
      if (!start.isConnected || !visible(start) || !isSend(start)) return 'no-send'
      if (!samePrompt(draft(),s.prompt)) return 'editor'
      if (!enabled(start)) return 'disabled-send'
      if (document.activeElement!==start) return 'focus-send'
    }
    s.seen=new Set(media().map(src))
    if (job.video) s.posters=new Set(all('video,img').map(el=>el.poster || src(el) || el))
    s.oldProgress=new Set(all('[role=progressbar]'))
    s.oldStatus=statuses
    s.sent=true
    s.sentAt=Date.now()
    s.files=[]
    return point ? JSON.stringify(point) : 'keyboard-send'
  }
  return 'changed'
}
