import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'

registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context)
    } catch {
      return next(`${specifier}.ts`, context)
    }
  },
})

const {
  buildVideoBreakdownPrompts, videoBatches, mergeBreakdownParts,
  usesVideoFrames,
  needsVideoToolInstall,
  normalizeBreakdownProtocol,
  missingVideoInput,
  parseVideoBreakdownMarkdown,
  parseTimestampToSeconds,
  breakdownToStoryboardState,
  breakdownToMultiTable, shotOutput, shotHandle,
  normalizeBreakdownDimensions,
  videoBreakdownInputSignature,
} = await import('../src/views/canvas/video/videoBreakdownModel.ts')

const {
  canvasPorts,
  canvasPortMatches,
} = await import('../src/views/canvas/graph/canvasNodePorts.ts')

const {
  shouldRunUpstreamNode,
  pendingUpstreamDisplayNames,
} = await import('../src/views/canvas/workflow/canvasUpstreamRun.ts')

test('逐帧拉片只在工具启动失败时提示安装', () => {
  for (const message of ['读取视频信息需要 FFprobe（FFmpeg 组件），请检查安装', '视频分析需要 FFprobe，请检查 FFmpeg 安装', '本地切镜需要 FFmpeg', '视频抽帧需要 FFmpeg，请检查安装']) {
    assert.equal(needsVideoToolInstall(message), true)
  }
  for (const message of [null, '视频文件损坏', '提取镜头失败，请检查 FFmpeg 和时间范围']) {
    assert.equal(needsVideoToolInstall(message), false)
  }
})

test('auto GPT uses time-labelled samples without requesting audio or a video attachment', () => {
  assert.equal(usesVideoFrames('auto', 'gpt-6.3-astra'), true)
  assert.equal(usesVideoFrames('auto', 'openai/GPT-4o'), true)
  assert.equal(usesVideoFrames('compatible', 'gpt-6.3-astra'), false)
  assert.equal(usesVideoFrames('auto', 'gemini-3-pro'), false)
  assert.equal(usesVideoFrames(normalizeBreakdownProtocol('frames'), 'gemini-4-argon'), true)
  const { userPrompt, systemPrompt } = buildVideoBreakdownPrompts({
    dimensions: ['storyboard', 'music'], preset: 'commerce', frameNote: '采样秒数为 0、2.5。',
  })
  assert.match(userPrompt, /采样秒数为 0、2.5/)
  assert.doesNotMatch(userPrompt, /完整视频文件/)
  assert.match(systemPrompt, /未提供音频/)
  assert.equal(missingVideoInput('当前消息中未获取到可读取的视频附件。'), true)
  assert.equal(missingVideoInput('视频无音轨，无法判断音乐。'), false)
})

test('builds expert prompts with multi-select dimensions and video probe metadata', () => {
  const withoutAudio = buildVideoBreakdownPrompts({
    dimensions: ['storyboard', 'motion', 'music'],
    preset: 'commerce',
    customPrompt: '重点拆解相框和蛋糕的镜头位置',
    probe: {
      path: 'D:/demo.mp4',
      durationSeconds: 12.5,
      durationFormatted: '00:12.50',
      width: 1920,
      height: 1080,
      aspectRatio: '16:9',
      fps: 30,
      hasAudio: false,
      fileSizeBytes: 3_145_728,
      mimeType: 'video/mp4',
    },
  })

  assert.match(withoutAudio.systemPrompt, /视频内容反推与分镜解析专家/)
  assert.match(withoutAudio.systemPrompt, /维度强化：动态与运镜/)
  assert.match(withoutAudio.systemPrompt, /维度强化：音乐与声音/)
  assert.match(withoutAudio.systemPrompt, /补充侧重（电商视频）/)
  assert.match(withoutAudio.userPrompt, /00:12\.50/)
  assert.match(withoutAudio.userPrompt, /16:9/)
  assert.match(withoutAudio.userPrompt, /不含音轨/)
  assert.match(withoutAudio.userPrompt, /重点拆解相框和蛋糕的镜头位置/)

  assert.deepEqual(normalizeBreakdownDimensions([]), ['storyboard'])
  assert.deepEqual(normalizeBreakdownDimensions(['music', 'motion', 'music']), ['music', 'motion'])
})

test('each shot routes only its own fields to paint and video, including after table edits', () => {
  const text = Array.from({ length: 12 }, (_, i) =>
    `#### 镜头${i + 1}｜00:${i}.00—00:${i + 1}.00\n* 画面内容：画面[${i}]`).join('\n')
  const table = breakdownToMultiTable(parseVideoBreakdownMarkdown(text), text)
  assert.equal(table.rows.length, 12)
  for (let i = 0; i < 12; i++) {
    const handle = shotHandle(i)
    for (const target of ['paint-input', 'video-input']) assert.ok(canvasPortMatches(handle, target))
    const output = shotOutput('multi_table', table, '', handle)
    assert.equal(output, shotOutput('video_breakdown', undefined, text, handle))
    assert.deepEqual(output.match(/画面\[\d+\]/g), [`画面[${i}]`])
  }
  table.rows[1][2] = '编辑后的画面'
  assert.ok(shotOutput('multi_table', table, '', shotHandle(1)).includes('编辑后的画面'))
  assert.equal(shotOutput('multi_table', table, '', 'prompt').split('\n').length, 12)
  assert.equal(shotOutput('video_breakdown', undefined, text, 'prompt'), text)
  table.rows.pop()
  assert.equal(shotOutput('multi_table', table, '', shotHandle(11)), '')
  assert.equal(shotOutput('video_breakdown', undefined, '没有分镜', shotHandle(0)), '')
})

test('parses fixed breakdown markdown into film storyboard items and multi-table rows', () => {
  const sample = `### 一、视频整体内容

* 视频时长：00:05.80
* 画幅比例：16:9
* 视频主题：儿童生日相框展示
* 主要人物或主体：穿粉色家居服的小女孩与木质拼图相框
* 主要场景：明亮浅色室内桌面
* 整体风格：清新柔和
* 节奏特点：前缓后快
* 核心内容：小女孩伸手轻触桌上的气球与蛋糕，相框始终作为视觉焦点。

### 二、分镜时间轴

#### 镜头1｜00:00.00—00:02.30

* 画面内容：桌面中央立着深木色拼图相框，右侧小女孩站在桌旁看向气球。
* 场景：浅灰白色窗帘背景前的浅木色桌面
* 人物/主体：扎双麻花辫、穿浅粉色长袖家居服的小女孩
* 动作过程：小女孩先低头看向桌面，随后抬起右手向前伸展，指尖轻触粉色气球边缘。
* 产品/道具：木质生日拼图相框、粉蓝色气球、纸杯蛋糕
* 景别与角度：中景，平视正面机位
* 摄影机运动：固定机位
* 光线与色彩：柔和自然侧光，暖米与粉蓝低饱和配色
* 特效：无
* 转场方式：硬切
* 音频/音乐：轻快钢琴伴奏，无明显人声对白

#### 镜头2｜00:02.30—00:05.80

* 画面内容：镜头推进至相框与蛋糕细节特写。
* 场景：同一室内桌面
* 画面主体：拼图相框局部与纸杯蛋糕
* 动作过程：画面主体保持静止。
* 产品/道具：拼图相框、纸杯蛋糕
* 景别与角度：特写，微微俯拍
* 摄影机运动：摄影机沿直线缓慢前推
* 光线与色彩：暖调柔光
* 特效：无
* 转场方式：淡出结束
* 音频/音乐：钢琴尾音渐弱

### 三、完整视频内容概括

视频开场在中景固定机位下呈现桌面上的生日拼图相框与小女孩互动气球的画面，随后硬切并缓慢推进至相框与蛋糕的特写镜头，最终淡出结束。`

  assert.equal(parseTimestampToSeconds('00:02.30'), 2.3)
  assert.equal(parseTimestampToSeconds('01:05.50'), 65.5)

  const parsed = parseVideoBreakdownMarkdown(sample)
  assert.equal(parsed.overview['视频时长'], '00:05.80')
  assert.equal(parsed.overview['画幅比例'], '16:9')
  assert.equal(parsed.shots.length, 2)
  assert.equal(parsed.shots[0].durationSeconds, 2.3)
  assert.equal(parsed.shots[1].durationSeconds, 3.5)
  assert.equal(parsed.shots[0].audio, '轻快钢琴伴奏，无明显人声对白')
  assert.match(parsed.summary, /缓慢推进至相框与蛋糕的特写镜头/)

  const story = breakdownToStoryboardState(parsed, sample)
  assert.equal(story.mode, 'film')
  assert.equal(story.ratio, '16:9')
  assert.equal(story.modes.film.items.length, 2)
  assert.equal(story.modes.film.items[0].shotSize, '中景')
  assert.equal(story.modes.film.items[0].cameraAngle, '平视')
  assert.equal(story.modes.film.items[0].duration, 2)
  assert.equal(story.modes.film.items[1].shotSize, '特写')
  assert.equal(story.modes.film.items[1].cameraAngle, '俯拍')
  assert.equal(story.modes.film.items[1].duration, 4)
  assert.match(story.modes.film.items[1].videoPrompt ?? '', /摄影机沿直线缓慢前推/)

  const table = breakdownToMultiTable(parsed, sample)
  assert.equal(table.columns[4], '画面主体')
  assert.match(table.rows[0][4], /小女孩/)
  assert.match(table.rows[1][4], /拼图相框/)
  assert.equal(table.columns.at(-1), '音频/音乐')
  assert.equal(table.rows.length, 2)
  assert.equal(table.rows[0][0], '镜头1')
  assert.equal(table.rows[0][1], '00:00.00—00:02.30')
})

test('video breakdown ports and upstream auto-run signature work with canvas graph', () => {
  const ports = canvasPorts({ type: 'specialistNode', data: { kind: 'video_breakdown' } })
  assert.deepEqual(ports, { inputs: ['video'], outputs: ['prompt'] })
  assert.equal(canvasPortMatches('video', 'video'), true)
  assert.equal(canvasPortMatches('prompt', 'table'), true)
  assert.equal(canvasPortMatches('prompt', 'prompt'), true)
  assert.equal(canvasPortMatches('prompt', 'video-input'), true)
  assert.equal(canvasPortMatches('prompt', 'paint-input'), true)

  const breakdownData = {
    kind: 'video_breakdown',
    title: '逐帧拉片',
    breakdownDimensions: ['storyboard'],
    breakdownProtocol: 'auto',
    breakdownPreset: 'default',
    textModel: { providerId: 'p1', model: 'gemini-3-pro' },
    outputText: '### 一、视频整体内容',
  }
  const savedSig = videoBreakdownInputSignature(breakdownData, 'D:/clip.mp4', '')
  const breakdownNode = {
    id: 'vb1',
    type: 'specialistNode',
    data: { ...breakdownData, breakdownRunSignature: savedSig },
  }
  const downstream = { id: 'prompt1', type: 'promptNode', data: { text: '' } }
  const ctx = {
    promptParts: [],
    imagePaths: [],
    connectedFiles: ['D:/clip.mp4'],
    pathsByNode: new Map(),
    taskById: new Map(),
  }

  assert.equal(shouldRunUpstreamNode(breakdownNode, ctx), false)
  for (const status of ['failed', 'cancelled']) {
    assert.equal(shouldRunUpstreamNode({
      ...breakdownNode, data: { ...breakdownNode.data, breakdownRun: { status } },
    }, ctx), true)
  }
  assert.equal(shouldRunUpstreamNode(breakdownNode, { ...ctx, connectedFiles: ['D:/other.mp4'] }), true)
  assert.equal(shouldRunUpstreamNode({
    ...breakdownNode, data: { ...breakdownNode.data, breakdownSegmented: false },
  }, ctx), true)
  assert.equal(shouldRunUpstreamNode({
    ...breakdownNode,
    data: { ...breakdownNode.data, outputText: '当前消息中未获取到可读取的视频附件。' },
  }, ctx), true)
  assert.deepEqual(
    pendingUpstreamDisplayNames(
      downstream.id,
      [breakdownNode, downstream],
      [{ id: 'e1', source: 'vb1', target: 'prompt1', sourceHandle: 'prompt', targetHandle: 'prompt-input' }],
      new Map(),
      new Map(),
      (id) => (id === 'vb1' ? { promptParts: [], imagePaths: [], connectedFiles: ['D:/clip.mp4'] } : { promptParts: [], imagePaths: [], connectedFiles: [] }),
    ),
    [],
  )

  // 更改拆解维度后自动识别为待更新
  const modifiedNode = {
    ...breakdownNode,
    data: { ...breakdownNode.data, breakdownDimensions: ['storyboard', 'music'] },
  }
  assert.equal(shouldRunUpstreamNode(modifiedNode, ctx), true)
  assert.deepEqual(
    pendingUpstreamDisplayNames(
      downstream.id,
      [modifiedNode, downstream],
      [{ id: 'e1', source: 'vb1', target: 'prompt1', sourceHandle: 'prompt', targetHandle: 'prompt-input' }],
      new Map(),
      new Map(),
      (id) => (id === 'vb1' ? { promptParts: [], imagePaths: [], connectedFiles: ['D:/clip.mp4'] } : { promptParts: [], imagePaths: [], connectedFiles: [] }),
    ),
    ['逐帧拉片'],
  )
})

test('scene windows cover long clips with bounded sheet sizes and continuous times', () => {
  for (const sample of [true, false]) {
    const groups = videoBatches([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 319], sample)
    assert.equal(groups.at(-1).at(-1), 319)
    groups.forEach((g, i) => {
      assert.equal(g[0], i ? groups[i - 1].at(-1) : 0)
      assert.ok(g.at(-1) - g[0] <= 45 && g.length <= (sample ? 9 : 17))
    })
  }
})

test('local shot times become source times and bad ranges fail explicitly', () => {
  const text = '### 二、分镜时间轴\n#### 镜头1｜00:00.00—00:03.00\n* 画面内容：街道\n### 三、完整视频内容概括\n街道'
  const merged = mergeBreakdownParts([{ start: 0, end: 3, text }, { start: 3, end: 6, text }])
  const parsed = parseVideoBreakdownMarkdown(merged)
  assert.equal(parsed.shots[1].title, '镜头2')
  assert.equal(parsed.shots[1].timeRange, '00:03.00—00:06.00')
  assert.throws(() => mergeBreakdownParts([{ start: 1, end: 2, text }]), /超出范围/)
  assert.throws(() => mergeBreakdownParts([{ start: 0, end: 4, text: '无格式' }]), /时间码/)
})
