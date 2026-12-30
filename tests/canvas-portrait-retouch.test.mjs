import assert from 'node:assert/strict'
import test from 'node:test'
import {
  applyMakeupPreset,
  clampSliderValue,
  commitPortraitHistory,
  createDefaultPortraitParams,
  createPortraitHistory,
  FACE_SLIDERS,
  isPortraitModified,
  isScopeModified,
  parseHexColor,
  redoPortraitHistory,
  resetPortraitScope,
  resetScopeLabel,
  undoPortraitHistory,
} from '../src/views/canvas/images/portrait/portraitParams.ts'
import {
  analyzePortraitFace,
  analyzePortraitPose,
  buildDeformedMesh,
  buildWarpOperations,
  computePortraitView,
  evaluatePortraitStatus,
  hasGeometryWarp,
} from '../src/views/canvas/images/portrait/portraitGeometry.ts'

function makeSyntheticFaceLandmarks(centerX = 0.52, centerY = 0.38, width = 0.22, height = 0.28) {
  const landmarks = Array.from({ length: 478 }, () => ({ x: centerX, y: centerY, z: 0 }))
  const set = (idx, dx, dy) => {
    landmarks[idx] = { x: centerX + dx * width, y: centerY + dy * height, z: 0 }
  }
  // 脸部外廓关键点
  set(10, 0, -0.5)
  set(152, 0, 0.5)
  set(234, -0.5, -0.05)
  set(454, 0.5, -0.05)
  set(132, -0.44, 0.16)
  set(361, 0.44, 0.16)
  set(172, -0.34, 0.34)
  set(397, 0.34, 0.34)
  set(136, -0.26, 0.42)
  set(365, 0.26, 0.42)
  // 左右眼与虹膜
  set(468, -0.19, -0.12)
  set(473, 0.19, -0.12)
  set(33, -0.28, -0.12)
  set(133, -0.1, -0.12)
  set(159, -0.19, -0.16)
  set(145, -0.19, -0.08)
  set(263, 0.28, -0.12)
  set(362, 0.1, -0.12)
  set(386, 0.19, -0.16)
  set(374, 0.19, -0.08)
  // 鼻尖与鼻翼
  set(1, 0, 0.05)
  set(2, 0, 0.1)
  set(6, 0, -0.08)
  set(129, -0.12, 0.08)
  set(358, 0.12, 0.08)
  // 嘴唇
  set(61, -0.16, 0.24)
  set(291, 0.16, 0.24)
  set(0, 0, 0.21)
  set(17, 0, 0.28)
  return landmarks
}

function makeSyntheticPoseLandmarks() {
  const landmarks = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, visibility: 0.9 }))
  landmarks[11] = { x: 0.38, y: 0.35, visibility: 0.95 }
  landmarks[12] = { x: 0.62, y: 0.35, visibility: 0.95 }
  landmarks[13] = { x: 0.33, y: 0.5, visibility: 0.9 }
  landmarks[14] = { x: 0.67, y: 0.5, visibility: 0.9 }
  landmarks[23] = { x: 0.42, y: 0.6, visibility: 0.92 }
  landmarks[24] = { x: 0.58, y: 0.6, visibility: 0.92 }
  landmarks[25] = { x: 0.43, y: 0.78, visibility: 0.88 }
  landmarks[26] = { x: 0.57, y: 0.78, visibility: 0.88 }
  landmarks[27] = { x: 0.43, y: 0.95, visibility: 0.85 }
  landmarks[28] = { x: 0.57, y: 0.95, visibility: 0.85 }
  return landmarks
}

test('皮肤子组包含 5 个核心滑杆且初始默认值为 0', () => {
  assert.deepEqual(
    FACE_SLIDERS.skin.map(item => item.label),
    ['质感磨皮', '皮肤纹理', '皮肤透亮', '皮肤红润', '皮肤美白'],
  )
  const defaults = createDefaultPortraitParams()
  assert.equal(isPortraitModified(defaults), false)
  assert.equal(clampSliderValue('skinSmooth', 180), 100)
  assert.equal(clampSliderValue('skinSmooth', -20), 0)
  assert.equal(clampSliderValue('eyeDistance', -150), -100)
  assert.equal(clampSliderValue('eyeDistance', 42.6), 43)
})

test('分组重置、全量重置、妆容预设与撤销重做状态机', () => {
  let history = createPortraitHistory()
  const step1 = { ...history.present, skinSmooth: 48, eyeEnlarge: 35 }
  history = commitPortraitHistory(history, step1)
  assert.equal(isPortraitModified(history.present), true)
  assert.equal(isScopeModified(history.present, { category: 'face', subTab: 'skin' }), true)
  assert.equal(resetScopeLabel({ category: 'face', subTab: 'skin' }), '皮肤')

  // 仅重置「皮肤」不破坏「眼睛」参数
  const afterSkinReset = resetPortraitScope(history.present, { category: 'face', subTab: 'skin' })
  assert.equal(afterSkinReset.skinSmooth, 0)
  assert.equal(afterSkinReset.eyeEnlarge, 35)
  history = commitPortraitHistory(history, afterSkinReset)

  // 一键妆容预设与撤销重做往返一致
  const withMakeup = applyMakeupPreset(history.present, 'vitality-peach')
  assert.equal(withMakeup.makeupPreset, 'vitality-peach')
  assert.ok(withMakeup.lipStrength > 0 && withMakeup.blushStrength > 0)
  history = commitPortraitHistory(history, withMakeup)

  history = undoPortraitHistory(history)
  assert.equal(history.present.lipStrength, 0)
  assert.equal(history.present.eyeEnlarge, 35)

  history = redoPortraitHistory(history)
  assert.equal(history.present.makeupPreset, 'vitality-peach')
  assert.deepEqual(parseHexColor('#ffffff'), [1, 1, 1])
})

test('人脸分析、状态文案与脸部聚焦视口计算', () => {
  assert.deepEqual(evaluatePortraitStatus(0, true), { headline: '正在检测人像…', suitable: false })
  assert.deepEqual(evaluatePortraitStatus(1, false), { headline: '适合精修 · 检测到 1 张脸', suitable: true })
  assert.deepEqual(evaluatePortraitStatus(0, false), { headline: '未检测到人脸', suitable: false })

  const face = analyzePortraitFace(makeSyntheticFaceLandmarks(), 1200, 1600, 0)
  assert.ok(face)
  assert.ok(face.eyeDistance > 60)
  assert.ok(Math.abs(face.rightAxis.x - 1) < 1e-4)

  const fullView = computePortraitView('full', 1200, 1600, 800, 700, face)
  const faceView = computePortraitView('face', 1200, 1600, 800, 700, face)
  assert.ok(faceView.zoom > fullView.zoom, '脸部特写应比全图放大')
  assert.ok(faceView.zoom <= 8, '缩放倍率应受合理上限约束')
  assert.equal(fullView.offsetX, 0)
  assert.equal(fullView.offsetY, 0)
})

test('五官液化与身材塑形网格边界严格锁定在 [-1, 1] 不穿帮', () => {
  const face = analyzePortraitFace(makeSyntheticFaceLandmarks(), 1000, 1400, 0)
  const pose = analyzePortraitPose(makeSyntheticPoseLandmarks(), 1000, 1400)
  assert.ok(face && pose && pose.hasTorso && pose.hasLegs)

  const params = {
    ...createDefaultPortraitParams(),
    eyeEnlarge: 80,
    faceSlim: 70,
    mouthSmile: 60,
    waistSlim: 75,
    legLengthen: 85,
  }
  assert.equal(hasGeometryWarp(params), true)
  const { ops, legStretch } = buildWarpOperations(1000, 1400, face, pose, params)
  assert.ok(ops.length >= 6)
  assert.ok(legStretch && legStretch.strength > 0)

  const cols = 32
  const rows = 32
  const mesh = buildDeformedMesh(cols, rows, 1000, 1400, face, pose, params)
  assert.equal(mesh.positions.length, (cols + 1) * (rows + 1) * 2)
  assert.equal(mesh.indices.length, cols * rows * 6)

  // 验证四条边界顶点严格固定在画框外沿（x = ±1 或 y = ±1）
  const stride = cols + 1
  for (let c = 0; c <= cols; c++) {
    const topIdx = c * 2
    const botIdx = (rows * stride + c) * 2
    assert.ok(Math.abs(mesh.positions[topIdx + 1] - 1) < 1e-5, '顶部边界不应内缩')
    assert.ok(Math.abs(mesh.positions[botIdx + 1] + 1) < 1e-5, '底部边界不应内缩')
  }
  for (let r = 0; r <= rows; r++) {
    const leftIdx = (r * stride) * 2
    const rightIdx = (r * stride + cols) * 2
    assert.ok(Math.abs(mesh.positions[leftIdx] + 1) < 1e-5, '左边界不应内缩')
    assert.ok(Math.abs(mesh.positions[rightIdx] - 1) < 1e-5, '右边界不应内缩')
  }

  // 验证内部点确实产生了有效变形且无 NaN
  let displaced = 0
  for (let i = 0; i < mesh.positions.length; i += 2) {
    assert.ok(Number.isFinite(mesh.positions[i]) && Number.isFinite(mesh.positions[i + 1]))
    const origX = mesh.uvs[i] * 2 - 1
    const origY = 1 - mesh.uvs[i + 1] * 2
    if (Math.hypot(mesh.positions[i] - origX, mesh.positions[i + 1] - origY) > 1e-3) displaced++
  }
  assert.ok(displaced > 50, '内部网格顶点应产生可见变形位移')
})
