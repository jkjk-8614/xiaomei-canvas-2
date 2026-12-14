// Private stdin/stdout protocol used by google_flow.rs. No browser credentials leave the profile.
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { spawn } = require('node:child_process')
const { createInterface } = require('node:readline')
const bundled = path.join(__dirname, 'playwright-core')
const { chromium } = require(fs.existsSync(bundled) ? bundled : 'playwright-core')
const home = 'https://flow.google.com/'
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))

// Official Playwright Extension supported by the bundled playwright-core.
const extensionId = 'mmlmfjhmonkocbjadbfplnigmagldckm'
const storeUrl = 'https://chromewebstore.google.com/detail/playwright-extension/' + extensionId

function activeProfile(root) {
  try {
    const name = JSON.parse(fs.readFileSync(path.join(root, 'Local State'), 'utf8')).profile?.last_used
    if (typeof name === 'string' && /^Profile \d+$/.test(name)) return name
  } catch { /* A new browser defaults to the first profile. */ }
  return 'Default'
}

function extensionInstalled(target) {
  const folder = path.join(target.root, target.profile, 'Extensions', extensionId)
  try {
    return fs.readdirSync(folder).some(version =>
      fs.existsSync(path.join(folder, version, 'manifest.json')))
  } catch {
    return false
  }
}

async function openBrowser(exe, args) {
  const child = spawn(exe, args, { detached: true, stdio: 'ignore', windowsHide: true })
  await new Promise((resolve, reject) => child.once('spawn', resolve).once('error', reject))
  child.unref()
}

async function openStore(target, open = openBrowser) {
  if (!target.shared) throw Error('独立窗口无需安装扩展')
  await open(target.exe, ['--profile-directory=' + target.profile, storeUrl])
}

async function ensureExtension(target, open = openBrowser, wait = pause) {
  if (extensionInstalled(target)) return
  await openStore(target, open)
  for (let attempt = 0; attempt < 120; attempt++) {
    await wait(1000)
    if (extensionInstalled(target)) {
      await wait(1200)
      return
    }
  }
  throw Error('未检测到 Playwright Extension。请在打开的商店页确认添加扩展，再重新生成。')
}

function browser(channel) {
  const edge = channel === 'msedge'
  const shared = channel === 'chrome' || edge
  const name = edge ? 'Microsoft Edge' : 'Google Chrome'
  const product = edge ? 'Microsoft/Edge' : 'Google/Chrome'
  const installed = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA]
    .filter(Boolean).map(dir => path.join(dir, product, 'Application', edge ? 'msedge.exe' : 'chrome.exe'))
  // Login in system mode is handled by the OS. A shared session only needs
  // to verify the registered browser exists, even outside standard install paths.
  const exe = (shared && process.env.XIAOMEI_FLOW_HANDLER) || installed.find(file => fs.existsSync(file)) || (!shared && chromium.executablePath())
  if (!exe || !fs.existsSync(exe)) throw Error('找不到 ' + name + '，请在设置中选择已安装的浏览器')
  if (shared) {
    const root = path.join(process.env.LOCALAPPDATA, product, 'User Data')
    return { exe, shared, channel, browser: name, root, profile: activeProfile(root) }
  }
  return { exe, shared, browser: installed.includes(exe) ? '独立 Chrome' : 'Chrome for Testing' }
}

function loginArgs(shared, profile) {
  return shared ? [home] : ['--user-data-dir=' + profile, '--no-first-run', '--no-default-browser-check', home]
}

// Only reuse a live connection authorized for this exact browser and profile.
let session
let idleTimer
const idleMs = 15 * 60 * 1000

async function disconnect() {
  clearTimeout(idleTimer)
  const previous = session
  session = undefined
  if (!previous) return
  if (previous.completed && reusablePage(previous)) await previous.page.close().catch(() => {})
  await previous.connection.close().catch(() => {})
}

function reusablePage({ page, lastUrl }) {
  return page && !page.isClosed() && page.url() === lastUrl &&
    (lastUrl === 'about:blank' || lastUrl.startsWith(home))
}

async function taskPage(active) {
  if (reusablePage(active)) return active.page
  const context = active.connection.contexts()[0]
  if (!context) throw Error('未获得浏览器窗口，请在普通窗口中打开 Flow')
  // Only consider the extension's initial blank tab once. Never search other tabs for projects.
  if (!active.page) {
    const pages = context.pages()
    const first = pages[0]
    if (pages.length === 1 && first.url() === 'about:blank' &&
        await first.evaluate(() => !document.title && !document.body?.hasChildNodes()).catch(() => false) &&
        !first.isClosed() && first.url() === 'about:blank') return first
  }
  return context.newPage()
}

function connectionError(error) {
  const reason = String(error?.message || '')
  if (/timed? ?out|timeout/i.test(reason)) return Error('等待扩展连接授权超时，请在浏览器中确认连接。')
  if (/denied|rejected|declined|cancelled|canceled/i.test(reason)) return Error('扩展连接授权已取消，未向 Flow 提交任务。')
  if (/version|protocol|update/i.test(reason)) return Error('Playwright 扩展版本不兼容，请在浏览器扩展管理中更新。')
  if (/not found|not installed/i.test(reason)) return Error('当前浏览器个人资料中未找到 Playwright Extension。')
  return Error('扩展连接中断，请检查扩展是否启用，授权页是否被关闭。')
}

async function sharedTask(target, job, connect = chromium.connectOverCDP.bind(chromium), open = openBrowser, wait = pause, perform = generate) {
  clearTimeout(idleTimer)
  const key = JSON.stringify([target.channel, target.exe, target.root, target.profile])
  if (session && (session.key !== key || !session.connection.isConnected())) await disconnect()
  if (!session) {
    await ensureExtension(target, open, wait)
    const endpoint = new URL('extension://' + target.channel + '/' + encodeURIComponent(target.profile))
    endpoint.searchParams.set('executablePath', target.exe)
    const connection = await connect(endpoint.href, {
      noDefaults: true, isLocal: true, timeout: 90000,
      headers: {
        'x-playwright-extension-client-name': 'Xiaomei Canvas - Google Flow',
        'x-playwright-extension-tab-group': 'false',
      },
    }).catch(error => { throw connectionError(error) })
    session = { key, connection }
  }
  const active = session
  active.completed = false
  let page
  try {
    page = await taskPage(active)
    active.page = page
    const result = await perform(page, job, true)
    active.completed = true
    return result
  } catch (error) {
    if (!active.connection.isConnected()) throw Error('扩展连接已断开，请先检查 Flow 项目是否已提交，再决定是否重试。')
    throw error
  } finally {
    if (page) active.lastUrl = page.url()
    idleTimer = setTimeout(disconnect, idleMs)
    idleTimer.unref()
  }
}

function control(page, name) {
  return ['button', 'tab', 'option', 'radio', 'menuitem', 'menuitemradio', 'switch']
    .map(role => page.getByRole(role, { name }))
    .reduce((a, b) => a.or(b)).or(page.getByText(name)).filter({ visible: true }).first()
}

async function click(page, name, label) {
  await control(page, name).click({ timeout: 8000 }).catch(() => {
    throw Error('未找到 Flow 的「' + label + '」，请检查网页语言、账号权限或页面变化')
  })
}

async function configure(page, job) {
  const agent = page.getByRole('switch', { name: /Flow Agent|Flow 智能体/i })
    .or(page.getByRole('button', { name: /Flow Agent|Flow 智能体/i })).first()
  if (await agent.isVisible() && await agent.evaluate(el =>
    el.matches('[aria-checked=true],[aria-pressed=true],[data-state=checked]') || /\bON\b|已开启/i.test(el.innerText))) {
    await agent.click()
  }
  await click(page, /Settings trigger|Generation settings|设置触发器|生成设置|生成参数|(?:视频|图片|Video|Image|Omni|Nano Banana|Veo).*[x×]\s*[1-4]/i, '生成设置')
  const tab = job.video ? /^(?:videocam\s*)?(?:Video|视频)$/i : /^(?:image\s*)?(?:Image|图片|图像)$/i
  const tabs = page.getByRole('tab', { name: tab }).or(page.getByRole('button', { name: tab }))
  if (await tabs.count()) await tabs.last().click()
  else await click(page, tab, job.video ? '视频模式' : '图片模式')
  if (job.video) {
    if (job.mode === 'frames') await click(page, /^(?:Frames?|帧|首尾帧)$/i, '帧')
    else await click(page, /^(?:Ingredients|素材)$/i, '素材')
  }
  // Flow decorates selected values with emoji, Material icons, and translated labels.
  const family = job.video ? /Omni|Veo/i : /Nano\s*Banana/i
  const model = new RegExp('(?:^|[^a-z0-9])' + job.model.replaceAll('.', '\\.').replaceAll(' ', '\\s*') + '(?![a-z0-9.])', 'i')
  const picker = page.locator('button:visible,[role="combobox"]:visible,[aria-haspopup="listbox"]:visible')
    .filter({ hasText: family }).filter({ hasNotText: /[x×]\s*[1-4]/i })
    .or(page.getByRole('button', { name: /Select model family|选择模型系列|选择模型$/i })).last()
  const trigger = page.getByRole('button', { name: family }).filter({ hasText: /[x×]\s*[1-4]/i }).first()
  const selected = await picker.isVisible() ? await picker.innerText() :
    await trigger.isVisible() ? await trigger.innerText() : ''
  if (!model.test(selected)) {
    if (await picker.isVisible()) await picker.click()
    const option = page.locator('[role=option]:visible,[role=menuitem]:visible,[role=menuitemradio]:visible')
      .filter({ hasText: model }).last()
    if (await option.isVisible()) await option.click()
    else await click(page, model, job.model)
  }

  const ratio = new RegExp('(?:^|[^0-9:])' + job.ratio.replace(':', '\\s*:\\s*') + '(?![0-9:])')
  const ratioPicker = page.locator('button:visible,[role="combobox"]:visible,[aria-haspopup="listbox"]:visible')
    .filter({ hasText: /\d+\s*:\s*\d+/ }).filter({ hasNotText: /[x×]\s*[1-4]/i })
  if (!job.video && await ratioPicker.count() === 1) {
    const current = ratioPicker.first()
    if (!ratio.test(await current.innerText())) {
      await current.click()
      await click(page, ratio, job.ratio)
    }
  } else {
    if (!await control(page, ratio).isVisible()) await click(page, /Select aspect ratio|选择宽高比|选择比例|画面比例|^\d+:\d+$/i, '比例菜单')
    await click(page, ratio, job.ratio)
  }
  if (job.video) {
    await click(page, new RegExp('^' + job.resolution + '(?:\\s|$)', 'i'), job.resolution)
    const slider = page.getByRole('slider').filter({ visible: true }).last()
    await slider.waitFor().catch(() => { throw Error('未找到 Flow 视频时长滑块，未提交生成') })
    // Flow's 0–12 slider represents 3–15 seconds. Read the displayed seconds
    // to also support sliders that already use seconds as their value.
    const read = () => slider.evaluate(el => {
      const label = el.closest('flow-duration-slider')?.innerText ?? ''
      const seconds = label.match(/(\d+)\s*(?:秒|s\b|seconds?\b)/i)
      if (seconds) return Number(seconds[1])
      const value = Number(el.getAttribute('aria-valuenow') ?? el.value)
      return el.min === '0' && el.max === '12' ? value + 3 : value
    })
    for (let step = 0; step < 16; step++) {
      const current = await read()
      if (current === job.duration || !Number.isFinite(current)) break
      await slider.press(current < job.duration ? 'ArrowRight' : 'ArrowLeft')
      for (let retry = 0; retry < 10 && await read() === current; retry++) await pause(50)
      if (await read() === current) break
    }
    if (await read() !== job.duration) throw Error('Flow 当前模型不支持所选时长，请调整后重试')
  }
  const count = new RegExp('^[x×]\\s*' + job.count + '$', 'i')
  const countButton = page.getByRole('button', { name: count }).or(page.getByRole('radio', { name: count }))
  if (await countButton.count()) await countButton.last().click()
  else await click(page, count, '生成数量')
  await page.keyboard.press('Escape')
}

async function attach(page, file, project, slot, shared = false) {
  const initial = await page.locator('img:visible,video:visible,audio:visible').count()
  const prompt = page.locator('flow-base-prompt-box:visible').last()
  const scoped = await prompt.isVisible()
  const chips = prompt.locator('flow-ingredient-chip:visible')
  const attached = scoped ? await chips.count() : 0
  const filename = shared && scoped ? 'flow-' + randomUUID() + path.extname(file) : path.basename(file)
  async function openIngredients() {
    // The first "add" icon opens the project library, not the prompt.
    const add = page.getByRole('button', { name: /Add ingredients to the prompt box|Add to prompt|添加到提示词|向提示框添加|添加素材/i }).first()
    if (await add.isVisible()) await add.click()
    else await click(page.locator('flow-base-prompt-box'), /^add$|^添加$/i, '添加素材')
  }
  if (slot === 0) await click(page, /^(?:Start|Start frame|起始帧|首帧|开始)$/i, '首帧')
  else if (slot === 1) await click(page, /^(?:End|End frame|结束帧|尾帧|结束)$/i, '尾帧')
  else await openIngredients()
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser', { timeout: 12000 }).catch(() => { throw Error('Flow 未打开素材选择窗口，未提交生成') }),
    click(page, /^(?:upload\s*)?(Upload media|Upload|上传媒体|上传)$/i, '上传媒体'),
  ])
  if (page.url().split(/[?#]/)[0] !== project) throw Error('项目已切换，已停止上传')
  if (shared) {
    const mime = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
      mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', wav: 'audio/wav', mp3: 'audio/mpeg', m4a: 'audio/mp4' }
    const mimeType = mime[path.extname(file).slice(1).toLowerCase()]
    if (!mimeType) throw Error('Flow 不支持该素材格式，未提交生成')
    if ((await fs.promises.stat(file)).size >= 50 * 1024 * 1024) {
      throw Error('浏览器扩展上传的单个素材须小于 50 MB，请压缩素材或使用独立 Chrome 窗口，未提交生成')
    }
    const buffer = await fs.promises.readFile(file)
    if (page.url().split(/[?#]/)[0] !== project) throw Error('项目已切换，已停止上传')
    await chooser.setFiles({ name: filename, mimeType, buffer })
      .catch(() => { throw Error('Flow 未能接收素材文件，未提交生成') })
  } else await chooser.setFiles(file)
  if (scoped && slot === undefined) {
    // Uploading adds a library entry. Some Flow versions require explicitly
    // selecting that entry before the prompt contains the new ingredient.
    const chip = chips.nth(attached)
    const entry = page.getByRole('option').filter({ has: page.getByText(filename, { exact: true }) }).first()
      .filter({ hasNotText: /正在上传|上传中|Uploading/i })
    // Pending entries show an image icon before the thumbnail is ready.
    const option = /\.(png|jpe?g|webp)$/i.test(file)
      ? entry.filter({ has: page.locator('img:visible') }) : entry
    const ready = chip.or(option).first()
    if (!await ready.waitFor({ timeout: 15000 }).then(() => true, () => false)
      && await entry.isVisible() && !await chip.isVisible()) {
      // Reopen a stale picker without uploading the same reference again.
      if (page.url().split(/[?#]/)[0] !== project) throw Error('项目已切换，已停止添加素材')
      await page.keyboard.press('Escape')
      if (await entry.waitFor({ state: 'hidden', timeout: 2000 }).then(() => true, () => false)
        && !await chip.isVisible()) await openIngredients()
    }
    // Flow can stay at 99% for over a minute while processing a large PNG.
    await ready.waitFor({ timeout: 165000 }).catch(() => {
      throw Error('未找到上传的 Flow 素材，未提交生成')
    })
    if (!await chip.isVisible()) {
      if (page.url().split(/[?#]/)[0] !== project) throw Error('项目已切换，已停止添加素材')
      await option.click().catch(() => { throw Error('无法将上传的素材添加到提示框，未提交生成') })
      if (!await chip.waitFor({ timeout: 4000 }).then(() => true, () => false)
        && await option.isVisible() && page.url().split(/[?#]/)[0] === project) await option.click()
    }
    await chip.waitFor({ timeout: 30000 }).catch(() => { throw Error('Flow 提示框中未出现参考素材，未提交生成') })
    return
  }
  await page.waitForFunction(count => [...document.querySelectorAll('img,video,audio')].filter(img =>
    (img.tagName !== 'IMG' || (img.complete && img.naturalWidth)) && img.getClientRects().length).length > count,
  initial, { timeout: 60000 }).catch(() => { throw Error('未确认参考图上传成功，请检查 Flow 上传提示') })
  await page.locator('[role=progressbar]:visible').first().waitFor({ state: 'hidden', timeout: 60000 })
}

async function saveOriginal(download, out, video = false) {
  const base = path.join(out, 'flow-' + randomUUID())
  const temp = base + '.part'
  try {
    await download.saveAs(temp)
    const header = Buffer.alloc(12)
    const fd = fs.openSync(temp, 'r')
    try { fs.readSync(fd, header) } finally { fs.closeSync(fd) }
    const ext = video ? (header.toString('ascii', 4, 8) === 'ftyp' ? '.mp4' : '')
      : header.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' ? '.png'
      : header.subarray(0, 3).toString('hex') === 'ffd8ff' ? '.jpg'
      : header.toString('ascii', 0, 4) === 'RIFF' && header.toString('ascii', 8) === 'WEBP' ? '.webp' : ''
    if (!ext) throw Error(video ? 'Flow 未返回 MP4 视频' : 'Flow 下载内容不是支持的图片')
    fs.renameSync(temp, base + ext)
    return base + ext
  } finally {
    fs.rmSync(temp, { force: true })
  }
}

// The Playwright extension only grants access to the task tab. Capture the
// original download link there, including detached links clicked by Flow.
async function tabDownload(page, out, trigger, video = false) {
  const capture = await page.evaluateHandle(() => {
    const controller = new AbortController()
    const createURL = URL.createObjectURL
    const blobs = new Map()
    function remember(blob) {
      const url = createURL.call(URL, blob)
      if (blob instanceof Blob) blobs.set(url, blob)
      return url
    }
    const proto = HTMLAnchorElement.prototype
    const previous = Object.getOwnPropertyDescriptor(proto, 'click')
    const click = proto.click
    const state = {
      blob: null, failed: false,
      dispose() {
        controller.abort()
        if (URL.createObjectURL === remember) URL.createObjectURL = createURL
        blobs.clear()
        document.removeEventListener('click', onClick, true)
        if (proto.click === detachedClick) {
          if (previous) Object.defineProperty(proto, 'click', previous)
          else delete proto.click
        }
      },
    }
    let started = false
    function take(link) {
      if (started || !link?.hasAttribute('download') || !/^(blob|data|https):$/.test(link.protocol)) return false
      started = true
      if (blobs.has(link.href)) {
        state.blob = blobs.get(link.href)
        return true
      }
      // Start reading synchronously before the site revokes the blob URL.
      fetch(link.href, { signal: controller.signal }).then(response => {
        if (!response.ok) throw Error()
        return response.blob()
      }).then(blob => { state.blob = blob }, () => { state.failed = true })
      return true
    }
    function onClick(event) {
      if (take(event.target.closest?.('a[download]'))) event.preventDefault()
    }
    function detachedClick() {
      if (this.isConnected || !take(this)) return click.call(this)
    }
    document.addEventListener('click', onClick, true)
    URL.createObjectURL = remember
    proto.click = detachedClick
    return state
  })
  let stage = '未能点击原文件下载选项'
  try {
    await trigger()
    stage = '等待原文件返回超时'
    // Background tabs can suspend requestAnimationFrame while Canvas has focus.
    await page.waitForFunction(state => !!state.blob || state.failed, capture, { timeout: 180000, polling: 200 })
    stage = '无法读取下载链接'
    const size = await capture.evaluate(state => state.blob?.size)
    if (!size) throw Error()
    stage = '无法写入本地文件或文件格式不受支持'
    return await saveOriginal({ async saveAs(temp) {
      // Bound each transfer so large videos never become one protocol message.
      for (let offset = 0; offset < size; offset += 524288) {
        const chunk = await capture.evaluate((state, start) => new Promise((resolve, reject) => {
          const reader = new FileReader()
          reader.onload = () => resolve(reader.result.split(',')[1])
          reader.onerror = () => reject(reader.error)
          reader.readAsDataURL(state.blob.slice(start, start + 524288))
        }), offset)
        fs.appendFileSync(temp, Buffer.from(chunk, 'base64'))
      }
    } }, out, video)
  } catch {
    throw Error(`Flow 已提交生成，${stage}。请在 Flow 项目中查看并下载结果，避免重复生成。`)
  } finally {
    await capture.evaluate(state => state.dispose()).catch(() => {})
    await capture.dispose().catch(() => {})
  }
}

async function downloadCard(page, card, out, shared, video) {
  await card.hover()
  const more = card.getByRole('button', { name: /More options|更多选项|更多操作|more_vert/i }).first()
  const menu = await more.isVisible()
  const downloadName = /^(?:download\s*)?(Download(?: media)?|下载(?:媒体)?)$/i
  const menuItem = page.getByRole('menuitem', { name: downloadName }).first()
  const openDownload = async () => {
    if (menu) await more.click()
    const item = menu && await menuItem.waitFor({ timeout: 2500 }).then(() => true, () => false)
      ? menuItem : control(menu ? page : card, downloadName)
    const originalName = /Original size|Original resolution|^Original$|原始尺寸|原始大小|原始分辨率|原图|原视频/i
    if (await item.getAttribute('aria-haspopup', { timeout: 3000 }) === 'menu') {
      const original = page.getByRole('menuitem', { name: originalName }).filter({ visible: true }).first()
      // Moving the pointer across a cascading menu can dismiss it. Open it
      // with the keyboard and activate the visible original in place.
      if (!await original.isVisible()) await item.press('ArrowRight')
      if (!await original.waitFor({ timeout: 1500 }).then(() => true, () => false)) {
        await item.hover()
        if (!await original.waitFor({ timeout: 4000 }).then(() => true, () => false)
          && await item.getAttribute('aria-expanded') !== 'true') await item.evaluate(el => el.click())
      }
      await original.waitFor({ timeout: 5000 })
      return () => original.evaluate(el => el.click(), undefined, { timeout: 3000 })
    }
    return async () => {
      await item.hover()
      const original = control(page, originalName)
      if (!await original.waitFor({ timeout: 1000 }).then(() => true, () => false)) await item.click()
      if (await original.waitFor({ timeout: 1200 }).then(() => true, () => false)) await original.click()
    }
  }
  const trigger = async () => {
    // Only retry opening the menu, never replay a download or generation.
    const activate = await openDownload().catch(async error => {
      if (!menu || !await card.isVisible()) throw error
      await page.keyboard.press('Escape')
      if (await menuItem.isVisible()) await page.keyboard.press('Escape')
      await card.hover()
      return openDownload()
    })
    await activate()
  }
  if (shared) {
    const file = await tabDownload(page, out, trigger, video)
    await page.keyboard.press('Escape')
    return file
  }
  const pending = page.waitForEvent('download', { timeout: 60000 }).catch(() => null)
  await trigger()
  const file = await pending
  if (!file) throw Error('未收到 Flow 下载文件，请在项目中检查下载')
  await page.keyboard.press('Escape')
  return saveOriginal(file, out, video)
}

async function generate(page, job, shared = false) {
  page.setDefaultTimeout(12000)
  await page.goto(home, { waitUntil: 'domcontentloaded', timeout: 45000 })
  const create = control(page, /New project|新建项目|新项目|创建项目/i)
  await create.waitFor({ timeout: 180000 }).catch(() => {
    throw Error('请在所选浏览器完成 Flow 登录和验证，确认已进入项目首页后重试')
  })
  if (new URL(page.url()).origin !== new URL(home).origin) throw Error('请返回 Google Flow 首页')
  await create.click()
  await page.waitForURL(/^https:\/\/flow\.google\.com\/(?:[^/]+\/)?project\//, { timeout: 30000 })
  const editor = page.locator('[contenteditable="true"]:visible,textarea:visible').last()
  await editor.waitFor({ timeout: 30000 })
  await configure(page, job)
  const project = page.url().split(/[?#]/)[0]
  function checkProject() {
    if (page.url().split(/[?#]/)[0] !== project) throw Error('任务标签页已切换，已停止提交')
  }
  for (const [index, file] of job.refs.entries()) {
    checkProject()
    await attach(page, file, project, job.mode === 'frames' ? index : undefined, shared)
  }
  checkProject()
  await editor.click()
  await page.keyboard.insertText(job.prompt)
  const selector = job.video ? 'video:visible' : 'img:visible'
  const media = page.locator(selector)
  const sources = () => media.evaluateAll(items => items.map(i =>
    i.getAttribute('poster') || i.currentSrc || i.src || i.querySelector('source')?.src))
  const before = new Set(await sources())
  const start = control(page, /Start generation|开始生成|^生成$|^arrow_forward$/i)
  await start.waitFor({ timeout: 30000 })
  if (new URL(page.url()).origin !== new URL(home).origin) throw Error('请完成 Google 登录')
  checkProject()
  await start.click()
  const paths = []
  const deadline = Date.now() + (job.video ? 720000 : 480000)
  while (Date.now() < deadline) {
    await pause(1500)
    if (new URL(page.url()).origin !== new URL(home).origin) continue
    if (await page.getByText(/Generation failed|Daily limit reached|生成失败|已达每日上限/i).first().isVisible()) {
      throw Error('Flow 生成失败或已达上限，请在网页检查项目')
    }
    const urls = await sources()
    for (const [index, url] of urls.entries()) {
      if (!url || before.has(url)) continue
      const img = media.nth(index)
      if (!job.video && !await img.evaluate(i => i.complete && Math.min(i.naturalWidth, i.naturalHeight) >= 200)) continue
      await img.hover()
      const card = img.locator('xpath=ancestor::*[.//button][1]')
      if (!await card.count() || await card.locator(selector).count() > 1) continue
      if (!await card.getByRole('button', { name: /More options|更多选项|更多操作|more_vert|Download|下载/i }).count()) continue
      checkProject()
      paths.push(await downloadCard(page, card, job.out, shared, job.video))
      before.add(url)
      if (paths.length === job.count) return { paths }
      break
    }
  }
  throw Error('等待 Flow 结果超时，请在网页查看项目，避免重复生成')
}

async function main(mode, profile, job) {
  const channel = process.env.XIAOMEI_FLOW_BROWSER || 'isolated'
  const target = browser(channel)
  const { exe, shared, browser: name } = target
  if (mode === 'status') return { browser: name, extensionInstalled: shared ? extensionInstalled(target) : null }
  if (mode === 'install') {
    await openStore(target)
    return { opened: true }
  }
  if (!shared) fs.mkdirSync(profile, { recursive: true })
  if (mode === 'login') {
    await openBrowser(exe, loginArgs(shared, profile))
    return { opened: true }
  }
  if (mode !== 'generate') throw Error('未知 Flow 操作')
  fs.mkdirSync(job.out, { recursive: true })
  const accepted = job.video && job.mode === 'ingredients'
    ? /\.(png|jpe?g|webp|mp4|mov|webm|wav|mp3|m4a)$/i : /\.(png|jpe?g|webp)$/i
  for (const file of job.refs) {
    if (!fs.existsSync(file) || !path.isAbsolute(file) || !accepted.test(file) || !fs.statSync(file).isFile()) {
      throw Error('请检查本地素材是否存在，帧模式仅支持 PNG、JPEG 或 WebP 图片')
    }
  }
  if (shared) return sharedTask(target, job)
  context = await chromium.launchPersistentContext(profile, {
    executablePath: exe, headless: false, acceptDownloads: true, locale: 'en-US', viewport: null,
  }).catch(() => { throw Error('无法启动 Flow，请关闭专用登录窗口后重试') })
  try {
    return await generate(context.pages()[0] || await context.newPage(), job)
  } finally {
    await context.close()
  }
}

let context
if (require.main === module) {
  const input = createInterface({ input: process.stdin })
  const persistent = process.argv[2] === 'generate' && process.env.XIAOMEI_FLOW_SESSION === '1'
  let running = false
  let stopping = false
  const finish = result => {
    if (stopping) return
    running = false
    process.stdout.write(JSON.stringify(result) + '\n', () => {
      if (!persistent) process.exit(0)
    })
  }
  const stop = async () => {
    if (stopping) return
    stopping = true
    await context?.close().catch(() => {})
    await disconnect()
    process.exit(0)
  }
  input.on('close', stop)
  input.on('line', line => {
    if (line === 'cancel' || running) return void stop()
    running = true
    main(process.argv[2], process.argv[3], JSON.parse(line)).then(finish,
      error => finish({ error: error.name === 'TimeoutError' || error.message.length > 180
        ? 'Flow 网页操作超时或页面已变化，请检查登录、验证和项目状态' : error.message }))
  })
}
module.exports = { activeProfile, extensionInstalled, openStore, configure, generate, attach, saveOriginal, sharedTask, disconnect, loginArgs, tabDownload, downloadCard }
