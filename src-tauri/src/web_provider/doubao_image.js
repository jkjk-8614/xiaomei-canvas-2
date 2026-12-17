// oxlint-disable-next-line no-unused-vars -- executed only in the dedicated Doubao WebView
function doubaoImage(job, action, arg) {
  if (location.origin!=='https://www.doubao.com' || !document.body || document.readyState==='loading') return 'wait'
  const path=location.pathname
  const key=job.id
  let s=window[key]
  const visible=e=>e.getClientRects().length && getComputedStyle(e).visibility!=='hidden'
  const all=(sel,r=document)=>[...r.querySelectorAll(sel)].filter(visible)
  const text=e=>(e?.innerText||e?.getAttribute('aria-label')||e?.title||'').replace(/\s+/g,' ').trim()
  const box=e=>e.getBoundingClientRect()
  const editor=all('textarea,[contenteditable=true]').filter(e=>!e.closest('aside,nav,[role=dialog]') && box(e).bottom>innerHeight*.45).at(-1)
  const draft=()=>(editor?.value??editor?.innerText??'').replace(/[\u200b\ufeff]/g,'').trim()
  const samePrompt=(actual,expected)=>actual.replace(/[\s\u200b\ufeff]+/g,'')===expected.replace(/[\s\u200b\ufeff]+/g,'')
  if (action==='clean') {
    // Never leave a draft that this task inserted into an otherwise empty editor.
    if (!s?.sent && s?.prompt && editor && samePrompt(draft(), s.prompt)) {
      editor.focus()
      document.execCommand('selectAll', false)
      document.execCommand('delete', false)
    }
    s?.restore?.()
    delete window[key]
    return 'ok'
  }
  if (!/^\/chat(?:\/|$)/.test(path)) return action==='home'?'wait':'changed'
  const disabled=e=>e.closest('[disabled],[aria-disabled=true],[inert]')
  const point=e=>{
    if (!e || disabled(e)) return null
    const r=box(e)
    const style=getComputedStyle(e)
    if (r.width<1 || r.height<1 || style.visibility==='hidden' || style.display==='none' || style.pointerEvents==='none') return null
    const x=r.left+r.width/2,y=r.top+r.height/2
    const hit=document.elementFromPoint(x,y)
    return hit && (e.contains(hit) || hit===e.parentElement) ? JSON.stringify([x,y]) : null
  }
  const verifying=[...document.querySelectorAll('iframe')].some(e=>visible(e) && /verifycenter\/captcha|verify\.zijieapi\.com|captcha/i.test(e.src||''))
  const blocked=verifying || all('[role=dialog],[aria-modal=true],[class*=captcha]').some(e=>/登录|验证|支付|开通会员|确认购买|安全验证/.test(text(e)))
  if (blocked) return 'blocked'
  const home=/^\/chat\/?$/.test(path)
  const thumbnails=()=>{
    if (!editor) return []
    const r=box(editor)
    const candidates=all('img,canvas,[style*="background-image"]').filter(e=>{
      const b=box(e)
      return b.width>=32 && b.width<120 && b.left>=r.left-50 && b.top>r.top-210 &&
        b.bottom<=r.bottom+10 && !e.closest('aside,nav,header,[data-message-id]')
    })
    return candidates.filter((e,i)=>!candidates.slice(0,i).some(other=>
      Math.abs(box(e).left-box(other).left)<12 && Math.abs(box(e).top-box(other).top)<12))
  }
  if (action==='home') {
    if (!editor) return 'wait'
    if (draft()) return 'draft'
    return home?'ok':'navigate'
  }
  if (action==='create') return home && editor?'created':'wait'
  if (action==='project') return home && editor?path:'wait'
  if (action==='init') {
    if (!editor) return 'wait'
    if (s || draft() || thumbnails().length) return 'draft'
    window[key]={files:[],parts:[],uploaded:0,stage:'mode'}
    return 'ok'
  }
  // On submission the site may replace its temporary route or reload the document.
  // Reattach only to an answer headed by this task's exact prompt.
  if (action==='result' && job.sent && !s) {
    if (home || !arg) return 'wait'
    s=window[key]={sent:Date.now(),seen:new Set(),prompt:arg,reattached:true}
  }
  if (!s || (!s.sent && path!==job.path)) return 'changed'
  if (action==='chunk') {
    if (s.sent || arg.index!==s.files.length) return 'changed'
    s.parts.push(Uint8Array.from(atob(arg.data),c=>c.charCodeAt(0)))
    if (arg.last) {
      s.files.push(new File(s.parts,'reference-'+(arg.index+1)+'.'+arg.ext,{type:arg.mime}))
      s.parts=[]
    }
    return 'ok'
  }
  const images=()=>all('img,canvas,[style*=background-image]').filter(e=>{
    if (e.closest('aside,nav,header') || box(e).width<120 || box(e).height<120) return false
    if (e instanceof HTMLImageElement) {
      // Doubao keeps a transparent SVG layout placeholder beside the real image.
      if (e.getAttribute('aria-hidden')==='true') return false
      const value=e.currentSrc||e.src||''
      if (!value || /^data:image\/svg/i.test(value)) return false
    }
    return true
  })
  const src=e=>e.currentSrc||e.src
  if (action==='confirm') {
    return s.sent && s.chat===path && s.downloadClicked && !s.interrupted ? 'ok':'changed'
  }
  if (action==='result') {
    if (!s.sent || (s.chat && path!==s.chat)) return 'changed'
    if (s.deadline && Date.now()>s.deadline) return 'original-timeout'
    if (s.restore) return 'changed'
    if (home) return Date.now()-s.sent>30000?'unconfirmed':'wait'
    if (!s.chat) {
      const compact=v=>v.replace(/\s/g,'')
      const needle=compact(s.prompt)
      const matched=all('div,p,span').some(e=>{
        if (e.closest('aside,nav,header,[contenteditable=true]') || e.textContent.length>needle.length*2+100) return false
        const v=compact(e.textContent).replace(/^生成图片[：:]/,'')
        return v===needle || v.startsWith(needle+'，') || v.startsWith(needle+',')
      })
      if (!matched) return Date.now()-s.sent>25000?'unconfirmed':'wait'
      if (s.candidate!==path) {
        s.candidate=path
        s.stable=Date.now()
        return 'wait'
      }
      if (Date.now()-s.stable<1800) return 'wait'
      s.chat=path
    }
    if (all('[role=alert],[role=status],[class*=toast]').some(e=>/生成失败|额度不足|次数已用完|已达上限/.test(text(e)))) return 'failed'
    // A new conversation contains the submitted references first and the answer below.
    const cards=images().filter(e=>(!(e instanceof HTMLImageElement) || (e.complete && e.naturalWidth>=120)) && (!src(e) || !s.seen.has(src(e))))
    const img=cards.find(e=>box(e).left+box(e).width/2<innerWidth*.64 && !e.closest('[data-testid*=user-message],[data-role=user]'))
    if (!img) {
      if (all('[data-message-id],article,[data-testid*=message]').some(e=>/已生成|已完成/.test(text(e)))) {
        if (!s.doneAt) s.doneAt=Date.now()
        if (Date.now()-s.doneAt>12000) return 'media-error'
      }
      return 'wait'
    }
    // Start the download window only after the real image appears, and restart it
    // while the card is still resolving from preview to final image.
    const imageBox=img.closest('[data-testid=mdbox_image]')||img.parentElement
    const sig=[img.tagName,src(img)||'',img.naturalWidth||0,img.naturalHeight||0,
      Math.round(box(img).width),Math.round(box(img).height),imageBox?imageBox.querySelectorAll('*').length:0].join('|')
    if (!s.deadline || s.imgSig!==sig) {
      s.imgSig=sig
      s.deadline=Date.now()+30000
      s.hoverKind=null
      s.hoverAt=0
      img.scrollIntoView({block:'nearest'})
    }
    const hover=(element,kind)=>{
      if (s.hoverKind===kind && Date.now()-s.hoverAt<1500) return 'downloading'
      const r=box(element)
      if (r.bottom<=0 || r.top>=innerHeight || r.right<=0 || r.left>=innerWidth) {
        element.scrollIntoView({block:'nearest'})
        return 'downloading'
      }
      const x=(Math.max(0,r.left)+Math.min(innerWidth,r.right))/2
      const y=(Math.max(0,r.top)+Math.min(innerHeight,r.bottom))/2
      if (x<0 || x>=innerWidth || y<0 || y>=innerHeight) return 'downloading'
      s.hoverKind=kind
      s.hoverAt=Date.now()
      return 'hover:'+JSON.stringify([x,y])
    }
    const controls='button,[role=button],[data-testid],[aria-label],[title],[class*=download],svg'
    let card=img.parentElement, download
    while (card && card!==document.body && box(card).width<innerWidth*.8) {
      const icons=all(controls,card)
      download=icons.find(e=>/download|下载/i.test([e.title,e.getAttribute('aria-label'),e.getAttribute('data-testid'),e.getAttribute('class'),e.getAttribute('data-icon')].join(' ')))
      if (download) break
      card=card.parentElement
    }
    if (!download && s.hoverKind && (s.hoverKind==='icon' || Date.now()-s.hoverAt>750)) {
      // Compact image cards show quote, regenerate, download and edit in that order.
      const r=box(img)
      const icons=all('svg').filter(e=>{
        const b=box(e)
        return b.width>=12 && b.width<32 && b.left>=r.left && b.right<=r.right &&
          b.top>=r.bottom-45 && b.bottom<=r.bottom
      }).sort((a,b)=>box(a).left-box(b).left)
      if (icons.length===4 && icons.every(e=>Math.abs(box(e).top-box(icons[0]).top)<5)) {
        if (s.hoverKind==='icon' && all('[role=tooltip],div,span').some(e=>e.textContent.length<12 && /^下载(?:图片|原图)?$/.test(text(e)))) download=icons[2]
        else return hover(icons[2],'icon')
      }
    }
    if (!download) return hover(img,'image')
    const target=download.closest('button,[role=button]')||download
    const pos=point(target)
    if (!pos) return hover(img,'image')
    // Arm the native download handler before clicking. A second user action invalidates the association.
    const interrupt=e=>{
      if (!e.isTrusted) return
      if (!s.downloadClicked && e.type==='pointerdown' && (target.contains(e.target) || e.target.contains(target))) {
        s.downloadClicked=true
      } else s.interrupted=true
    }
    document.addEventListener('pointerdown',interrupt,true)
    document.addEventListener('keydown',interrupt,true)
    s.restore=()=>{
      document.removeEventListener('pointerdown',interrupt,true)
      document.removeEventListener('keydown',interrupt,true)
    }
    return 'native:'+pos
  }
  if (s.sent) return 'changed'
  if (!editor) return 'wait'
  const widgets=all('button,[role=button],div,span,li,[role=option],[role=menuitem],[role=radio]').filter(e=>!e.closest('aside,nav,header,article,[contenteditable=true],[data-message-id]') && e.textContent.length<95)
  const popup='[role=menu],[role=listbox],[role=dialog],[data-popper-placement],[data-radix-popper-content-wrapper],[class*=popover-content]'
  const low=widgets.filter(e=>!e.closest(popup) && box(e).bottom>innerHeight*.62 && box(e).height<70)
  const modelRe=/^(?:模型\s*)?(Seedream\s*\d+\.\d+(?:\s*(?:Pro|Flash))?)$/i
  const modelButton=low.find(e=>/^模型/.test(text(e)) && modelRe.test(text(e))) || low.find(e=>modelRe.test(text(e)))
  const current=text(modelButton).match(modelRe)?.[1].replace(/^Seedream\s*/i,'Seedream ')
  // Flash has no background selector. Its button contains only the ratio.
  const sizeText=e=>text(e).replace(/\s*[:：]\s*/g,':').replace(/^自动比例/,'自动')
  const sizeRe=/^(自动|\d+:\d+)(?:\s*[·•]?\s*(保留背景|透明背景))?$/
  const sizeCandidates=modelButton && low.filter(e=>sizeRe.test(sizeText(e)) &&
    box(e).left>=box(modelButton).right-2 && box(e).bottom>box(modelButton).top && box(e).top<box(modelButton).bottom)
  const sizeButton=sizeCandidates?.find(e=>e.matches('button,[role=button]')) || sizeCandidates?.[0]
  const ratio=sizeText(sizeButton).match(sizeRe)?.[1]
  if (action==='configure') {
    if (draft()) return 'draft'
    const click=(el,stage)=>{
      const p=point(el)
      if (!p) return stage
      s.stage=stage
      s.delay=Date.now()+450
      return 'click:'+p
    }
    if (Date.now()<s.delay) return s.stage
    if (!current) {
      const modeButton=low.find(e=>e.matches('button,[role=button]') && text(e)==='图片生成')
      // An active skill pill has the same label but must not be clicked again:
      // that would exit image generation while its controls are still loading.
      if (!modeButton && low.some(e=>text(e)==='图片生成')) return 'controls'
      if (!modeButton || (s.mode && Date.now()<s.delay+1000)) return s.mode?'model':'mode'
      s.mode=!!point(modeButton)
      return click(modeButton,'mode')
    }
    if (current!==job.model) {
      if (!s.menu) {
        s.menu=true
        return click(modelButton,'model')
      }
      const row=widgets.find(e=>text(e).startsWith(job.model) && !text(e).slice(job.model.length).includes('Seedream') && !modelButton.contains(e))
      if (!row || s.chose) return 'model'
      if (/升级|会员|付费/.test(text(row)) || disabled(row)) return 'locked'
      s.chose=true
      return click(widgets.find(e=>row.contains(e) && text(e)===job.model)||row,'model')
    }
    if (!sizeButton) return 'ratio-control'
    // A single label can have several nested wrappers. Require distinct
    // values in the same panel, separate from the composer and its trigger.
    const choices=widgets.filter(e=>!sizeButton.contains(e) && !e.contains(sizeButton) &&
      /^(自动|\d+:\d+)$/.test(sizeText(e)))
    const panels=new Map()
    for (const el of choices) {
      for (let p=el.parentElement;p && p!==document.body && !p.contains(sizeButton) && !p.contains(editor);p=p.parentElement) {
        if (!panels.has(p)) panels.set(p,new Set())
        panels.get(p).add(sizeText(el))
        if (p.matches(popup)) break
      }
    }
    const panel=[...panels].filter(([,values])=>values.size>=2)
      .sort((a,b)=>b[1].size-a[1].size)[0]?.[0]
    if (ratio!==job.ratio) {
      if (!panel) return click(sizeButton,'ratio')
      const targets=choices.filter(e=>panel.contains(e) && sizeText(e)===job.ratio)
      if (!targets.length) return 'ratio-option'
      const controls=targets.filter(e=>e.matches('button,[role=button],[role=option],[role=menuitem],[role=radio]'))
      return click((controls.length?controls:targets.reverse()).find(e=>point(e)),'ratio')
    }
    if (panel) return click(sizeButton,'panel-open')
    if (low.some(e=>/^(今日)?剩余\s*0\s*(次|张|点)/.test(text(e)))) return 'locked'
    return 'ok'
  }
  if (action==='upload') {
    if (s.uploaded===job.refs) return 'ok'
    if (draft() || s.files.length!==job.refs) return 'draft'
    const thumbs=thumbnails()
    if (s.uploading) {
      if (thumbs.length===s.uploaded+1 && thumbs.every(e=>!(e instanceof HTMLImageElement) || (e.complete && e.naturalWidth)) && !all('[role=progressbar]').length) {
        if (!s.ready) s.ready=Date.now()
        if (Date.now()-s.ready>800) {
          s.uploaded=thumbs.length
          s.uploading=false
          s.ready=0
        }
      }
      return 'attachment'
    }
    if (thumbs.length!==s.uploaded) return 'mismatch'
    const dt=new DataTransfer()
    if (!s.files[s.uploaded]) return 'mismatch'
    dt.items.add(s.files[s.uploaded])
    const files=[...document.querySelectorAll('input[type=file]')].filter(e=>!e.disabled && !e.closest('aside,nav'))
    const input=files.find(e=>/image|png|jpg/i.test(e.accept)) || (files.length===1?files[0]:null)
    if (input) {
      s.uploading=true
      input.files=dt.files
      input.dispatchEvent(new Event('change',{bubbles:true}))
    } else {
      editor.focus()
      editor.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:dt}))
    }
    s.uploading=true
    return 'attachment'
  }
  if (action==='fill') {
    if (draft()) return 'draft'
    editor.focus()
    if (!document.execCommand('insertText',false,arg)) return 'editor'
    // Contenteditable editors can normalize blank lines and whitespace while
    // inserting. Keep the text that actually landed so submit can verify it.
    const inserted=draft()
    if (!inserted || !samePrompt(inserted,arg)) return 'editor'
    s.prompt=inserted
    return 'ok'
  }
  if (action==='submit') {
    if (!s.prompt || !samePrompt(draft(),s.prompt)) return 'editor'
    if (current!==job.model || ratio!==job.ratio || s.uploaded!==job.refs || thumbnails().length!==job.refs) return 'mismatch'
    let root=editor.parentElement
    while (root && !root.contains(sizeButton)) root=root.parentElement
    if (!root || root===document.body || box(root).height>innerHeight*.62) return 'no-toolbar'
    const row=box(sizeButton)
    const targets=all('button,[role=button],[data-testid*=send],[class*=send-button]',root).filter(e=>{
      const r=box(e)
      return r.left>row.right && r.top<row.bottom && r.bottom>row.top && r.width>=20 && r.width<70 &&
        (e.querySelector('svg') || /发送|send/i.test(text(e)+' '+e.getAttribute('data-testid')))
    })
    const send=targets.filter(e=>!targets.some(t=>t!==e && t.contains(e)))
    if (!send.length && document.activeElement===editor && !all('[role=dialog],[aria-modal=true]').length) {
      s.seen=new Set(images().map(src))
      s.sent=Date.now()
      s.files=[]
      return 'keyboard-send'
    }
    if (!send.length) return 'no-send'
    if (send.length!==1) return 'multiple-send'
    if (disabled(send[0])) return 'disabled-send'
    const pos=point(send[0])
    if (!pos) return 'covered-send'
    s.seen=new Set(images().map(src))
    s.sent=Date.now()
    s.files=[]
    return pos
  }
  return 'changed'
}
