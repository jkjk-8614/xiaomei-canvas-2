import {mountEditor} from './editor.mjs'
import {presets} from './palette.mjs'

// Preserve the original two-row entry. Mount the optional editor only on request.
export function mountCompact(host,api,nonce){
 const box=document.createElement('div')
 host.append(box)
 const panel=box.attachShadow({mode:'open'})
 const style=document.createElement('style')
 if(nonce)style.nonce=nonce
 style.textContent=`
 :host{display:block;font:inherit;color:var(--c-text);-webkit-text-fill-color:currentColor}
 section{padding:14px 16px;background:var(--c-card);border:1px solid var(--c-line);border-radius:12px;margin:10px 0}
 div,label,button{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
 div+div{margin-top:13px;border-top:1px solid var(--c-line);padding-top:12px}
 b{font-size:14px}small{color:var(--c-muted);font-size:12px}
 button,label{font:inherit;font-size:12px;color:inherit;background:var(--c-panel);border:1px solid var(--c-line-strong);border-radius:20px;padding:6px 11px;cursor:pointer}
 button{margin-left:auto}button:hover,label:hover,button[aria-pressed=true]{border-color:var(--ink-link,var(--c-accent));color:var(--ink-link,var(--c-accent))}
 input{width:16px;height:16px;border:0;padding:0;background:none;cursor:pointer}
 input::-webkit-color-swatch-wrapper{padding:0}input::-webkit-color-swatch{border:1px solid #8888;border-radius:50%}
 span{font:11px Consolas,monospace}
 [role=button]{cursor:pointer}
 [role=button]:focus-visible{outline:2px solid currentColor}
 `
 const section=document.createElement('section')
 section.innerHTML=`<div><b role="button" tabindex="0" aria-label="墨夜，高级配色与预设" title="展开或收起高级配色与预设">墨夜</b><small role="button" tabindex="0" aria-live="polite" title="展开或收起高级配色与预设">自动保存 · 高级配色</small></div>
 <div>${Object.entries({accent:'强调色',bg:'背景',text:'前景'}).map(([k,v])=>'<label>'+v+'<input type="color" name="'+k+'"><span></span></label>').join('')}<button type="button">恢复默认</button></div>`
 panel.append(style,section)
 const [reset]=section.querySelectorAll('button')
 const status=section.querySelector('small')
 let detach,timer
 const expand=()=>{
   if(detach){detach();detach=null;api.cancel()}
   else{flush();detach=mountEditor(panel,api,nonce)}
   update(api.snapshot())
 }
 for(const el of section.querySelectorAll('[role=button]')){
   el.onclick=expand
   el.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();expand()}}
 }
 function update({draft,palette,busy,dirty,message}){
   for(const el of section.querySelectorAll('[role=button]'))el.setAttribute('aria-expanded',!!detach)
   for(const el of section.querySelectorAll('input,button'))el.disabled=busy
   for(const input of section.querySelectorAll('input')){
     const val=draft.colors[input.name]
     if(input.value!==val)input.value=val
     input.nextElementSibling.textContent=val.toUpperCase()
   }
   status.textContent=busy?'正在保存…':palette.changes.length?'配色已保护 · 点击修正':message.startsWith('保存失败')?'保存失败 · 点击查看':detach?'高级配色 · 点击收起':dirty?'预览中 · 点击查看':'自动保存 · 高级配色'
 }
 function flush(){
   if(!timer)return
   clearTimeout(timer);timer=undefined
   void api.commit()
 }
 function persist(){
   clearTimeout(timer)
   if(!detach)timer=setTimeout(flush,350)
 }
 reset.onclick=()=>{api.select(presets[1].colors);persist()}
 function change(e){
   if(e.target.type!=='color')return
   clearTimeout(timer);timer=undefined
   api.set(e.target.name,e.target.value)
   if(e.type==='change')persist()
 }
 section.oninput=change;section.onchange=change
 const unsubscribe=api.subscribe(update)
 const dialog=host.closest('dialog')
 function close(){flush();api.cancel()}
 dialog?.addEventListener('close',close)
 return ()=>{dialog?.removeEventListener('close',close);unsubscribe();detach?.();close();box.remove()}
}
