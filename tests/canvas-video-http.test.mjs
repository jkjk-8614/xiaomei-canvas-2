import assert from 'node:assert/strict'
import test from 'node:test'
import { build } from 'vite'
import { chromium } from 'playwright-core'
import { canvasPorts, canvasPortMatches } from '../src/views/canvas/graph/canvasNodePorts.ts'

test('视频节点只开放一个通用输入，拒绝文档连线', () => {
  const { inputs } = canvasPorts({ type: 'specialistNode', data: { kind: 'video' } })
  assert.deepEqual(inputs, ['video-input'])
  for (const source of ['prompt', 'image', 'video', 'audio', 'mixed']) {
    assert.ok(canvasPortMatches(source, inputs[0]))
  }
  assert.equal(canvasPortMatches('file', inputs[0]), false)
})

async function mountVideoNode(t, { providers, initialData }) {
  const bundle = await build({
    configFile: false,
    define: { 'process.env.NODE_ENV': '"production"' },
    logLevel: 'error',
    build: {
      write: false,
      lib: { entry: 'tests/canvas-video-http-fixture.js', name: 'fixtureApp', formats: ['iife'] },
    },
  })
  const browser = await chromium.launch({ executablePath: chromium.executablePath() })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('https://video-test.local/**', route =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><div id="root" style="width:460px;margin:40px auto;position:relative"></div>' }),
  )
  await page.goto('https://video-test.local/')
  for (const item of [bundle].flat()[0].output) {
    if (item.type === 'chunk') await page.addScriptTag({ content: item.code })
    else if (item.fileName.endsWith('.css')) await page.addStyleTag({ content: item.source })
  }
  assert.deepEqual(errors, [])
  await page.evaluate(({ providers, initialData }) => {
    const { api, react, dom, useWorkbench, ReactFlowProvider, CanvasVideoNode } = window.fixture
    window.submittedJobs = []
    window.runwayInputs = []
    window.polledJobIds = []
    window.pickerCalls = []
    window.latestNodeData = initialData
    useWorkbench.setState({ providers, prompts: [], canvasPreviewCache: {}, imageCache: {} })
    Object.assign(api, {
      videoDownloadProgress: async () => ({}),
      canvasImageSize: async () => [800, 800],
      getAppPreferences: async () => ({ videoReferenceSource: 'publicUrl', videoAssetPublicBaseUrl: 'https://example.org/old' }),
      getMediaStorage: async () => ({ provider: 'r2', autoUpload: false,
        profiles: { r2: { hasCredentials: true, config: { publicBaseUrl: 'https://cdn.example.org' } } } }),
      readCanvasImagePreview: async () => ({
        dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2S8AAAAASUVORK5CYII=',
        width: 1,
        height: 1,
      }),
      readImageDataUrl: async () => 'data:video/mp4;base64,AAAA',
      startCanvasVideo: async input => {
        window.runwayInputs.push(input)
        return 'runway-task-1'
      },
      canvasVideoStatus: async () => ({ status: 'SUCCEEDED', path: 'D:\\outputs\\runway.mp4', error: null }),
      submitVideoWorkbenchJob: async input => {
        window.submittedJobs.push(input)
        const mode = window.mockSubmitMode ?? 'async'
        if (mode === 'sync') {
          return {
            id: 'job-sync-1',
            groupId: input.groupId,
            groupName: input.groupName,
            imagePaths: input.imagePaths,
            providerId: input.providerId,
            model: input.model,
            prompt: input.prompt,
            params: input.params,
            status: 'succeeded',
            remoteId: null,
            resultPath: 'D:\\outputs\\sync.mp4',
            error: null,
            createdAt: Date.now(),
            updatedAt: Date.now(),
            attempts: 1,
          }
        }
        return {
          id: 'job-async-1',
          groupId: input.groupId,
          groupName: input.groupName,
          imagePaths: input.imagePaths,
          providerId: input.providerId,
          model: input.model,
          prompt: input.prompt,
          params: input.params,
          status: 'running',
          remoteId: 'remote-1',
          resultPath: null,
          error: null,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          attempts: 1,
        }
      },
      pollVideoWorkbenchJob: async id => {
        window.polledJobIds.push(id)
        return {
          id,
          groupId: '',
          groupName: '视频',
          imagePaths: [],
          providerId: 'preset-6789api',
          model: 'Magi2',
          prompt: '',
          params: {},
          status: 'succeeded',
          remoteId: 'remote-1',
          resultPath: 'D:\\outputs\\async.mp4',
          error: null,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          attempts: 1,
        }
      },
    })

    function Harness() {
      const [data, setData] = react.useState(initialData)
      window.setNodeData = next => {
        setData(prev => {
          const merged = { ...prev, ...next }
          window.latestNodeData = merged
          return merged
        })
      }
      const nodeData = {
        ...data,
        onPrepareVideoFrames: (id, both, patch) => {
          const target = { id, type: 'specialistNode', position: { x: 800, y: 350 }, data }
          const graph = window.frameGraph ?? { nodes: [target], edges: [] }
          const plan = window.fixture.planVideoFrameInputs(target, graph.nodes, graph.edges, both)
          graph.nodes.push(...plan.added)
          graph.edges.push(...plan.links)
          window.frameGraph = graph
          window.setNodeData(patch)
        },
        onChange: (_id, patch) => {
          setData(prev => {
            const merged = { ...prev, ...patch }
            window.latestNodeData = merged
            return merged
          })
        },
        pickCanvasImages: (current, max, _onPick, kind) => {
          window.applyVideoPick = _onPick
          window.pickerCalls.push({ current, max, kind })
        },
      }
      return react.createElement(
        ReactFlowProvider,
        null,
        react.createElement(CanvasVideoNode, { id: 'video-1', data: nodeData, selected: true }),
      )
    }

    dom.createRoot(document.querySelector('#root')).render(react.createElement(Harness))
  }, { providers, initialData })
  return page
}

async function chooseStorage(page, label) {
  await page.getByRole('button', { name: '高级设置' }).click()
  await page.getByRole('group', { name: '视频参考图发送方式' }).getByText(label, { exact: true }).click()
  await page.getByRole('button', { name: '关闭参数面板' }).click()
}

const provider6789 = {
  id: 'preset-6789api',
  name: '6789API',
  baseUrl: 'https://www.6789api.top',
  transport: 'http',
  models: ['Magi2'],
  modelKinds: { Magi2: 'video' },
  hasKey: true,
  keys: [{ id: 'k1', label: '默认 Key', hint: 'sk-…1234', active: true, createdAt: 1 }],
  createdAt: 1,
  updatedAt: 1,
}

const frameProvider = {
  ...provider6789, id: 'yanzu', name: '彦祖', baseUrl: 'https://api.yanzuai.xyz/v1',
  models: ['M-HappyWan'], modelKinds: { 'M-HappyWan': 'video' },
}
const frameNode = {
  title: '视频', kind: 'video', request: '推进镜头', connected: {},
  imageModel: { providerId: 'yanzu', model: 'M-HappyWan' }, videoMode: 'keyframes',
}

test('视频节点从单选切换到多选时收起编辑面板，恢复单选后重新显示', async t => {
  const page = await mountVideoNode(t, { providers: [frameProvider], initialData: frameNode })
  const composer = page.locator('.canvas-video-composer')
  await composer.waitFor({ state: 'visible' })
  await page.evaluate(() => window.setNodeData({ inMultiSelection: true }))
  await composer.waitFor({ state: 'detached' })
  await page.evaluate(() => window.setNodeData({ inMultiSelection: false }))
  await composer.waitFor({ state: 'visible' })
})

test('尾帧可独立选择、交换和移除，提交保留尾帧语义', async t => {
  const model = 'M-MiniMax-H3'
  const page = await mountVideoNode(t, { providers: [{ ...frameProvider, models: [model], modelKinds: { [model]: 'video' } }],
    initialData: { ...frameNode, videoDuration: 5, imageModel: { providerId: 'yanzu', model } } })
  const run = page.getByRole('button', { name: /运行/ })
  assert.equal(await run.isDisabled(), true)
  await page.getByLabel('添加尾帧').click()
  await page.evaluate(() => window.applyVideoPick(['end.png']))
  await page.getByLabel('互换首尾帧').click()
  await page.getByLabel('添加尾帧').click()
  await page.evaluate(() => window.applyVideoPick(['second.png']))
  await page.getByLabel('移除首帧').click()
  await run.click()
  await page.waitForFunction(() => window.submittedJobs.length === 1)
  const [job] = await page.evaluate(() => window.submittedJobs)
  assert.equal(job.params.frameMode, 'last')
  assert.deepEqual(job.imagePaths, ['second.png'])
})

test('上游刷新后按互换顺序提交新图，直接输入秒数按型号限制修正', async t => {
  const page = await mountVideoNode(t, { providers: [frameProvider],
    initialData: { ...frameNode, connected: { image: ['a.png', 'b.png'] } } })
  await page.getByLabel('互换首尾帧').click()
  await page.evaluate(() => window.setNodeData({ connected: { image: ['new.png', 'b.png'] } }))
  await page.getByLabel('视频生成参数').click()
  const seconds = page.getByRole('spinbutton')
  await seconds.fill('90')
  await seconds.press('Enter')
  await page.waitForFunction(() => window.latestNodeData.videoDuration === 45)
  await page.getByRole('button', { name: '关闭参数面板' }).click()
  await page.getByRole('button', { name: /运行/ }).click()
  await page.waitForFunction(() => window.submittedJobs.length === 1)
  const [job] = await page.evaluate(() => window.submittedJobs)
  assert.deepEqual(job.imagePaths, ['b.png', 'new.png'])
  assert.equal(job.params.frameMode, 'both')
  assert.equal(job.params.duration, 45)
})

for (const model of ['seedance2.5（满血版）', 'seedance2.5（满血版） 线路1']) {
  test(model + ' 限制为 1–15 秒，旧节点和切换线路均按实际范围提交', async t => {
    const perSecond = 'seedance2.5（满血版-按秒）'
    const page = await mountVideoNode(t, {
      providers: [{ ...provider6789, models: [model, perSecond], modelKinds: { [model]: 'video', [perSecond]: 'video' } }],
      initialData: { ...frameNode, videoMode: 'text', videoDuration: 30,
        imageModel: { providerId: provider6789.id, model } },
    })
    await page.getByLabel('视频生成参数').click()
    const seconds = page.getByRole('spinbutton')
    assert.deepEqual(await seconds.evaluate(el => [el.min, el.max, el.value]), ['1', '15', '15'])
    await page.getByRole('button', { name: '关闭参数面板' }).click()
    await page.getByRole('button', { name: /^视频模型：/ }).click()
    await page.getByRole('button', { name: perSecond }).click()
    await page.getByLabel('视频生成参数').click()
    assert.equal(await seconds.getAttribute('max'), '30')
    await seconds.fill('30')
    await seconds.press('Enter')
    await page.getByRole('button', { name: '关闭参数面板' }).click()
    await page.getByRole('button', { name: /^视频模型：/ }).click()
    await page.getByRole('button', { name: model }).click()
    await page.waitForFunction(() => window.latestNodeData.videoDuration === 15)
    await page.getByRole('button', { name: /运行/ }).click()
    await page.waitForFunction(() => window.submittedJobs.length === 1)
    assert.equal(await page.evaluate(() => window.submittedJobs[0].params.duration), 15)
  })
}

test('空节点切换模式、切换模型后校正参数并置灰不可用模式', async t => {
  const page = await mountVideoNode(t, {
    providers: [{ ...provider6789, models: ['Happywan', 'Magi2'], modelKinds: { Happywan: 'video', Magi2: 'video' } }],
    initialData: { ...frameNode, videoMode: 'text', videoDuration: 45, videoResolution: '480P',
      imageModel: { providerId: provider6789.id, model: 'Happywan' } },
  })
  await page.getByRole('group', { name: '选择视频创作方式' }).getByText('首帧生成视频').click()
  assert.equal(await page.getByRole('button', { name: /运行/ }).isDisabled(), true)
  await page.getByRole('button', { name: /^视频模型：/ }).click()
  await page.getByRole('button', { name: 'Magi2' }).click()
  await page.waitForFunction(() => window.latestNodeData.imageModel.model === 'Magi2')
  const data = await page.evaluate(() => window.latestNodeData)
  assert.deepEqual([data.videoMode, data.videoDuration, data.videoResolution], ['image', 15, '1080P'])
  await page.getByRole('button', { name: '视频生成模式' }).click()
  assert.equal(await page.getByRole('button', { name: /^首尾帧.*不支持/ }).isDisabled(), true)
  assert.equal(await page.evaluate(() => window.submittedJobs.length), 0)
})

const happyProvider = { ...provider6789, models: ['Happywan'], modelKinds: { Happywan: 'video' } }
const happyData = { ...frameNode, imageModel: { providerId: provider6789.id, model: 'Happywan' } }

test('视频查询未返回时独立刷新下载百分比，未知总量显示已收大小', async t => {
  const page = await mountVideoNode(t, {
    providers: [happyProvider],
    initialData: { ...happyData, connected: { image: ['start.png', 'end.png'] }, videoDuration: 10 },
  })
  await page.clock.install()
  await page.evaluate(() => {
    const api = window.fixture.api
    const poll = api.pollVideoWorkbenchJob
    api.pollVideoWorkbenchJob = id => new Promise(resolve => { window.finishDownload = () => resolve(poll(id)) })
    window.progress = { received: 33, total: 100 }
    api.videoDownloadProgress = async () => ({ 'job-async-1': window.progress, other: { received: 1, total: 2 } })
  })
  await page.getByRole('button', { name: /运行/ }).click()
  await page.getByText('视频下载中 33%').waitFor()
  await page.clock.fastForward(2000)
  assert.equal(await page.getByText('视频下载中 33%').count(), 1)
  await page.evaluate(() => { window.progress.received = 75 })
  await page.clock.fastForward(1100)
  await page.getByText('视频下载中 75%').waitFor()
  await page.evaluate(() => { window.progress = { received: 1572864, total: null } })
  await page.clock.fastForward(1100)
  await page.getByText('视频下载中 1.5 MiB').waitFor()
  await page.evaluate(() => window.finishDownload())
  await page.waitForFunction(() => window.latestNodeData.videoStatus === 'SUCCEEDED')
  assert.equal(await page.getByText(/视频下载中/).count(), 0)
})

test('成片下载 504 时显示自动重试，沿用原任务取回视频', async t => {
  const page = await mountVideoNode(t, {
    providers: [happyProvider],
    initialData: { ...happyData, connected: { image: ['start.png', 'end.png'] }, videoDuration: 10 },
  })
  await page.clock.install()
  await page.evaluate(() => {
    const poll = window.fixture.api.pollVideoWorkbenchJob
    window.fixture.api.pollVideoWorkbenchJob = async id => {
      const job = await poll(id)
      return window.polledJobIds.length === 1
        ? { ...job, status: 'running', resultPath: null, error: '成片暂不可用（HTTP 504 Gateway Timeout），稍后继续查询' }
        : job
    }
  })
  await page.getByRole('button', { name: /运行/ }).click()
  await page.getByText('视频已生成，正在重试下载…').waitFor()
  await page.getByText('成片暂不可用（HTTP 504 Gateway Timeout），稍后继续查询').waitFor()
  await page.getByRole('button', { name: '复制错误' }).waitFor()
  await page.getByRole('button', { name: '立即查询' }).waitFor()
  assert.equal(await page.locator('.canvas-render-task-icon').count(), 0)
  await page.clock.fastForward(11000)
  await page.waitForFunction(() => window.latestNodeData.videoStatus === 'SUCCEEDED')
  assert.equal(await page.locator('.canvas-video-fault-box').count(), 0)
  assert.deepEqual(await page.evaluate(() => [window.submittedJobs.length, window.polledJobIds, window.latestNodeData.resultPath]),
    [1, ['job-async-1', 'job-async-1'], 'D:\\outputs\\async.mp4'])
})

test('视频生成期间可展开模型、模式和参数，只读限制随任务结束解除', async t => {
  const page = await mountVideoNode(t, {
    providers: [happyProvider],
    initialData: { ...happyData, connected: { image: ['start.png', 'end.png'] }, videoDuration: 10 },
  })
  await page.evaluate(() => {
    window.fixture.api.pollVideoWorkbenchJob = () => new Promise(() => {})
  })
  await page.getByRole('button', { name: /运行/ }).click()
  await page.waitForFunction(() => window.latestNodeData.videoStatus === 'RUNNING')
  for (const [name, selector] of [
    [/^视频模型：/, '.paint-model-item'],
    ['视频生成模式', '.canvas-video-mode-list button'],
    ['视频生成参数', '.canvas-video-params-sheet :is(button,input)'],
  ]) {
    await page.getByRole('button', { name }).click()
    const controls = page.locator(selector)
    await controls.first().waitFor()
    assert.equal(await controls.evaluateAll(items => items.every(item => item.disabled)), true)
    await page.keyboard.press('Escape')
    await controls.first().waitFor({ state: 'hidden' })
  }
  await page.evaluate(() => window.setNodeData({ videoStatus: 'CANCELED' }))
  await page.getByRole('button', { name: '视频生成参数' }).click()
  await page.getByRole('button', { name: '缩短时长' }).click()
  await page.waitForFunction(() => window.latestNodeData.videoDuration === 9)
  assert.equal(await page.evaluate(() => window.submittedJobs.length), 1)
})

test('空视频节点两个帧预设复用图片节点，先上传尾帧也不串位', async t => {
  const page = await mountVideoNode(t, { providers: [happyProvider],
    initialData: { ...happyData, videoMode: 'text' } })
  const shortcuts = page.getByRole('group', { name: '选择视频创作方式' })
  await shortcuts.waitFor()
  assert.deepEqual(await shortcuts.getByRole('button').allTextContents(), ['首尾帧生成视频', '首帧生成视频'])
  await shortcuts.getByText('首帧生成视频').click()
  assert.equal(await page.evaluate(() => window.frameGraph.edges.length), 1)
  await shortcuts.getByText('首尾帧生成视频').click()
  await shortcuts.getByText('首尾帧生成视频').click()
  const graph = await page.evaluate(() => window.frameGraph)
  assert.equal(graph.nodes.length, 3)
  assert.deepEqual(graph.nodes.slice(1).map(n => n.data.label), ['首帧', '尾帧'])
  assert.equal(graph.edges.length, 2)
  assert.ok(graph.edges.every(e => e.target === 'video-1' && e.targetHandle === 'video-input'))
  await page.evaluate(() => window.setNodeData({ connected: { image: ['last.png'], 'frame:last': ['last.png'] } }))
  await page.getByLabel('尾帧来自连线').waitFor()
  assert.equal(await page.getByRole('button', { name: /运行/ }).isDisabled(), true)
  assert.equal(await page.evaluate(() => window.submittedJobs.length), 0)
  await page.evaluate(() => window.setNodeData({ connected: {
    image: ['last.png', 'first.png'], 'frame:first': ['first.png'], 'frame:last': ['last.png'],
  } }))
  await page.getByRole('button', { name: /运行/ }).click()
  await page.waitForFunction(() => window.submittedJobs.length === 1)
  const [job] = await page.evaluate(() => window.submittedJobs)
  assert.deepEqual(job.imagePaths, ['first.png', 'last.png'])
  assert.equal(job.params.referenceSource, 'auto')
  assert.equal(job.params.uploadToMediaStorage, true)
})

test('锁定产品按图片独立编号，跟随排序，丢失时阻止提交，关闭后恢复原提示', async t => {
  const model = 'seedance2.5（满血版-按秒）'
  const page = await mountVideoNode(t, {
    providers: [{ ...provider6789, models: [model], modelKinds: { [model]: 'video' } }],
    initialData: { ...frameNode, videoMode: 'auto', imageModel: { providerId: provider6789.id, model },
      videoReferences: ['room.png', 'voice.wav', 'item.png'], upstreamText: '客厅全景' },
  })
  await page.evaluate(() => { window.mockSubmitMode = 'sync' })
  const lock = page.getByRole('checkbox', { name: '锁定产品' })
  const product = page.getByRole('combobox', { name: '产品图' })
  const run = page.getByRole('button', { name: /运行/ })
  await lock.check()
  assert.equal(await product.inputValue(), 'room.png')
  await product.selectOption('item.png')
  await run.click()
  await page.waitForFunction(() => window.latestNodeData.videoStatus === 'SUCCEEDED')
  const [job] = await page.evaluate(() => window.submittedJobs)
  assert.deepEqual(job.imagePaths, ['room.png', 'voice.wav', 'item.png'])
  assert.match(job.prompt, /^【锁定产品】.*@图2.*其他图片仅参考场景.*数字日期/)
  assert.ok(job.prompt.endsWith('客厅全景\n推进镜头'))
  await page.evaluate(() => window.setNodeData({ imageOrder: ['item.png','room.png','voice.wav'] }))
  await product.locator('option:first-child[value="item.png"]').waitFor({ state: 'attached' })
  assert.equal(await product.inputValue(), 'item.png')
  assert.equal(await product.locator('option:checked').textContent(), '产品图 · 图1')
  await page.evaluate(() => window.setNodeData({ videoReferences: ['room.png'] }))
  await page.getByText(/当前参考中缺少已锁定/).first().waitFor()
  assert.equal(await run.isDisabled(), true)
  await lock.uncheck()
  await run.click()
  await page.waitForFunction(() => window.submittedJobs.length === 2)
  assert.equal(await page.evaluate(() => window.submittedJobs[1].prompt), '客厅全景\n推进镜头')
})

test('全能参考默认上传图片、音频和视频，手动跟随全局时才使用公网前缀', async t => {
  const model = 'seedance2.5（满血版-按秒）'
  const page = await mountVideoNode(t, {
    providers: [{ ...provider6789, models: [model], modelKinds: { [model]: 'video' } }],
    initialData: { ...frameNode, videoMode: 'auto', imageModel: { providerId: provider6789.id, model },
      videoReferences: ['a.png', 'voice.wav', 'clip.mp4'] },
  })
  await page.evaluate(() => { window.mockSubmitMode = 'sync' })
  const run = page.getByRole('button', { name: /运行/ })
  await run.click()
  await page.waitForFunction(() => window.latestNodeData.videoStatus === 'SUCCEEDED')
  const [job] = await page.evaluate(() => window.submittedJobs)
  assert.deepEqual(job.imagePaths, ['a.png', 'voice.wav', 'clip.mp4'])
  assert.equal(job.params.referenceSource, 'auto')
  assert.equal(job.params.uploadToMediaStorage, true)
  await chooseStorage(page, '跟随全局图床')
  await run.click()
  await page.waitForFunction(() => window.submittedJobs.length === 2)
  const params = await page.evaluate(() => window.submittedJobs[1].params)
  assert.equal(params.referenceSource, 'publicUrl')
  assert.equal(params.uploadToMediaStorage, false)
})

test('Happywan 竖图横屏和结束镜头冲突可取消，确认后保留原参数', async t => {
  const page = await mountVideoNode(t, {
    providers: [happyProvider],
    initialData: { ...happyData, videoMode: 'keyframes', videoAspect: '16:9',
      request: '画面比例为9:16竖屏。最后一秒以相框右上方圆角微距特写稳定定格。',
      connected: { image: ['first.png', 'last.png'] } },
  })
  await page.evaluate(() => {
    window.fixture.api.canvasImageSize = async path => path === 'first.png' ? [750, 1101] : [3072, 5504]
    window.questions = []
    window.confirm = text => window.questions.push(text) === 2
  })
  const run = page.getByRole('button', { name: /运行/ })
  await run.click()
  await page.waitForFunction(() => window.questions.length === 1)
  assert.match(await page.evaluate(() => window.questions[0]), /首帧 750×1101.*尾帧 3072×5504.*16:9.*9:16.*结束镜头/s)
  assert.equal(await page.evaluate(() => window.submittedJobs.length), 0)
  await run.click()
  await page.waitForFunction(() => window.submittedJobs.length === 1)
  const [job] = await page.evaluate(() => window.submittedJobs)
  assert.equal(job.params.ratio, '16:9')
  assert.deepEqual(job.imagePaths, ['first.png', 'last.png'])
})

test('6789 Happywan 首尾帧入口可选，拒绝单尾帧，双帧与普通图音隔离', async t => {
  const page = await mountVideoNode(t, {
    providers: [happyProvider],
    initialData: { ...happyData, videoMode: 'auto', videoReferences: ['old.png', 'old.mp3'] },
  })
  await page.getByRole('button', { name: '视频生成模式' }).click()
  await page.getByRole('button', { name: /^首尾帧.*首帧必填/ }).click()
  await page.getByLabel('添加尾帧').click()
  await page.evaluate(() => window.applyVideoPick(['end.png']))
  const run = page.getByRole('button', { name: /运行/ })
  assert.equal(await run.isDisabled(), true)
  assert.match(await run.getAttribute('title'), /首帧/)
  await page.getByLabel('添加首帧').click()
  await page.evaluate(() => window.applyVideoPick(['start.png']))
  await run.click()
  await page.waitForFunction(() => window.submittedJobs.length === 1)
  const [job] = await page.evaluate(() => window.submittedJobs)
  assert.equal(job.params.frameMode, 'both')
  assert.deepEqual(job.imagePaths, ['start.png', 'end.png'])
})

test('6789 Happywan 单图指定首帧，全能参考可用临时图床上传音频', async t => {
  const page = await mountVideoNode(t, { providers: [happyProvider],
    initialData: { ...happyData, videoMode: 'auto', videoReferenceSource: 'temp6789',
      connected: { image: ['a.png'], audio: ['voice.wav'] } } })
  const run = page.getByRole('button', { name: /运行/ })
  assert.equal(await run.isDisabled(), false)
  await page.evaluate(() => { window.mockSubmitMode = 'sync' })
  await run.click()
  await page.waitForFunction(() => window.latestNodeData.videoStatus === 'SUCCEEDED')
  await page.evaluate(() => window.setNodeData({ videoMode: 'image' }))
  await run.click()
  await page.waitForFunction(() => window.submittedJobs.length === 2)
  const [mixed, first] = await page.evaluate(() => window.submittedJobs)
  assert.equal(mixed.params.frameMode, undefined)
  assert.equal(mixed.params.referenceSource, 'temp6789')
  assert.deepEqual(mixed.imagePaths, ['a.png', 'voice.wav'])
  assert.equal(first.params.frameMode, 'first')
  assert.deepEqual(first.imagePaths, ['a.png'])
})

test('6789API Happywan 保留参考图、画幅、分辨率和时长', async t => {
  const page = await mountVideoNode(t, {
    providers: [{ ...provider6789, models: ['Happywan'], modelKinds: { Happywan: 'video' } }],
    initialData: {
      title: '视频', kind: 'video', request: '相框广告',
      connected: { image: ['one.png'] },
      imageModel: { providerId: provider6789.id, model: 'Happywan' },
      videoMode: 'auto', videoAspect: '3:4', videoResolution: '720P', videoDuration: 15,
    },
  })
  await page.getByRole('button', { name: /^(画布参考|添加参考图)$/ }).click()
  assert.equal(await page.evaluate(() => window.pickerCalls[0].max), 50)
  await page.getByRole('button', { name: /运行/ }).click()
  await page.waitForFunction(() => window.submittedJobs.length === 1)
  const [job] = await page.evaluate(() => window.submittedJobs)
  assert.equal(job.model, 'Happywan')
  assert.deepEqual(job.imagePaths, ['one.png'])
  assert.equal(job.params.ratio, '3:4')
  assert.equal(job.params.resolution, '720P')
  assert.equal(job.params.duration, 15)
})

test('6789 Muse Video 2 默认 10 秒，滑杆可直接提交 30 秒', async t => {
  const model = 'muse-video-2-稳定'
  const page = await mountVideoNode(t, {
    providers: [{ ...provider6789, models: [model], modelKinds: { [model]: 'video' } }],
    initialData: { title: '视频', kind: 'video', request: '产品展示', connected: {},
      imageModel: { providerId: provider6789.id, model }, videoMode: 'text' },
  })
  await page.getByLabel('视频生成参数').click()
  const slider = page.getByRole('slider', { name: '视频时长（秒）' })
  assert.equal(await slider.getAttribute('min'), '4')
  assert.equal(await slider.getAttribute('max'), '30')
  assert.equal(await slider.inputValue(), '10')
  await slider.press('End')
  await page.getByRole('button', { name: '关闭参数面板' }).click()
  await page.getByRole('button', { name: /运行/ }).click()
  await page.waitForFunction(() => window.submittedJobs.length === 1)
  const params = await page.evaluate(() => window.submittedJobs[0].params)
  assert.equal(params.duration, 30)
  assert.equal(params.resolution, '720P')
})

for (const [model, max, ratio, resolution, duration] of [
  ['minimax-h3', 9, '3:4', '768P', 15],
  ['muse-video-2-稳定', 30, '3:4', '720P', 30],
  ['muse-video', 8, '16:9', '720P', 10],
  ['seedance2.5（满血版-按秒）', 50, '16:9', '720P', 30],
]) {
  test(`6789API ${model} 切换历史节点时校正参数`, async t => {
    const page = await mountVideoNode(t, {
      providers: [{ ...provider6789, models: [model], modelKinds: { [model]: 'video' } }],
      initialData: {
        title: '视频', kind: 'video', request: '产品展示', connected: { image: ['one.png'] },
        imageModel: { providerId: provider6789.id, model },
        videoMode: 'auto', videoAspect: '3:4', videoResolution: '720P', videoDuration: 45,
      },
    })
    await page.getByRole('button', { name: /^(画布参考|添加参考图)$/ }).click()
    assert.equal(await page.evaluate(() => window.pickerCalls[0].max), max)
    await page.getByRole('button', { name: /运行/ }).click()
    await page.waitForFunction(() => window.submittedJobs.length === 1)
    const [job] = await page.evaluate(() => window.submittedJobs)
    assert.equal(job.model, model)
    assert.deepEqual([job.params.ratio, job.params.resolution, job.params.duration], [ratio, resolution, duration])
  })
}

test('通用 HTTP 视频平台可在画布直接提交、透传节点级图床参数并完成异步轮询', { timeout: 30000 }, async t => {
  const page = await mountVideoNode(t, {
    providers: [provider6789],
    initialData: {
      title: '视频',
      kind: 'video',
      connected: { image: ['a.png', 'b.png', 'c.png'], video: ['clip.mp4'], audio: ['voice.wav'] },
      request: '周岁成长纪念相框商业广告短片',
      imageModel: { providerId: 'preset-6789api', model: 'Magi2' },
      videoMode: 'auto',
      videoAspect: '3:4',
      videoResolution: '720P',
      videoDuration: 15,
      videoLockCamera: true,
    },
  })

  await chooseStorage(page, '6789 临时图床')
  await page.getByRole('button', { name: /^(画布参考|添加参考图)$/ }).click()
  assert.deepEqual(await page.evaluate(() => window.pickerCalls), [{ current: [], max: 20, kind: 'media' }])

  await page.getByRole('button', { name: /运行/ }).click()
  await page.waitForFunction(() => window.latestNodeData.resultPath === 'D:\\outputs\\async.mp4')
  const inputs = page.locator('.canvas-kind-video .react-flow__handle-left:visible')
  assert.equal(await inputs.count(), 1)
  assert.equal(await inputs.getAttribute('data-handleid'), 'video-input')
  assert.equal(await inputs.evaluate(el => el.style.top), '50%')

  const submitted = await page.evaluate(() => window.submittedJobs)
  assert.equal(submitted.length, 1)
  assert.equal(submitted[0].providerId, 'preset-6789api')
  assert.equal(submitted[0].model, 'Magi2')
  assert.deepEqual(submitted[0].imagePaths.toSorted(), ['a.png', 'b.png', 'c.png', 'clip.mp4', 'voice.wav'])
  assert.equal(submitted[0].params.referenceSource, 'temp6789')
  assert.equal(submitted[0].params.uploadToMediaStorage, false)
  assert.equal(submitted[0].params.ratio, '3:4')
  assert.equal(submitted[0].params.resolution, '1080P')
  assert.equal(submitted[0].params.duration, 15)
  assert.match(submitted[0].prompt, /周岁成长纪念相框商业广告短片/)
  assert.match(submitted[0].prompt, /固定镜头/)
  assert.deepEqual(await page.evaluate(() => window.polledJobIds), ['job-async-1'])
})

test('通用 HTTP 节点支持上传已存图床/自有公网与同步成片，并验证混合参考和缺密钥', { timeout: 30000 }, async t => {
  const page = await mountVideoNode(t, {
    providers: [provider6789],
    initialData: {
      title: '视频',
      kind: 'video',
      connected: { image: ['frame.png'] },
      request: '产品特写',
      imageModel: { providerId: 'preset-6789api', model: 'Magi2' },
      videoMode: 'auto',
    },
  })

  await page.evaluate(() => { window.mockSubmitMode = 'sync' })
  await chooseStorage(page, '上传到已存图床')
  await page.getByRole('button', { name: /运行/ }).click()
  await page.waitForFunction(() => window.latestNodeData.resultPath === 'D:\\outputs\\sync.mp4')

  let submitted = await page.evaluate(() => window.submittedJobs)
  assert.equal(submitted.length, 1)
  assert.equal(submitted[0].params.referenceSource, 'auto')
  assert.equal(submitted[0].params.uploadToMediaStorage, true)
  assert.deepEqual(await page.evaluate(() => window.polledJobIds), [])

  await chooseStorage(page, '自有公网前缀')
  await page.getByRole('button', { name: /运行/ }).click()
  await page.waitForFunction(() => window.submittedJobs.length === 2)
  submitted = await page.evaluate(() => window.submittedJobs)
  assert.equal(submitted[1].params.referenceSource, 'publicUrl')
  assert.equal(submitted[1].params.uploadToMediaStorage, false)

  await page.evaluate(() => {
    window.setNodeData({ connected: { image: [], video: ['clip.mp4'] } })
  })
  await page.getByRole('button', { name: /运行/ }).click()
  await page.waitForFunction(() => window.submittedJobs.length === 3)
  assert.deepEqual(await page.evaluate(() => window.submittedJobs[2].imagePaths), ['clip.mp4'])

  await page.evaluate(noKey => {
    window.fixture.useWorkbench.setState({ providers: [noKey] })
    window.setNodeData({ connected: { image: ['frame.png'], video: [] } })
  }, { ...provider6789, hasKey: false, keys: [] })
  await page.getByTitle(/请先在 API 设置.*配置密钥/).first().waitFor()
  assert.equal(await page.getByRole('button', { name: /运行/ }).isDisabled(), true)
  assert.equal(await page.evaluate(() => window.submittedJobs.length), 3)
})

test('Runway 首尾帧仅选首帧时不传空尾帧，Veo 3.1 按离散秒数校正', async t => {
  const runwayProvider = {
    ...provider6789,
    id: 'runway',
    name: 'Runway',
    baseUrl: 'https://api.dev.runwayml.com/v1',
    models: ['seedance2_5', 'veo3.1'],
    modelKinds: { seedance2_5: 'video', 'veo3.1': 'video' },
  }
  const page = await mountVideoNode(t, {
    providers: [runwayProvider],
    initialData: {
      title: '视频', kind: 'video', request: '旋转展示',
      connected: { image: ['first.png'], 'frame:first': ['first.png'] },
      imageModel: { providerId: 'runway', model: 'seedance2_5' },
      videoMode: 'keyframes', videoDuration: 5, videoAspect: '16:9', videoResolution: '720P',
    },
  })
  await page.getByRole('button', { name: /运行/ }).click()
  await page.waitForFunction(() => window.runwayInputs.length === 1)
  const [firstOnly] = await page.evaluate(() => window.runwayInputs)
  assert.equal(firstOnly.reference, 'first.png')
  assert.equal(firstOnly.uploadToMediaStorage, true)
  assert.equal(firstOnly.referenceSource, 'auto')
  assert.equal('lastFrame' in firstOnly, false)

  await page.waitForFunction(() => window.latestNodeData.videoStatus === 'SUCCEEDED')
  await page.getByRole('button', { name: /^视频模型：/ }).click()
  await page.getByRole('button', { name: 'veo3.1' }).click()
  await page.waitForFunction(() => window.latestNodeData.imageModel.model === 'veo3.1')
  const veoData = await page.evaluate(() => window.latestNodeData)
  assert.equal(veoData.videoDuration, 4)
  assert.equal(veoData.videoMode, 'keyframes')
})

test('Flow 入队后历史刷新失败仍能追踪当前视频任务', async t => {
  const model = 'Omni 1.2 Flash'
  const provider = { ...provider6789, id: 'flow', transport: 'flow', baseUrl: '', models: [model], modelKinds: { [model]: 'video' } }
  const page = await mountVideoNode(t, { providers: [provider], initialData: {
    ...frameNode, imageModel: { providerId: 'flow', model }, videoMode: 'auto', connected: { image: ['ref.png'] },
  } })
  await page.evaluate(() => {
    const { api } = window.fixture
    api.createTask = async input => ({ ...input, id: 'local', status: 'queued', attempts: 0, resultPaths: [] })
    api.listTasks = async () => { throw Error('offline') }
    api.getTask = () => new Promise(() => {})
  })
  await page.getByRole('button', { name: /运行/ }).click()
  await page.waitForFunction(() => window.latestNodeData.videoTask?.id === 'local')
  assert.equal(await page.evaluate(() => window.fixture.useWorkbench.getState().tasksById.local?.status), 'queued')
})

for (const transport of ['flow', 'doubao_cli']) {
  test(transport + ' 入队期间点击取消会停止新建的任务', async t => {
    const model = transport === 'flow' ? 'Omni 1.2 Flash' : 'seedance'
    const provider = { ...provider6789, id: transport, transport, baseUrl: '', models: [model], modelKinds: { [model]: 'video' } }
    const p = await mountVideoNode(t, { providers: [provider], initialData: {
      ...frameNode, imageModel: { providerId: transport, model }, videoMode: 'auto', connected: { image: ['ref.png'] },
    } })
    await p.evaluate(() => {
      window.fixture.api.createTask = () => new Promise(resolve => { window.enqueued = resolve })
      window.fixture.api.cancelTask = async id => {
        window.cancelledId = id
        return { id, status: 'cancelled' }
      }
    })
    await p.getByRole('button', { name: /运行/ }).click({ timeout: 4000 })
    await p.waitForFunction(() => !!window.enqueued, null, { timeout: 4000 })
    await p.getByText('取消任务', { exact: true }).click()
    await p.evaluate(() => window.enqueued({ id: 'local', status: 'queued' }))
    await p.waitForFunction(() => window.latestNodeData.videoStatus === 'CANCELED')
    assert.equal(await p.evaluate(() => window.cancelledId), 'local')
  })
}

test('Runway 提交与轮询时均能停止，迟到的编号不会覆盖取消', async t => {
  const provider = { ...provider6789, id: 'runway', name: 'Runway', baseUrl: 'https://api.dev.runwayml.com/v1',
    models: ['seedance2_5'], modelKinds: { seedance2_5: 'video' } }
  const p = await mountVideoNode(t, { providers: [provider], initialData: {
    ...frameNode, imageModel: { providerId: 'runway', model: 'seedance2_5' }, videoMode: 'text',
  } })
  await p.evaluate(() => {
    window.fixture.api.startCanvasVideo = (_, id) => new Promise(resolve => {
      window.requestId = id
      window.submitted = resolve
    })
    window.fixture.api.cancelCanvasVideoSubmission = async id => { window.cancelledId = id }
    window.fixture.api.canvasVideoStatus = async () => ({ status: 'RUNNING' })
  })
  await p.getByRole('button', { name: /运行/ }).click()
  await p.waitForFunction(() => !!window.requestId)
  await p.getByText('取消任务', { exact: true }).click()
  await p.waitForFunction(() => window.latestNodeData.videoStatus === 'CANCELED')
  assert.ok(await p.evaluate(() => window.requestId === window.cancelledId))
  await p.evaluate(() => window.submitted('late'))
  await p.getByText('返回编辑', { exact: true }).click()
  await p.evaluate(() => window.setNodeData({ videoTask: { id: 'current', providerId: 'runway' }, videoStatus: 'RUNNING' }))
  await p.getByText('停止本地任务', { exact: true }).click()
  await p.waitForFunction(() => window.latestNodeData.videoStatus === 'CANCELED')
})

test('Happywan 读取参考图尺寸时取消不会提交视频', async t => {
  const p = await mountVideoNode(t, {
    providers: [happyProvider],
    initialData: { ...happyData, videoMode: 'keyframes', connected: { image: ['first.png'] } },
  })
  await p.evaluate(() => {
    window.fixture.api.canvasImageSize = () => new Promise(resolve => { window.finishSize = resolve })
  })
  await p.getByRole('button', { name: /运行/ }).click()
  await p.waitForFunction(() => !!window.finishSize)
  await p.getByText('取消任务', { exact: true }).click()
  await p.waitForFunction(() => window.latestNodeData.videoStatus === 'CANCELED')
  await p.evaluate(() => window.finishSize([1280, 720]))
  assert.equal(await p.evaluate(() => window.submittedJobs.length), 0)
})

test('视频提交中可取消本地队列，迟到的查询不会恢复生成', async t => {
  const p = await mountVideoNode(t, { providers: [frameProvider], initialData: {
    ...frameNode, videoKeyframes: ['a.png', 'b.png'], resultPath: 'old.mp4',
  } })
  await p.evaluate(() => {
    const { api } = window.fixture
    api.submitVideoWorkbenchJob = async (_, background) => {
      window.background = background
      return { id: 'pending', status: 'queued' }
    }
    api.pollVideoWorkbenchJob = () => new Promise(resolve => { window.finishPoll = resolve })
    api.cancelVideoWorkbenchJob = async id => {
      window.cancelledId = id
      return { status: 'cancelled' }
    }
  })
  await p.getByRole('button', { name: /运行/ }).click()
  await p.waitForFunction(() => !!window.finishPoll)
  await p.getByText('正在提交视频…', { exact: true }).waitFor()
  await p.getByText('取消任务', { exact: true }).click()
  await p.waitForFunction(() => window.latestNodeData.videoStatus === 'CANCELED')
  await p.evaluate(() => window.finishPoll({ status: 'running' }))
  await p.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  assert.deepEqual(await p.evaluate(() => [window.background, window.cancelledId,
    window.latestNodeData.videoStatus, window.latestNodeData.resultPath]), [true, 'pending', 'CANCELED', 'old.mp4'])
})

test('失败保留旧成片及其输入，取消按实际终态收片', async t => {
  const p = await mountVideoNode(t, {providers:[frameProvider], initialData:{...frameNode,
    videoKeyframes:['a.png','b.png'], resultPath:'old.mp4', mediaSignature:'previous'}})
  await p.evaluate(() => { window.fixture.api.pollVideoWorkbenchJob = async () => ({status:'failed'}) })
  await p.getByRole('button',{name:/运行/}).click()
  await p.getByText('返回编辑',{exact:true}).click()
  assert.deepEqual(await p.evaluate(() => [window.latestNodeData.resultPath,window.latestNodeData.mediaSignature]), ['old.mp4','previous'])
  await p.evaluate(() => {
    window.fixture.api.pollVideoWorkbenchJob = async () => ({status:'running'})
    window.fixture.api.cancelVideoWorkbenchJob = async () => ({status:'succeeded',resultPath:'done.mp4'})
  })
  await p.getByRole('button',{name:/运行/}).click()
  await p.getByText('取消任务',{exact:true}).click()
  await p.waitForFunction(() => window.latestNodeData.videoStatus === 'SUCCEEDED')
  const result = await p.evaluate(() => window.latestNodeData)
  assert.equal(result.resultPath,'done.mp4')
  assert.notEqual(result.mediaSignature,'previous')
})

test('同图连线按位置锁定并可交换，任务不存在结束轮询', async t => {
  const p = await mountVideoNode(t,{providers:[frameProvider],initialData:{...frameNode,
    videoKeyframes:['a.png','b.png'],connected:{image:['a.png'],'frame:first':['a.png'],'frame:connected':['source']}}})
  assert.ok(await p.getByRole('button',{name:'首帧来自连线'}).isDisabled())
  await p.getByRole('button',{name:'互换首尾帧'}).click()
  assert.ok(await p.getByRole('button',{name:'尾帧来自连线'}).isDisabled())
  await p.evaluate(() => {
    window.fixture.api.pollVideoWorkbenchJob = async () => { throw Error('未找到：视频任务不存在') }
    window.setNodeData({connected:{image:['new.png'],'frame:first':['new.png'],'frame:connected':['source']}})
  })
  await p.getByRole('button',{name:/运行/}).click()
  await p.waitForFunction(() => window.latestNodeData.videoStatus === 'FAILED')
  assert.deepEqual(await p.evaluate(() => window.submittedJobs[0].imagePaths),['b.png','new.png'])
  assert.equal(await p.getByText('立即查询').count(),0)
})

test('网络连续出错暂停，手动查询复用同一任务并保留提交时输入', async t => {
  const p = await mountVideoNode(t,{providers:[frameProvider],initialData:{...frameNode,
    videoKeyframes:['a.png','b.png']}})
  await p.evaluate(() => {
    const delay = window.setTimeout.bind(window)
    window.setTimeout = (fn, ms, ...args) => delay(fn, ms === 10000 ? 10 : ms, ...args)
    window.fixture.api.pollVideoWorkbenchJob = async id => {
      window.polledJobIds.push(id)
      if (window.polledJobIds.length <= 4) throw Error('网络连接中断')
      return {status:'succeeded',resultPath:'restored.mp4'}
    }
  })
  await p.getByRole('button',{name:/运行/}).click()
  await p.getByText('查询中断',{exact:true}).waitFor()
  const submitted = await p.evaluate(() => window.latestNodeData.videoTask.signature)
  await p.evaluate(() => window.setNodeData({request:'改稿'}))
  await p.getByRole('button',{name:'继续查询'}).click()
  await p.waitForFunction(() => window.latestNodeData.videoStatus === 'SUCCEEDED')
  const [result, jobs, ids] = await p.evaluate(() => [window.latestNodeData,window.submittedJobs,window.polledJobIds])
  assert.equal(result.mediaSignature, submitted)
  assert.equal(result.resultPath,'restored.mp4')
  assert.equal(jobs.length,1)
  assert.deepEqual(ids,Array(5).fill('job-async-1'))
})

test('迟到的取消响应不能改写后续任务', async t => {
  const p = await mountVideoNode(t,{providers:[frameProvider],initialData:frameNode})
  await p.waitForFunction(() => !!window.setNodeData)
  await p.evaluate(() => {
    window.fixture.api.pollVideoWorkbenchJob = async () => ({status:'running'})
    window.fixture.api.cancelVideoWorkbenchJob = () => new Promise(resolve => { window.finishCancel = resolve })
    window.setNodeData({videoTask:{providerId:'yanzu',id:'old',workbench:true},videoStatus:'RUNNING'})
  })
  await p.getByText('取消任务',{exact:true}).click()
  await p.waitForFunction(() => !!window.finishCancel)
  await p.evaluate(() => window.setNodeData({videoTask:{providerId:'yanzu',id:'new',workbench:true},videoStatus:'RUNNING'}))
  await p.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  await p.evaluate(() => window.finishCancel({status:'cancelled'}))
  await p.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  assert.equal(await p.evaluate(() => window.latestNodeData.videoStatus),'RUNNING')
})
