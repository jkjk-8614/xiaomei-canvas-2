import {normalize,resolvePalette,validName,colorsOf,labels} from './palette.mjs'
import {inkStyles} from './styles.mjs'
import {mountCompact} from './compact.mjs'

// Create once at app startup. The editor can be mounted again whenever Settings opens.
export function createMoye({initial,save,nonce}={}){
 const root=document.documentElement
 if(document.getElementById('moye-css'))throw Error('主题已加载')
 if(typeof save!=='function')throw Error('需要提供偏好设置保存函数')
 let committed=normalize(initial),draft=structuredClone(committed),previous,base={...draft.colors}
 let busy=false,message='',dirty=false,frame
 const sheet=document.createElement('style'),tokens=document.createElement('style')
 sheet.id='moye-css'
 if(nonce)sheet.nonce=tokens.nonce=nonce
 const dark=()=>root.dataset.skin==='moye'
 const listeners=new Set()
 let palette=resolvePalette(draft.colors)
 function apply(){
   const {values:v}=palette
   if(dark())root.dataset.moye='on'
   else root.removeAttribute('data-moye')
   tokens.textContent='html[data-moye=on]{'+Object.entries(v).map(([k,val])=>'--ink-'+k+':'+val).join(';')+'}'
 }
 function snapshot(){return structuredClone({draft,palette,busy,message,dirty,dark:dark(),undo:!!previous})}
 function notify(){const state=snapshot();for(const fn of listeners)fn(state)}
 function refresh(){
   palette=resolvePalette(draft.colors)
   dirty=JSON.stringify(draft)!==JSON.stringify(committed)
   apply();notify()
 }
 function edit(fn){
   if(busy)return
   const next=structuredClone(draft)
   fn(next);draft=normalize(next);message=''
   if(frame)cancelAnimationFrame(frame)
   frame=requestAnimationFrame(()=>{frame=0;refresh()})
 }
 function select(colors){edit(d=>{d.colors=colorsOf(colors);base={...d.colors}})}
 function cancel(){
   if(busy)return
   draft=structuredClone(committed);base={...draft.colors};message='已恢复上次保存的配色';refresh()
 }
 function fix(){
   edit(d=>{for(let i=0;i<4;i++){
     const {changes}=resolvePalette(d.colors)
     if(!changes.length)break
     for(const c of changes)d.colors[c.key]=c.to
   }})
 }
 async function commit(){
   if(busy)return false
   refresh()
   if(palette.changes.length){message='请先一键修正，再保存';notify();return false}
   busy=true;message='正在保存…';notify()
   try{
     const next=normalize(draft)
     if(await save(structuredClone(next))===false)throw Error()
     if(dirty)previous=committed
     committed=next;dirty=false;message='已保存';return true
   }catch{message='保存失败，草稿已保留。请重试或撤销。';return false}
   finally{busy=false;notify()}
 }
 const api={
   snapshot,subscribe(fn){listeners.add(fn);fn(snapshot());return ()=>listeners.delete(fn)},
   set(k,value){edit(d=>{if(!Object.hasOwn(labels,k))throw Error('未知颜色')
     if(value!==undefined)d.colors[k]=value
     else if(['bg','text','accent'].includes(k))d.colors[k]=base[k]
     else delete d.colors[k]
   })},
   select,restore(){select(base)},cancel,fix,commit,
   undo(){if(previous)edit(d=>{Object.assign(d,structuredClone(previous));base={...d.colors}})},
   add(name){edit(d=>{
     if(resolvePalette(d.colors).changes.length)throw Error('请先一键修正')
     d.saved.push({name:validName(name),colors:{...d.colors}})
   })},
   remove(name){edit(d=>{d.saved=d.saved.filter(p=>p.name!==name)})},
   mount(host){return mountCompact(host,api,nonce)}
 }
 apply()
 sheet.textContent=inkStyles()
 document.head.append(tokens,sheet)
 const observer=new MutationObserver(()=>{apply();notify()})
 observer.observe(root,{attributes:true,attributeFilter:['data-skin']})
 return api
}
