import test from 'node:test'
import assert from 'node:assert/strict'
import {normalize,resolvePalette,presets,exportColors,importColors,labels,mix,contrast} from './palette.mjs'
test('内置预设与旧版配置',()=>{
 for(const {colors} of presets){
   const state=normalize({enabled:false,...colors})
   assert.equal(state.enabled,false)
   assert.deepEqual(normalize(state),state)
   assert.deepEqual(resolvePalette(colors).changes,[])
   assert.deepEqual(importColors(exportColors(colors)),colors)
 }
})
test('拒绝异常导入、重名和多余颜色字段',()=>{
 for(const s of ['[]','bad',' '.repeat(65537),'{"enabled":true}', '{"version":3,"enabled":true}'])assert.throws(()=>importColors(s))
 for(const extra of [{unknown:'#fffabc'},{bg:'url(x)'},{text:null}]) assert.throws(()=>exportColors({...presets[1].colors,...extra}))
 const p={name:'自定义',colors:presets[0].colors}
 assert.throws(()=>normalize({...normalize(),saved:[p,p]}))
})
test('同色、浅底、暗强调及 300 组随机输入',()=>{
 let seed=127
 const random=()=>'#'+((seed=Math.imul(seed,1664525)+1013904223>>>0)>>>8).toString(16).padStart(6,'0')
 for(let i=0;i<302;i++){
   const raw=i===0?{bg:'#181818',text:'#181818',accent:'#202020'}:i===1?{bg:'#eeeeee',text:'#ffffff',accent:'#ffffff'}:Object.fromEntries(Object.keys(labels).map(k=>[k,random()]))
   const {values:v,changes}=resolvePalette(raw)
   for(const bg of [v.bg,v.node,v.sidebar,v.panel,v.popup,v.field,v.hover,v.normal]){
     for(const fg of [v.text,v.muted,v.faint,v.link])assert.ok(contrast(fg,bg)>=4.5)
     for(const fg of [v.done,v.running,v.warning,v.error])assert.ok(contrast(fg,mix(bg,fg,.15))>=4.5)
     for(const fg of [v.edge,v.selection,v.progress,v.success])assert.ok(contrast(fg,bg)>=3)
   }
   for(const [a,b] of [['hover','onHover'],['disabled','dim'],['button','onButton'],['selected','onSelected'],['accent','onAccent']])assert.ok(contrast(v[a],v[b])>=4.5)
   for(const c of changes)raw[c.key]=c.to
   assert.deepEqual(resolvePalette(raw).changes,[])
 }
})
