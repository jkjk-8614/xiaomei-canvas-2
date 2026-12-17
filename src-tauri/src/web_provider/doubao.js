// Executed only in the dedicated Doubao window. Never read drafts, chats or credentials.
// oxlint-disable-next-line no-unused-vars -- called by WebView2 ExecuteScript via include_str!
function doubaoPage({ kind, step, model, ratio, seconds }) {
  if (location.origin !== 'https://www.doubao.com' || !/^\/chat(?:\/|$)/.test(location.pathname)) return null
  const image = kind === 'image'
  const mode = image ? '图片生成' : '视频生成'
  const prefix = image ? 'Seedream' : 'Seedance'
  const visible = el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden'
  const label = el => (el.innerText || el.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ')
  const outsideChat = el => !el.closest('aside,nav,[contenteditable=true],article,[data-message-id],[data-testid*="message"],[data-testid*="sidebar"]')
  const widgets = '[role=dialog],[role=menu],[role=listbox],[data-popper-placement],[data-radix-popper-content-wrapper],[class*=popover],[class*=quota],[data-testid*=quota]'
  const editor = [...document.querySelectorAll('textarea,[contenteditable=true]')].find(el => visible(el) && el.getBoundingClientRect().top > innerHeight * .4)
  let composer = editor?.parentElement
  while (composer && composer.parentElement && composer.parentElement.getBoundingClientRect().height < innerHeight * .48) composer = composer.parentElement
  const controls = [...document.querySelectorAll('button,[role=button],[role=option],[role=menuitem],span,div,li')]
    .filter(el => el.childElementCount < 9 && outsideChat(el) && !el.querySelector('textarea,[contenteditable=true],input[type=password]') &&
      (!composer || composer.contains(el) || el.closest(widgets) || el.closest('[class*=popup],[class*=dropdown],[class*=tooltip]')) &&
      visible(el) && el.textContent.length < 100)
  const bottom = el => el.getBoundingClientRect().top > innerHeight * .55
  const find = (re, low = false) => controls.find(el => (!low || bottom(el)) && re.test(label(el)))
  const modelButton = find(/^模型\s*Seed(?:ream|ance)\s+\d+\.\d+(?: (?:Fast|Mini|Pro|Flash))?$/i, true)
  const current = modelButton && label(modelButton).replace(/^模型\s*/, '')
  const ratios = /^(自动(?:比例)?|[1-9]\d?:[1-9]\d?)(?:\s*[·•]\s*(?:保留背景|透明背景|\d+s))?$/
  const ratioButton = controls.find(el => bottom(el) && ratios.test(label(el)) && /[·•]/.test(label(el)))
  const row = new RegExp('^(' + prefix + ' \\d+\\.\\d+(?: (?:Pro|Flash|Mini|Fast))?)(?=\\s|升级|$)', 'i')
  const options = new Map()
  const sizes = new Set()
  let quota = null
  for (const el of controls) {
    const text = label(el)
    const match = text.match(row)
    if (match && !text.slice(match[1].length).includes(prefix) && !modelButton?.contains(el) && !el.contains(modelButton) && !/^(模型|图片生成|视频生成)/.test(text)) {
      const name = match[1]
      const previous = options.get(name)
      options.set(name, { name, locked: !!previous?.locked || /升级/.test(text) || el.getAttribute('aria-disabled') === 'true',
        cost: text.match(/(\d+)\s*倍消耗/)?.[1] || previous?.cost || null })
    }
    if (/^(自动(?:比例)?|[1-9]\d?:[1-9]\d?)$/.test(text) && el.closest('[role=dialog],[role=menu],[role=listbox],[data-popper-placement],[data-radix-popper-content-wrapper],[class*=popover]')) sizes.add(text.replace('自动比例','自动'))
    if (current?.startsWith(prefix) && (el.closest('[role=dialog],[role=menu],[class*=popover],[class*=quota],[data-testid*=quota]') || bottom(el))) {
      const amount = text.replace(/\s/g,'').match(/^(?:今日|本月|当前|免费|生成|额度|次数|图片生成|视频生成){0,5}(?:剩余|还可生成|可用)(?:免费|生成|可用|额度|次数){0,4}[:：]?(\d{1,7})(?:\/\d+)?(次|张|条|点|积分|额度)(?:免费|生成|额度|次数){0,3}$/)
      if (amount && !text.includes(image ? '视频' : '图片')) quota = amount[1] + amount[2]
    }
  }
  const click = el => {
    if (!el || el.closest('[disabled],[aria-disabled=true],a,[type=submit],form button:not([type])')) return false
    el.click()
    return true
  }
  if (step === 'scan') {
    const sameMode = current?.startsWith(prefix)
    return { models: sameMode && options.size >= 2 ? [...options.values()] : [], ratios: sameMode && sizes.size >= 2 ? [...sizes] : [], quota, current: sameMode ? current : null }
  }
  if (step === 'mode') {
    if (current?.startsWith(prefix)) return true
    if (current) return false
    return click(controls.find(el => bottom(el) && label(el) === mode))
  }
  if (!current?.startsWith(prefix)) return false
  if (step === 'models') return current === model || click(modelButton)
  if (step === 'choose') {
    if (current === model) return true
    const option = options.get(model)
    if (!option || option.locked) return false
    return click(controls.find(el => label(el) === model && !modelButton.contains(el)))
  }
  if (current !== model || !ratioButton) return false
  if (step === 'sizes') return click(ratioButton)
  if (step === 'ratio') {
    const choices = controls.filter(el => /^(自动(?:比例)?|[1-9]\d?:[1-9]\d?)$/.test(label(el)) && !ratioButton.contains(el))
    if (choices.length < 3) return false
    return click(choices.find(el => label(el).replace('自动比例','自动') === ratio))
  }
  if (step === 'duration' && !image) {
    const sliders = [...document.querySelectorAll('input[type=range],[role=slider]')].filter(el => visible(el) && outsideChat(el))
    if (sliders.length !== 1) return false
    const slider = sliders[0]
    const native = slider instanceof HTMLInputElement
    const min = Number(native ? slider.min : slider.getAttribute('aria-valuemin'))
    const max = Number(native ? slider.max : slider.getAttribute('aria-valuemax'))
    if (min !== 4 || max !== 15 || seconds < min || seconds > max) return false
    if (native) {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(slider, String(seconds))
      for (const type of ['input','change']) slider.dispatchEvent(new Event(type,{bubbles:true}))
    } else {
      const delta = seconds - Number(slider.getAttribute('aria-valuenow'))
      if (Math.abs(delta) > 11) return false
      for (let i=0;i<Math.abs(delta);i++) slider.dispatchEvent(new KeyboardEvent('keydown',{key:delta>0?'ArrowRight':'ArrowLeft',bubbles:true}))
    }
    return true
  }
  if (step === 'verify') {
    const text = label(ratioButton)
    return text.match(ratios)?.[1].replace('自动比例','自动') === ratio && (image || Number(text.match(/(\d+)s$/)?.[1]) === seconds)
  }
  return false
}
