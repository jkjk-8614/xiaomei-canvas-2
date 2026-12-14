import { readFileSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'
import test from 'node:test'
import assert from 'node:assert/strict'

const read = f => readFileSync(new URL('../src-tauri/web-extension/' + f,import.meta.url),'utf8')

test('only opted-in Flow and Doubao downloads are routed',async () => {
  const manifest = JSON.parse(read('manifest.json'))
  assert.deepEqual(manifest.permissions,['downloads','storage'])
  assert.equal(manifest.host_permissions,undefined)
  let listen
  const options = {flow:true,doubao:true}
  const chrome = {
    downloads:{onDeterminingFilename:{addListener:fn=>{listen=fn}}},
    storage:{local:{get:async()=>options}}
  }
  runInNewContext(read('destination.js') + '\n' + read('worker.js'),{URL,chrome,crypto,importScripts() {}})
  const route = item => new Promise(resolve => listen({url:'https://cdn.example/media',filename:'sample.png',referrer:'https://flow.google.com/project/demo',...item},resolve))
  assert.match((await route({})).filename,/^XiaomeiCanvas\/flow\/[a-f0-9-]{36}\.png$/)
  assert.match((await route({url:'blob:https://www.doubao.com/123',filename:'x.mp4'})).filename,/^XiaomeiCanvas\/doubao\/.+\.mp4$/)
  for(const item of [{incognito:true},{filename:'x.png.exe'},{byExtensionId:'other'},{referrer:'https://flow.google.com.fake.invalid/'},{mime:'text/html'},{url:'file:///test.png'},{referrer:''}]) assert.equal(await route(item),undefined)
  options.flow=false
  assert.equal(await route({}),undefined)
})

test('Chromium loads the packaged MV3 worker and keeps both sites off until opted in', {timeout: 25000},async t => {
  const root = resolve('src-tauri/web-extension')
  const profile=await mkdtemp(resolve(tmpdir(),'xiaomei-web-extension-'))
  const directory=resolve(profile,'downloads')
  await mkdir(directory)
  await mkdir(resolve(profile,'Default'))
  await writeFile(resolve(profile,'Default/Preferences'),JSON.stringify({download:{default_directory:directory,prompt_for_download:false}}))
  const ctx = await chromium.launchPersistentContext(profile,{
    headless:true, executablePath:chromium.executablePath(),
    args:['--disable-extensions-except='+root,'--load-extension='+root]
  })
  t.after(async()=>{await ctx.close();await rm(profile,{recursive:true,force:true,maxRetries:4})})
  const worker=ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker',{timeout:10000})
  const origin=new URL(worker.url()).host
  const page=await ctx.newPage()
  await page.goto('chrome-extension://'+origin+'/popup.html')
  await page.waitForSelector('#flow:enabled',{timeout:5000})
  assert.equal(await page.isChecked('#flow'),false)
  assert.equal(await page.isChecked('#doubao'),false)
  await page.check('#flow')
  await page.waitForFunction(async()=> (await chrome.storage.local.get('flow')).flow)
  await page.reload()
  await page.waitForSelector('#flow:checked',{timeout:3000})
  assert.equal(await page.isChecked('#doubao'),false)
  assert.equal(await worker.evaluate(()=>chrome.downloads.onDeterminingFilename.hasListeners()),true)
  // Exercise the real MV3 filename callback in a disposable profile. Serve all pages locally.
  const cdp = await ctx.newCDPSession(page)
  await cdp.send('Browser.setDownloadBehavior',{behavior:'default'})
  const source = await ctx.newPage()
  await source.route('**/*',r=>r.fulfill({contentType:'text/html',body:'<a download="sample.png">download</a>'}))
  const png=readFileSync('src-tauri/icons/icon.png')
  const download = async url => {
    const previous = await worker.evaluate(async()=> (await chrome.downloads.search({})).map(x=>x.id))
    await source.goto(url)
    await source.evaluate(bytes=>{
      document.querySelector('a').href=URL.createObjectURL(new Blob([new Uint8Array(bytes)],{type:'image/png'}))
    },[...png])
    await source.locator('a').click()
    const filename=await worker.evaluate(async ids=>{
      for(let i=0;i<50;i++){
        const items=await chrome.downloads.search({state:'complete'})
        const item=items.find(x=>!ids.includes(x.id))
        if(item) return item.filename
        await new Promise(resolve=>setTimeout(resolve,100))
      }
      return ''
    },previous)
    assert.ok(filename.startsWith(directory),filename)
    assert.deepEqual(readFileSync(filename),png)
    return filename
  }
  const doubao='https://www.doubao.com/chat/mock'
  assert.equal(await download(doubao),resolve(directory,'sample.png'))
  const flowFile=await download('https://flow.google.com/project/mock')
  assert.ok(flowFile.startsWith(resolve(directory,'XiaomeiCanvas/flow')),flowFile)
  await page.check('#doubao')
  await page.waitForFunction(async()=> (await chrome.storage.local.get('doubao')).doubao)
  const doubaoFile=await download(doubao)
  assert.ok(doubaoFile.startsWith(resolve(directory,'XiaomeiCanvas/doubao')),doubaoFile)
  assert.notEqual(doubaoFile,flowFile)
})
