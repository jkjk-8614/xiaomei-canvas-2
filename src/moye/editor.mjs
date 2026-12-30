import {groups,labels,presets,importColors,exportColors,isHex} from './palette.mjs'
export function mountEditor(host,api,nonce){
 const box=document.createElement('div')
 host.append(box)
 const root=box.attachShadow({mode:'open'})
 const css=document.createElement('style')
 if(nonce)css.nonce=nonce
 css.textContent=`
 :host{all:initial;display:block;color-scheme:dark;color:#f5f5f5;-webkit-text-fill-color:currentColor;font:13px/1.55 system-ui,sans-serif}
 *{box-sizing:border-box}section{background:#191919;border:1px solid #414141;border-radius:14px;padding:14px;max-width:850px;margin:8px auto}
 .row,header,footer,.colorrow{display:flex;align-items:center;flex-wrap:wrap;gap:7px}header{justify-content:space-between}h3{margin:0;font-size:16px}
 button,input,select{font:inherit;color:#fafafa;border:1px solid #505050;border-radius:7px;background:#282828;padding:5px 9px;min-width:0;max-width:100%}
 button,summary,select,input[type=color]{cursor:pointer}button:hover{background:#444}button[aria-pressed=true],#save{background:#afd4ff;color:#071d34}
 button:disabled{background:#292929;color:#bdbdbd;cursor:default}input[type=color]{width:30px;height:29px;padding:1px}
 input[type=text]{width:82px;font:13px monospace}#name{width:120px;font:inherit}
 summary{padding:9px 0;color:#eee;font-weight:600}details{border-top:1px solid #363636}
 .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,234px),1fr));gap:8px;padding-bottom:12px}
  .colorrow{gap:4px}.colorrow span{flex:1;min-width:54px}.colorrow button{padding:3px 6px}
 .preview{background:var(--bg);color:var(--text);border-radius:9px;padding:14px;margin:10px 0;border:1px solid #464646;display:flex;align-items:center;gap:10px;flex-wrap:wrap}
 .preview b{background:var(--node);border:1px solid var(--success);border-radius:8px;padding:8px;color:var(--done)}
 .preview i{width:36px;border-top:2px dashed var(--edge)}.preview span{padding:5px 11px;border-radius:6px}
 .row{margin:9px 0}#warn,#error{color:#ffce88;overflow-wrap:anywhere}footer{margin-top:9px;position:sticky;bottom:0;background:#191919;padding:8px 0}
 #msg{color:#ccdeef;flex:1;min-width:105px}fieldset{border:0;margin:0;padding:0;min-width:0}
 :focus-visible{outline:2px solid #90caff;outline-offset:2px}
 `
 const view=document.createElement('section')
 view.innerHTML=`<fieldset><header><h3>墨夜 · 外观</h3></header>
 <div class="row" id="list"></div>
 <div class="preview">画布<i></i><b>✓ 已完成</b><span style="background:var(--button);color:var(--onButton)">开始生成</span><span style="background:var(--disabled);color:var(--dim)">不可用</span></div>
 <div id="fields"></div>
 <details><summary>管理与分享预设</summary>
 <div class="row"><input id="name" maxlength="30" placeholder="预设名称" aria-label="预设名称"><button id="add">另存为预设</button><select aria-label="自定义预设" id="custom"></select><button id="use">使用</button><button id="remove">删除</button></div>
 <div class="row"><button id="restore">恢复本次选用的配色</button><button id="undo">取回上次保存前的设置</button></div>
 <div class="row"><button id="export">导出当前配色</button><button id="import">导入 JSON</button><input type="file" id="file" accept=".json" hidden></div></details>
 <div id="warn"></div><div id="error" role="alert"></div>
 <footer><span id="msg" role="status"></span><button id="fix">一键修正</button><button id="cancel">撤销修改</button><button id="save">保存</button></footer></fieldset>`
 root.append(css,view)
 const q=s=>root.querySelector(s)
 const action=(s,fn)=>q(s).onclick=async()=>{q('#error').textContent='';try{await fn()}catch(e){q('#error').textContent=e.message}}
 const fields={}
 for(const [title,items] of groups){
   const details=document.createElement('details');details.open=title===groups[0][0]
   details.innerHTML='<summary>'+title+'</summary><div class="grid"></div>'
   q('#fields').append(details)
   for(const [key,title] of Object.entries(items)){
     const row=document.createElement('div')
     row.className='colorrow';row.innerHTML='<span>'+title+'</span><input type="color"><input type="text" maxlength="7"><button title="恢复基础值或自动跟随">↺</button>'
     const [picker,input,reset]=row.querySelectorAll('input,button')
     picker.setAttribute('aria-label',title);input.setAttribute('aria-label',title+'色值');reset.setAttribute('aria-label','重置'+title)
     picker.dataset.key=key;fields[key]={picker,input}
     picker.oninput=()=>{q('#error').textContent='';api.set(key,picker.value)}
     input.onchange=()=>{
       if(!isHex(input.value)){q('#error').textContent='请输入 #RRGGBB 格式的色值';input.value=picker.value;return}
       q('#error').textContent='';api.set(key,input.value)
     }
     reset.onclick=()=>api.set(key)
     details.lastChild.append(row)
   }
 }
 for(const p of presets){
   const b=document.createElement('button');b.textContent=p.name;b.type='button'
   b.onclick=()=>api.select(p.colors);q('#list').append(b)
 }
 for(const b of root.querySelectorAll('button'))b.type='button'
 for(const k of ['fix','cancel','undo','restore'])action('#'+k,api[k])
 action('#save',api.commit)
 action('#add',()=>{api.add(q('#name').value);q('#name').value=''})
 action('#use',()=>api.select(api.snapshot().draft.saved[q('#custom').selectedIndex].colors))
 action('#remove',()=>api.remove(q('#custom').value))
 action('#export',()=>{
   const a=document.createElement('a')
   a.href=URL.createObjectURL(new Blob([exportColors(api.snapshot().draft.colors)],{type:'application/json'}))
   a.download='Moye.json';root.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),30000)
 })
 action('#import',()=>q('#file').click())
 q('#file').onchange=async e=>{
   const file=e.target.files[0];if(!file)return
   e.target.value=''
   try{if(file.size>65536)throw Error('文件超过 64 KB');api.select(importColors(await file.text()));q('#error').textContent=''}
   catch(err){q('#error').textContent=err.message}
 }
 let saved=''
 const unsubscribe=api.subscribe(({draft,palette,busy,message,dirty,dark,undo})=>{
   const {values,changes}=palette
   q('fieldset').disabled=busy
   for(const [k,{picker,input}] of Object.entries(fields)){
     const val=draft.colors[k]??values[k]
     if(picker.value!==val)picker.value=val
     if(root.activeElement!==input)input.value=val.toUpperCase()
   }
   for(const [i,b] of [...q('#list').children].entries()){
     const p=presets[i].colors
     b.setAttribute('aria-pressed',Object.keys(labels).every(k=>p[k]===draft.colors[k]))
   }
   for(const [k,v] of Object.entries(values))q('.preview').style.setProperty('--'+k,v)
   if(saved!==JSON.stringify(draft.saved)){
     saved=JSON.stringify(draft.saved)
     q('#custom').replaceChildren(...draft.saved.map(p=>new Option(p.name,p.name)))
     q('#custom').selectedIndex=draft.saved.length-1
   }
   q('#use').disabled=q('#remove').disabled=!draft.saved.length
   q('#warn').textContent=changes.length?'预览已保护可读性，请修正后保存。'+changes.map(c=>labels[c.key]+' → '+c.to).join('，'):''
   q('#fix').hidden=!changes.length;q('#save').disabled=!!changes.length||!dirty
   q('#undo').disabled=!undo;q('#cancel').disabled=!dirty
   q('#msg').textContent=message||(dirty?'预览中 · 尚未保存':!dark?'当前为浅色模式':'拖动预览，保存后保留')
 })
 return ()=>{unsubscribe();box.remove()}
}
