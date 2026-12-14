import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright-core'
import flow from '../src-tauri/flow.cjs'

for (const shared of [false, true]) test(`Flow uploads in order and downloads original images (shared=${shared})`, async t => {
  const out = await mkdtemp(join(tmpdir(), 'flow-test-'))
  t.after(() => rm(out, { recursive: true, force: true }))
  const browser = await chromium.launch({ executablePath: chromium.executablePath() })
  t.after(() => browser.close())
  const page = await browser.newPage()
  const png = await readFile('src-tauri/icons/icon.png')
  const project = 'https://flow.google.com/project/test'
  await page.route('**/*', route => {
    const url = route.request().url()
    if (url.endsWith('.png')) return route.fulfill({ contentType: 'image/png', body: png })
    const body = url === project ? `
      <button>Settings trigger</button><button>Image</button>
      <button onclick="this.nextElementSibling.hidden=false">Nano Banana 2.1</button><button hidden role="option">Nano Banana 3</button><button>16:9</button><button>9:16</button><button>x2</button>
      <button>Add ingredients to the prompt box</button>
      <input type=file hidden onchange="refs.push(this.files[0].name);document.body.appendChild(new Image(24,24)).src='/ref'+refs.length+'.png'">
      <button onclick="document.querySelector('input').click()">Upload media</button>
      <textarea></textarea>
      <button onclick="render()">Start generation</button>
      <div><img width="24" src="/input.png"><button>More options</button></div>
      <script>
        window.refs = []
        window.clicks = []
        document.addEventListener('click', e => clicks.push(e.target.innerText))
        function render() {
          const blob = URL.createObjectURL(new Blob([Uint8Array.from(atob('${png.toString('base64')}'), ch => ch.charCodeAt(0))], {type:'image/png'}))
          for(let i of [1,2]) {
            document.body.insertAdjacentHTML('beforeend','<div><img src="/'+i+'.png"><button onclick="this.nextElementSibling.hidden=false">More options</button><section hidden><button>Download</button><a download href="'+blob+'" onclick="this.parentElement.hidden=true">Original size</a></section></div>')
          }
        }
      </script>` : '<button onclick="location.href=\'/project/test\'">New project</button>'
    return route.fulfill({ contentType: 'text/html; charset=utf-8', body })
  })
  const refs = ['32x32.png', '128x128.png'].map(name => resolve('src-tauri/icons', name))
  const job = { refs, model: 'Nano Banana 3', ratio: '9:16', count: 2, out, prompt: '测试中文' }
  if (shared) page.context().newCDPSession = assert.fail
  const { paths } = await flow.generate(page, job, shared)
  assert.equal(new Set(paths).size, 2)
  for (const file of paths) assert.deepEqual(await readFile(file), png)
  assert.equal(await page.locator('textarea').inputValue(), job.prompt)
  assert.deepEqual(await page.evaluate(() => window.refs), ['32x32.png', '128x128.png'])
  assert.deepEqual(await page.evaluate(() => window.clicks.slice(0, 6)),
    ['Settings trigger', 'Image', 'Nano Banana 2.1', job.model, job.ratio, 'x2'])
  assert.equal(await page.evaluate(() => window.clicks.filter(c => c === 'Start generation').length), 1)
})

test('extension saves detached blob downloads without browser permissions', async t => {
  const out = await mkdtemp(join(tmpdir(), 'flow-blob-'))
  t.after(() => rm(out, { recursive: true, force: true }))
  const browser = await chromium.launch({ executablePath: chromium.executablePath() })
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.context().newCDPSession = assert.fail
  await page.evaluate(() => { window.originalClick = HTMLAnchorElement.prototype.click })
  const download = type => flow.tabDownload(page, out, () => page.evaluate(type => {
    const a = document.createElement('a')
    a.download = 'result'
    a.href = URL.createObjectURL(new Blob([type, new Uint8Array(600000)]))
    a.click()
    URL.revokeObjectURL(a.href)
  }, type), true)
  await assert.rejects(flow.tabDownload(page, out, async () => { throw Error('click failed') }), /未能点击原文件下载选项/)
  await assert.rejects(download('invalid'), /格式不受支持.*Flow 项目.*避免重复生成/)
  const file = await download('0000ftyp')
  assert.deepEqual(await readFile(file), Buffer.concat([Buffer.from('0000ftyp'), Buffer.alloc(600000)]))
  assert.ok(await page.evaluate(() => window.originalClick === HTMLAnchorElement.prototype.click))
})

test('Flow waits for the delayed 2K submenu and saves its blob without fetching it again', async t => {
  const out = await mkdtemp(join(tmpdir(), 'flow-menu-'))
  t.after(() => rm(out, { recursive: true, force: true }))
  const browser = await chromium.launch({ executablePath: chromium.executablePath() })
  t.after(() => browser.close())
  const page = await browser.newPage()
  const jpeg = Buffer.from([255, 216, 255, 1, 2, 3])
  await page.setContent(`
    <div id="card"><button onclick="document.querySelector('section').hidden=false">更多选项</button></div>
    <section hidden><button role="menuitem" aria-haspopup="menu" aria-expanded="true"
      onmouseenter="setTimeout(()=>document.querySelector('aside').hidden=false, 1600)"
      onclick="this.parentElement.hidden=true">download 下载</button>
    <aside hidden><button role="menuitem" onclick="save()">2K 原始大小 (2K)</button>
    <button role="menuitem" onclick="throw Error()">4K 已高清重塑</button></aside></section>
    <script>
      window.fetch = () => Promise.reject(Error())
      window.makeUrl = URL.createObjectURL
      function save() {
        const a = document.createElement('a')
        a.download = 'cat.jpg'
        a.href = URL.createObjectURL(new Blob([new Uint8Array([${[...jpeg]}])]))
        a.click()
        URL.revokeObjectURL(a.href)
      }
    </script>`)
  const file = await flow.downloadCard(page, page.locator('#card'), out, true, false)
  assert.deepEqual(await readFile(file), jpeg)
  assert.ok(await page.evaluate(() => URL.createObjectURL === window.makeUrl))
})

test('Flow rejects a non-image download', async t => {
  const out = await mkdtemp(join(tmpdir(), 'flow-invalid-'))
  t.after(() => rm(out, { recursive: true, force: true }))
  await assert.rejects(flow.saveOriginal({ saveAs: file => writeFile(file, 'Login required') }, out), /图片/)
})

test('personal mode opens Flow without changing profiles and requires approval', async t => {
  assert.deepEqual(flow.loginArgs(true, 'private'), ['https://flow.google.com/'])
  assert.ok(flow.loginArgs(false, 'private').includes('--user-data-dir=private'))
  const root = await mkdtemp(join(tmpdir(), 'flow-extension-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await writeFile(join(root, 'Local State'), JSON.stringify({ profile: { last_used: 'Profile 2' } }))
  const target = { channel: 'msedge', exe: 'test edge.exe', root, profile: flow.activeProfile(root), shared: true }
  assert.equal(target.profile, 'Profile 2')
  const events = []
  const open = async (exe, args) => {
    assert.equal(exe, target.exe)
    assert.deepEqual(args, ['--profile-directory=Profile 2', 'https://chromewebstore.google.com/detail/playwright-extension/mmlmfjhmonkocbjadbfplnigmagldckm'])
    events.push('store')
  }
  const connect = async (url, options) => {
    const endpoint = new URL(url)
    assert.equal(endpoint.protocol, 'extension:')
    assert.equal(endpoint.hostname, 'msedge')
    assert.equal(decodeURIComponent(endpoint.pathname), '/Profile 2')
    assert.equal(endpoint.searchParams.get('executablePath'), target.exe)
    assert.equal(options.headers['x-playwright-extension-token'], undefined)
    events.push('approval')
    throw Error('denied')
  }
  const install = async () => {
    if (flow.extensionInstalled(target)) return
    const dir = join(root, target.profile, 'Extensions', 'mmlmfjhmonkocbjadbfplnigmagldckm', '1.0_0')
    await mkdir(dir, {recursive:true})
    await writeFile(join(dir, 'manifest.json'), '{}')
  }
  assert.equal(flow.extensionInstalled(target), false)
  await assert.rejects(flow.sharedTask(target, {}, connect, open, async () => {}), /未检测到 Playwright/)
  assert.deepEqual(events, ['store'])
  events.length = 0
  await assert.rejects(flow.sharedTask(target, {}, connect, open, install), /连接授权/)
  await assert.rejects(flow.sharedTask(target, {}, connect, open, install), /连接授权/)
  assert.deepEqual(events, ['store','approval','approval'])
  let approvals = 0
  let closed = 0
  const approve = async () => {
    approvals++
    return {
      isConnected: () => true,
      contexts: () => [{ newPage: async () => ({
        url: () => 'https://flow.google.com/project/mock', close: async () => {}
      }) }],
      close: async () => { closed++ }
    }
  }
  const run = perform => flow.sharedTask(target, {}, approve, open, install, perform)
  await assert.rejects(run(async () => { throw Error('模型选择失败') }), /模型选择失败/)
  assert.equal(await run(async () => 1), 1)
  assert.equal(await run(async () => 2), 2)
  assert.equal(approvals, 1)
  await flow.disconnect()
  assert.equal(closed, 1)
  await run(async () => 3)
  assert.equal(approvals, 2)
  await flow.disconnect()
  await assert.rejects(flow.openStore({shared:false}, open), /无需安装/)
  await writeFile(join(root, 'Local State'), JSON.stringify({ profile: { last_used: '../foo' } }))
  assert.equal(flow.activeProfile(root), 'Default')
})

test('attached browser downloads original and preserves other tabs', { timeout: 30000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'flow-personal-'))
  const profile = join(dir, 'test-profile')
  const edge = process.env.FLOW_TEST_EDGE === '1'
  const owner = await chromium.launchPersistentContext(profile, {
    ...(edge ? { channel: 'msedge' } : { executablePath: chromium.executablePath() }),
    headless: true, args: ['--remote-debugging-port=0'],
  })
  t.after(async () => {
    await owner.close()
    await rm(dir, { recursive: true, force: true, maxRetries: 3 })
  })
  const other = owner.pages()[0]
  await other.setContent('<title>Existing document</title>')
  const endpoint = new URL(edge ? 'remote-debugging://msedge' : 'remote-debugging://chrome')
  endpoint.searchParams.set('userDataDir', profile)
  const attached = await chromium.connectOverCDP(endpoint.href, { noDefaults: true, isLocal: true })
  const page = await attached.contexts()[0].newPage()
  const png = await readFile('src-tauri/icons/icon.png')
  await page.setContent('<a download="sample.png" href="data:image/png;base64,' + png.toString('base64') + '">Download</a>')
  const file = await flow.tabDownload(page, dir, () => page.locator('a').click())
  assert.deepEqual(await readFile(file), png)
  await page.close()
  const originalTabs = attached.contexts()[0].pages()
  const target = { shared: true, root: dir, profile: 'mock', channel: 'msedge', exe: 'test.exe' }
  const extension = join(dir, 'mock', 'Extensions', 'mmlmfjhmonkocbjadbfplnigmagldckm', 'test')
  await mkdir(extension, { recursive: true })
  await writeFile(join(extension, 'manifest.json'), '{}')
  let calls = 0
  const connect = async () => { calls++; return attached }
  try {
    for (let i = 0; i < 2; i++) {
      const title = await flow.sharedTask(target, {}, connect, assert.fail, undefined, async tab => {
        await tab.route('https://flow.google.com/**', route => route.fulfill({
          contentType: 'text/html', body: '<title>Job ' + i + '</title>'
        }))
        await tab.goto('https://flow.google.com/project/mock')
        return tab.title()
      })
      assert.equal(title, 'Job ' + i)
      const remaining = attached.contexts()[0].pages()
      assert.equal(remaining.length, originalTabs.length, remaining.map(tab => tab.url()).join(', '))
      assert.ok(originalTabs.every(tab => remaining.includes(tab)))
    }
    assert.equal(calls, 1)
  } finally {
    await flow.disconnect()
  }
  assert.equal(attached.isConnected(), false)
  assert.equal(await other.title(), 'Existing document')
})

test('Flow configures Chinese ratio dropdown, video modes, duration, quality and count', async t => {
  const browser = await chromium.launch({ executablePath: chromium.executablePath() })
  t.after(() => browser.close())
  const page = await browser.newPage()
  const record = '<script>window.clicks=[];document.onclick=e=>clicks.push(e.target.innerText)</script>'
  await page.setContent(record + '<button>生成设置</button><button>图片</button><button>Nano Banana 3</button><button role="combobox" onclick="this.nextElementSibling.hidden=false">4:3</button><button role="option" hidden>8:1 宽横幅</button><button>x1</button>')
  await flow.configure(page, { model: 'Nano Banana 3', ratio: '8:1', count: 1 })
  assert.deepEqual(await page.evaluate(() => window.clicks), ['生成设置', '图片', '4:3', '8:1 宽横幅', 'x1'])
  await page.setContent(record + '<button>🍌 Nano Banana 3 ×4</button><button>图片</button><button>🍌 Nano Banana 3 arrow_drop_down</button><button onclick="this.nextElementSibling.hidden=false">crop_landscape 4:3 arrow_drop_down</button><button hidden role="option">9:16 故事</button><button>x1</button>')
  await flow.configure(page, { model: 'Nano Banana 3', ratio: '9:16', count: 1 })
  assert.deepEqual(await page.evaluate(() => window.clicks), ['🍌 Nano Banana 3 ×4', '图片', 'crop_landscape 4:3 arrow_drop_down', '9:16 故事', 'x1'])
  await page.setContent(record + '<button>生成设置</button><button>图片</button><button>🍌 Nano Banana 3</button><button role="combobox">9:16</button><button>x1</button>')
  await flow.configure(page, { model: 'Nano Banana 3', ratio: '9:16', count: 1 })
  assert.deepEqual(await page.evaluate(() => window.clicks), ['生成设置', '图片', 'x1'])
  for (const mode of ['frames', 'ingredients']) {
    await page.setContent(record + '<button>视频 · 720p · 8 秒 ×4</button><button>视频</button><button>素材</button><button>帧</button><button>16:9</button><button>9:16</button><button>Omni 1.2 Flash</button><button>360p</button><button>720p</button><input type="range" min="3" max="15" value="5"><button>×4</button>')
    const job = { video: true, model: 'Omni 1.2 Flash', mode, ratio: '9:16', resolution: '720P', duration: 8, count: 4 }
    await flow.configure(page, job)
    assert.deepEqual(await page.evaluate(() => window.clicks.slice(1)), ['视频', mode === 'frames' ? '帧' : '素材', '9:16', '720p', '×4'])
    assert.equal(await page.locator('input').inputValue(), '8')
  }
})

test('Flow sends ordered frames once and returns two distinct MP4 paths', { timeout: 35000 }, async t => {
  const out = await mkdtemp(join(tmpdir(), 'flow-video-'))
  const browser = await chromium.launch({ executablePath: chromium.executablePath() })
  t.after(async () => { await browser.close(); await rm(out, {recursive:true, force:true}) })
  const page = await browser.newPage()
  const png = await readFile('src-tauri/icons/32x32.png')
  const project = 'https://flow.google.com/project/frames'
  await page.route('**/*', route => {
    const url = route.request().url()
    if (url.endsWith('.png')) return route.fulfill({ contentType: 'image/png', body: png })
    const body = url === project ? `
      <button>生成设置</button><button>视频</button><button>帧</button>
      <button>Omni 1.2 Flash</button><button>16:9</button><button>360p</button>
      <input type=range min=3 max=15 value=8><button>x2</button>
      <button onclick="slot='start'">首帧</button><button onclick="slot='end'">尾帧</button>
      <input type=file hidden onchange="refs.push(slot+this.files[0].name);document.body.appendChild(new Image(32,32)).src='/'+slot+'.png'">
      <button onclick="document.querySelector('[type=file]').click()">上传媒体</button>
      <textarea></textarea><button onclick="generateVideos()">开始生成</button>
      <script>
        var slot,refs=[],runs=0
        function generateVideos(){
          runs++
          for (const n of [1,2]) {
            const blob=URL.createObjectURL(new Blob([Uint8Array.from([0,0,0,12,102,116,121,112,105,115,111,n])],{type:'video/mp4'}))
            document.body.insertAdjacentHTML('beforeend','<div><video poster="/clip'+n+'.png"></video><button onclick="this.nextElementSibling.hidden=false">更多选项</button><section hidden><button>下载</button><a download="video.mp4" href="'+blob+'" onclick="this.parentElement.hidden=true">原始大小</a></section></div>')
          }
        }
      </script>` : '<button onclick="location.href=\'/project/frames\'">新建项目</button>'
    return route.fulfill({ contentType: 'text/html; charset=utf-8', body })
  })
  const refs = ['32x32.png','128x128.png'].map(name => resolve('src-tauri/icons', name))
  const {paths} = await flow.generate(page, {video:true, mode:'frames', model:'Omni 1.2 Flash', prompt:'视频测试',
    count:2, ratio:'16:9', resolution:'360P', duration:8, refs, out})
  assert.deepEqual(await page.evaluate(() => [window.runs,...window.refs]), [1,'start32x32.png','end128x128.png'])
  assert.equal(new Set(paths).size, 2)
  assert.ok(paths.every(file => file.endsWith('.mp4')))
  assert.deepEqual(await Promise.all(paths.map(async file => (await readFile(file))[11])), [1,2])
})
