/** Ink v2. Dependency-free palette, migration and validation. */
export const groups = [
 ['基础配色',{bg:'背景',text:'前景',accent:'强调色'}],
 ['面板配色',{sidebar:'侧边栏',panel:'面板',popup:'弹窗',field:'输入框',node:'节点背景'}],
 ['画布配色',{grid:'网格',border:'节点边框',selection:'选中边框',edge:'连接线'}],
 ['状态配色',{running:'生成中',progress:'进度环',success:'完成边框',done:'完成标签',error:'失败',warning:'警告'}],
 ['按钮配色',{button:'主按钮',normal:'普通按钮',hover:'悬停',selected:'选中',disabled:'禁用背景',dim:'禁用文字'}]
]
export const labels=Object.assign({},...groups.map(x=>x[1]))
export const presets=[
 {name:'纯黑',colors:{bg:'#000000',text:'#ffffff',accent:'#ffffff'}},
 {name:'墨夜蓝',colors:{bg:'#181818',text:'#ffffff',accent:'#559fff'}},
 {name:'石墨灰',colors:{bg:'#181818',text:'#ffffff',accent:'#d9dbde'}},
 {name:'松石',colors:{bg:'#101a1b',text:'#edf6f3',accent:'#72d6bc',selection:'#82d9c8',running:'#78cfe9'}}
]
export const isHex=v=>typeof v==='string'&&/^#[0-9a-f]{6}$/i.test(v)
const rgb=h=>h.slice(1).match(/../g).map(v=>parseInt(v,16))
export function mix(a,b,p){
 const y=rgb(b)
 return '#'+rgb(a).map((v,i)=>Math.round(v*(1-p)+y[i]*p).toString(16).padStart(2,'0')).join('')
}
export function luminance(h){
 return rgb(h).reduce((s,x,i)=>s+[.2126,.7152,.0722][i]*(x<=10?x/3294:((x/255+.055)/1.055)**2.4),0)
}
export function contrast(a,b){const x=luminance(a)+.05,y=luminance(b)+.05;return Math.max(x/y,y/x)}
export function onColor(bg){return contrast(bg,'#ffffff')>=contrast(bg,'#000000')?'#ffffff':'#000000'}
function record(v){return v!==null&&typeof v==='object'&&!Array.isArray(v)}
export function colorsOf(input){
 if(!record(input))throw Error('配色格式不正确')
 const out={}
 for(const k of Object.keys(input)){
   if(!Object.hasOwn(labels,k)||!isHex(input[k]))throw Error('不支持的配色字段或颜色')
   out[k]=input[k].toLowerCase()
 }
 if(!out.bg||!out.text||!out.accent)throw Error('缺少背景、前景或强调色')
 return out
}
export function validName(value){
 const name=typeof value==='string'?value.trim():''
 if(!name||name.length>30||[...name].some(c=>c.charCodeAt(0)<32)||presets.some(p=>p.name===name))throw Error('请使用 1–30 个字符的自定义名称，避开内置名称')
 return name
}
export function normalize(input){
 if(input===undefined)return {version:2,enabled:true,colors:{...presets[1].colors},saved:[]}
 if(!record(input)||typeof input.enabled!=='boolean')throw Error('主题数据不完整')
 if(input.version===undefined){
   const {enabled,...colors}=input
   return {version:2,enabled,colors:colorsOf(colors),saved:[]}
 }
 if(input.version!==2)throw Error('不支持此主题版本')
 const saved=input.saved??[]
 if(!Array.isArray(saved)||saved.length>40)throw Error('预设上限为 40 个')
 const seen=new Set()
 return {version:2,enabled:input.enabled,colors:colorsOf(input.colors),saved:saved.map(p=>{
   const name=validName(p?.name)
   if(seen.has(name))throw Error('预设名称重复')
   seen.add(name);return {name,colors:colorsOf(p.colors)}
 })}
}
export function importColors(raw){
 if(typeof raw!=='string'||raw.length>65536)throw Error('文件超过 64 KB')
 let obj
 try{obj=JSON.parse(raw.replace(/^\uFEFF/,''))}catch{throw Error('无法读取 JSON')}
 if(obj?.format==='moye-palette'&&obj.version===2)return colorsOf(obj.colors)
 return normalize(obj).colors
}
export function exportColors(colors){
 return JSON.stringify({format:'moye-palette',version:2,colors:colorsOf(colors)},null,2)
}
// Preserve the requested values separately. Only the derived view is used for paint.
export function resolvePalette(raw){
 const c=colorsOf(raw), changes=[]
 function adjust(k,from,to){if(from!==to)changes.push({key:k,from,to});return to}
 function toward(v,goal,ok){
   if(ok(v))return v
   for(let i=1;i<=100;i++){const t=mix(v,goal,i/100);if(ok(t))return t}
   return goal
 }
 const dark=(k,v)=>adjust(k,v,toward(v,'#000000',h=>luminance(h)<=.085))
 const bg=dark('bg',c.bg)
 const tone=p=>mix(bg,'#ffffff',p)
 const v={bg,accent:c.accent}
 for(const [k,p] of Object.entries({sidebar:.025,panel:.035,popup:.045,field:.035,node:.063,normal:.063,hover:.135,disabled:.09})){
   v[k]=c[k]===undefined?toward(tone(p),'#000000',h=>luminance(h)<=.085):dark(k,c[k])
 }
 const darkTone=p=>toward(tone(p),'#000000',h=>luminance(h)<=.085); const surfaces=[bg,v.sidebar,v.panel,v.popup,v.field,v.node,v.normal,v.hover,v.disabled,darkTone(.12)]
 function legible(color,backs=surfaces,min=4.5){
   return toward(color,'#ffffff',t=>backs.every(b=>contrast(t,b)>=min))
 }
 v.text=adjust('text',c.text,legible(c.text))
 v.muted=legible(mix(bg,v.text,.73));v.faint=legible(mix(bg,v.text,.56))
 v.grid=c.grid??tone(.15);v.border=c.border??tone(.23)
 for(const [k,initial] of Object.entries({selection:c.accent,edge:'#9ba5b3',running:'#91beff',progress:'#69cce8',success:'#43b987',done:'#77d9ae',error:'#ffa1a1',warning:'#ffca83',dim:v.muted})){
   const color=c[k]??initial
   const status=['done','error','warning','running'].includes(k)
   const safe=status?toward(color,'#ffffff',t=>surfaces.every(s=>contrast(t,mix(s,t,.15))>=4.5)):legible(color,k==='dim'?[v.disabled]:surfaces,k==='dim'?4.5:3)
   v[k]=c[k]===undefined?safe:adjust(k,color,safe)
 }
 v.button=c.button??v.accent;v.selected=c.selected??v.accent
 v.link=legible(v.accent);v.onAccent=onColor(v.accent);v.onButton=onColor(v.button);v.onSelected=onColor(v.selected)
 for(const k of ['button','selected'])v[k+'Line']=surfaces.some(b=>contrast(v[k],b)<3)?v.selection:v[k]
 v.onHover=onColor(v.hover);v.accentSoft=v.accent+'24';v.accentLine=v.accent+'70';v.soft2=tone(.05);v.desktopIcon=legible(tone(.87));v.sideText=legible(tone(.78));v.line=tone(.13);v.strong=tone(.23)
 return {values:v,changes}
}
