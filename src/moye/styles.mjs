/** Static selectors only. The caller supplies validated, derived palette values. */
export function inkStyles(){
 const r='html[data-moye=on]',s=r+' :is(body,#root) :is(*,#moye-scope)'
 const vars=o=>Object.entries(o).map(([k,v])=>'--'+k+':var(--ink-'+v+')!important').join(';')
 const button=':is(button,[role=button],[role=tab],[role=menuitem],input[type=submit],input[type=button])'
 const off=':is(:disabled,[aria-disabled=true],[data-state=disabled],[data-disabled]:not([data-disabled=false]),.is-disabled,.disabled,[aria-disabled=true] *)'
 const special=':is(.danger,.is-danger,.is-stop,[data-variant=danger],[data-variant=destructive],[data-xm-kind=danger],[data-ink-action=danger])'
 const regular=s+':is([data-ink-action=normal],.btn,.footer-action,.top-pill-btn,.canvas-vb-gear-btn,.am-icon-sq-btn,.history-icon-act)'
 const primary=s+':is([data-ink-action=primary],[data-xm-main],.btn.primary,.btn.dark-run,.api-button-primary,.primary,.canvas-operation-run,.composer-go-btn,.canvas-vb-run-btn,.canvas-reverse-run-btn,.ds-send:not(.stop),.retouch-save-btn,.canvas-compression-submit,.canvas-long-primary,.canvas-batch-primary-run,.canvas-vb-recovery-primary,.workspace-primary,.smart-edit-submit,.cxm-primary-btn,.cxm-send-btn,.commerce-plan-submit,button[type=submit])'
 const selected=s+':is([data-ink-action=selected],[role=option][aria-selected=true],[role=tab][aria-selected=true],.asset-primary-tab.active,.am-sub-bucket-btn.active,.am-tree-badge.is-active,.segmented button.active,.mode-toggle button.active,.canvas-vb-dim-btn[aria-pressed=true]:not(.is-limited),.canvas-node-choices button[aria-pressed=true])'
 const allowed=':not('+off+'):not('+special+'):not([data-ink-own],[data-color],[data-swatch],[data-skin],[data-xm-graphic],:has(img,video,canvas))'
 const disabled=s+button+off+':not([role=switch],[role=checkbox],[role=radio],[role=slider],[data-ink-own],[data-color],[data-skin],[data-accent],[data-xm-graphic],[data-swatch],[data-ink-own],.gs-switch,.am-card-star,.node-close,.canvas-output-add,.canvas-uploaded-preview-btn,.history-visual-media,.canvas-uploaded-preview-button,.prompt-group-pin-btn,:has(img,video,canvas))'
 const paint=(target,bg,fg)=>`
 ${target}{--xm-state-bg:var(--ink-${bg})!important;--xm-state-fg:var(--ink-${fg})!important;--xm-off-fg:var(--ink-${fg})!important;
 background-color:var(--ink-${bg})!important;color:var(--ink-${fg})!important;-webkit-text-fill-color:currentColor!important}
 ${target} :is(svg,span,small,strong):not([data-xm-island],[data-xm-island] *,[data-ink-own],[data-ink-own] *,[class*=badge],[class*=dot],[class*=swatch],[style*=background],.pill,.research-mark,.api-platform-icon,.api-platform-icon *){color:var(--ink-${fg})!important}`
 const node=s+':is(.nx-node,[data-ink-node])'
 const status={running:['running','running'],succeeded:['success','done'],failed:['error','error'],warning:['warning','warning']}
 return `
 ${r}{--c-accent-soft:var(--ink-accentSoft)!important;--c-accent-line:var(--ink-accentLine)!important;--xm-focus:var(--ink-link)!important;color-scheme:dark; background-color:var(--ink-bg);color:var(--ink-text);
 ${vars({'c-bg':'bg','c-text':'text','c-panel':'panel','c-card':'node','c-muted':'muted','c-faint':'faint','c-soft':'disabled','c-soft-2':'soft2','c-grid':'grid','canvas-grid-color':'grid','c-line':'line','c-line-strong':'strong','c-accent':'accent','ui-accent':'accent','c-on-accent':'onAccent','c-danger':'error','c-warning-text':'warning'})}}
 ${r} .shell{${vars({'desktop-panel':'panel','desktop-bg':'bg','desktop-fg':'text','desktop-muted':'muted','desktop-icon':'desktopIcon','side-text':'sideText','desktop-neutral':'disabled','desktop-line':'line','desktop-accent':'accent','side-bg':'sidebar'})}}
 ${s}:is(.sidebar-light,[data-ink-surface=sidebar]){background-color:var(--ink-sidebar)!important;color:var(--ink-text)}
 ${s}:is(.card,.paint-composer,[data-ink-surface=panel]){background-color:var(--ink-panel)!important;color:var(--ink-text)}
 ${s}:is(.canvas-stage-full,.canvas-fullscreen,[data-ink-surface=canvas]){background-color:var(--ink-bg)!important;--canvas-grid-color:var(--ink-grid)!important}
 ${s}:is(dialog,[role=dialog],[aria-modal=true],[popover],[role=menu],[role=listbox],[data-xm-surface=popup],[data-ink-surface=popup],.canvas-vb-settings-popover,.canvas-reverse-settings-popover):not(.appearance-dialog){background-color:var(--ink-popup)!important;color:var(--ink-text)!important;--gs-surface:var(--ink-popup)!important}
 ${s}:is(select,textarea,[role=combobox],input:not([type]),input:is([type=text],[type=search],[type=password],[type=number],[type=email],[type=url]),[data-ink-surface=field]):not([data-color],[data-swatch]){color-scheme:dark;background-color:var(--ink-field)!important;color:var(--ink-text)!important;caret-color:var(--ink-text)}
 ${s}:is(option,optgroup,[role=option],[role=menuitem]):not([data-color],[data-swatch]){background-color:var(--ink-popup)!important;color:var(--ink-text)!important}
 ${s}:is(input,textarea)::placeholder{color:var(--ink-faint)!important;opacity:1}
 ${s}:is(input,textarea,select):disabled{color:var(--ink-muted)!important}
 ${s}:is([data-ink-label=accent],.canvas-vb-model-badge,.gs-nav-item[aria-current=page],.ds-subtab.active){color:var(--ink-link)!important}
 ${node}:not([style*="background"]){background-color:var(--ink-node)!important;color:var(--ink-text)!important}
 ${node}:not(.is-error,.is-failed,.has-failed,.has-warning,.is-running,.is-comfy-result,[data-chat-status],[data-ink-status]){border-color:var(--ink-border)!important}
 ${r} .react-flow__node.selected .nx-node,${node}:is(.is-selected,[aria-selected=true]){
 outline:2px solid var(--ink-selection)!important;outline-offset:2px}
 ${r} .react-flow__background-pattern.dots,${r} .react-flow__background pattern circle{fill:var(--ink-grid)!important}
 ${r} .react-flow__background pattern path{stroke:var(--ink-grid)!important}
 ${r} .react-flow__edge:not(:hover,.selected) .react-flow__edge-path,${r} [data-ink-edge]{stroke:var(--ink-edge)!important}
 ${r} .react-flow__edge.selected .react-flow__edge-path{stroke:var(--ink-selection)!important}
 ${r} .canvas-stage-full,${node}{--canvas-activity-color:var(--ink-progress)!important;--canvas-activity-line:var(--ink-running)!important;--render-error:var(--ink-error)!important;--comfy-complete:var(--ink-success)!important;--expert-green:var(--ink-done)!important}
 ${Object.entries(status).map(([st,[line,label]])=>`
 ${s}:is([data-chat-status="${st}"],[data-ink-status="${st}"]){border-color:var(--ink-${line})!important}
 ${s}:is([data-chat-status="${st}"],[data-ink-status="${st}"])>.nx-node-header{--chat-status-color:var(--ink-${label})!important}
 ${s}[data-ink-label="${st}"]{color:var(--ink-${label})!important}`).join('')}
 ${node}.is-running{border-color:var(--ink-running)!important}
 ${node}.has-warning{border-color:var(--ink-warning)!important}
 ${node}:is(.is-error,.is-failed,.has-failed){border-color:var(--ink-error)!important}
 ${s}:is(.canvas-comfy-result-done,.expert-run-status[data-status="已完成"]){background-color:color-mix(in srgb,var(--ink-done) 12%,var(--ink-panel))!important}
 ${s}.nx-node.is-comfy-result{border-color:var(--ink-success)!important}
 ${s}:is(.canvas-comfy-result-done,.expert-run-status[data-status="已完成"]){color:var(--ink-done)!important}
 ${s}:is(.canvas-node-error,.error-line,.canvas-log-error){color:var(--ink-error)!important}
 ${s}:is(.is-warn,.canvas-vb-inline-note.is-warn){color:var(--ink-warning)!important}
 ${s}.chat-node-card .node-close:not(:disabled){color:var(--ink-muted)!important;opacity:1!important}
 ${s}.chat-node-card .node-close:hover{color:var(--ink-error)!important}
 ${s}:is([data-ink-action=danger],.is-danger,.danger,[data-variant=danger]):not(${off}){background-color:var(--ink-panel)!important;color:var(--ink-error)!important;border-color:var(--ink-error)!important}
 ${s}:is([data-ink-action=selected],[aria-selected=true],[aria-pressed=true]):hover:not(${off}){outline:2px solid var(--ink-selection);outline-offset:1px}
 ${paint(regular+allowed,'normal','text')}
 ${primary}${allowed},${selected}${allowed}{border-color:var(--ink-buttonLine,revert-layer)!important}
 ${selected}${allowed}{border-color:var(--ink-selectedLine,revert-layer)!important}
 ${paint(primary+allowed,'button','onButton')}
 ${paint(selected+allowed,'selected','onSelected')}
 ${paint(s+':is(option):checked:not(:disabled)','selected','onSelected')}
 ${paint(s+':is([role=option],button,[role=button],[role=tab],[role=menuitem],input[type=submit],input[type=button]):hover'+allowed+':not(.appearance-dialog button:not([data-ink-action]),[role=switch],[data-skin],[data-accent],[data-color],[data-swatch],[data-status],[data-xm-special],[data-xm-preserve],[data-xm-graphic],[data-swatch],[data-ink-own],.gs-switch,.am-card-star,.star-btn,.canvas-nav-net-btn,.xiaomei-mascot-orb,.canvas-selection-corner,.canvas-node-size-grip,.node-close,:has(img,video,canvas))','hover','onHover')}
 ${paint(disabled,'disabled','dim')}
 ${disabled} :is(svg,span:only-child):not([data-ink-own],[data-ink-own] *,[data-xm-island],[data-xm-island] *,[class*=badge],[class*=swatch],[style*=background]){opacity:1!important}
 ${disabled} svg[stroke]:not([stroke=none],[data-ink-own],[data-ink-own] *,[data-xm-island] *){stroke:currentColor!important}
 ${disabled} svg[fill]:not([fill=none],[data-ink-own],[data-ink-own] *,[data-xm-island] *){fill:currentColor!important}
 ${disabled}{opacity:1!important;box-shadow:none!important;cursor:not-allowed!important}
 ${s}:is(button,[role=button]):focus-visible:not(.appearance-dialog *){outline:2px solid var(--ink-selection);outline-offset:2px}
 `
}
