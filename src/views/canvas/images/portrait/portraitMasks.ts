import {
  FACE_OVAL_INDICES,
  LEFT_BROW_INDICES,
  LEFT_EYE_INDICES,
  LEFT_EYE_LOWER_INDICES,
  LEFT_EYE_UPPER_INDICES,
  LIPS_INNER_INDICES,
  LIPS_OUTER_INDICES,
  NOSE_BRIDGE_INDICES,
  RIGHT_BROW_INDICES,
  RIGHT_EYE_INDICES,
  RIGHT_EYE_LOWER_INDICES,
  RIGHT_EYE_UPPER_INDICES,
  toPixel,
  type NormalizedPoint,
  type Point2D,
  type PortraitFaceAnalysis,
} from './portraitGeometry'
import type { BlushStyle } from './portraitParams'

export interface PortraitMaskSet {
  width: number
  height: number
  /** R: 皮肤遮罩, G: 眼睛提亮, B: 黑眼圈, A: 眉毛 */
  maskA: HTMLCanvasElement
  /** R: 嘴唇, G: 牙齿内唇, B: 腮红, A: 眼影 */
  maskB: HTMLCanvasElement
  /** R: 眼线, G: 鼻梁与T区高光, B: 侧影修容, A: 唇部水光高光 */
  maskC: HTMLCanvasElement
}

function makeCanvas(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  return [canvas, ctx]
}

function tracePoly(ctx: CanvasRenderingContext2D, points: Point2D[], close = true) {
  if (points.length < 2) return
  ctx.beginPath()
  ctx.moveTo(points[0].x, points[0].y)
  for (let i = 1; i < points.length; i++) {
    ctx.lineTo(points[i].x, points[i].y)
  }
  if (close) ctx.closePath()
}

function polyFromIndices(
  landmarks: ReadonlyArray<NormalizedPoint>,
  indices: ReadonlyArray<number>,
  width: number,
  height: number,
): Point2D[] {
  const out: Point2D[] = []
  for (const idx of indices) {
    const pt = landmarks[idx]
    if (pt) out.push(toPixel(pt, width, height))
  }
  return out
}

function expandPolygon(points: Point2D[], scale: number): Point2D[] {
  if (!points.length) return []
  let cx = 0
  let cy = 0
  for (const p of points) {
    cx += p.x
    cy += p.y
  }
  cx /= points.length
  cy /= points.length
  return points.map(p => ({
    x: cx + (p.x - cx) * scale,
    y: cy + (p.y - cy) * scale,
  }))
}

function blurLayer(source: HTMLCanvasElement, blurPx: number): Uint8ClampedArray {
  const [tmp, ctx] = makeCanvas(source.width, source.height)
  if (blurPx > 0.25) ctx.filter = `blur(${blurPx.toFixed(1)}px)`
  ctx.drawImage(source, 0, 0)
  return ctx.getImageData(0, 0, tmp.width, tmp.height).data
}

function packRgbaChannels(
  width: number,
  height: number,
  rAlpha: Uint8ClampedArray,
  gAlpha: Uint8ClampedArray,
  bAlpha: Uint8ClampedArray,
  aAlpha: Uint8ClampedArray,
): HTMLCanvasElement {
  const [out, ctx] = makeCanvas(width, height)
  const imageData = ctx.createImageData(width, height)
  const dst = imageData.data
  const pixels = width * height
  for (let i = 0; i < pixels; i++) {
    const p = i * 4
    // 从各单通道灰度/alpha 层读取 alpha 通道 (offset + 3)
    dst[p] = rAlpha[p + 3]
    dst[p + 1] = gAlpha[p + 3]
    dst[p + 2] = bAlpha[p + 3]
    dst[p + 3] = aAlpha[p + 3]
  }
  ctx.putImageData(imageData, 0, 0)
  return out
}

function drawBlushChannel(
  width: number,
  height: number,
  face: PortraitFaceAnalysis,
  style: BlushStyle,
  leftEyePoly: Point2D[],
  rightEyePoly: Point2D[],
): Uint8ClampedArray {
  const [canvas, ctx] = makeCanvas(width, height)
  const scale = face.scale
  const lm = face.landmarks
  const pt = (idx: number) => toPixel(lm[idx], width, height)
  const { rightAxis, downAxis, eyeDistance } = face
  const unit = eyeDistance

  const drawSoftEllipse = (cx: number, cy: number, rx: number, ry: number, angle: number, alpha: number) => {
    ctx.save()
    ctx.translate(cx, cy)
    ctx.rotate(angle)
    ctx.scale(1, ry / Math.max(1, rx))
    const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, rx)
    grad.addColorStop(0, `rgba(255,255,255,${alpha})`)
    grad.addColorStop(0.52, `rgba(255,255,255,${alpha * 0.55})`)
    grad.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = grad
    ctx.beginPath()
    ctx.arc(0, 0, rx, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
  }

  const roll = Math.atan2(rightAxis.y, rightAxis.x)
  const leftCheek = lm[117] ? pt(117) : { x: face.leftEyeCenter.x - rightAxis.x * unit * 0.14, y: face.leftEyeCenter.y + downAxis.y * unit * 0.45 }
  const rightCheek = lm[346] ? pt(346) : { x: face.rightEyeCenter.x + rightAxis.x * unit * 0.14, y: face.rightEyeCenter.y + downAxis.y * unit * 0.45 }

  if (style === 'apple') {
    const lx = leftCheek.x + downAxis.x * unit * 0.16
    const ly = leftCheek.y + downAxis.y * unit * 0.16
    const rx = rightCheek.x + downAxis.x * unit * 0.16
    const ry = rightCheek.y + downAxis.y * unit * 0.16
    drawSoftEllipse(lx, ly, unit * 0.34, unit * 0.25, roll, 0.95)
    drawSoftEllipse(rx, ry, unit * 0.34, unit * 0.25, roll, 0.95)
  } else if (style === 'underEye') {
    const lx = face.leftEyeCenter.x + downAxis.x * unit * 0.26
    const ly = face.leftEyeCenter.y + downAxis.y * unit * 0.26
    const rx = face.rightEyeCenter.x + downAxis.x * unit * 0.26
    const ry = face.rightEyeCenter.y + downAxis.y * unit * 0.26
    drawSoftEllipse(lx, ly, unit * 0.38, unit * 0.17, roll, 0.95)
    drawSoftEllipse(rx, ry, unit * 0.38, unit * 0.17, roll, 0.95)
    // 鼻梁微醺连贯晕染
    const bridge = lm[197] ? pt(197) : face.noseTip
    drawSoftEllipse(bridge.x, bridge.y, unit * 0.28, unit * 0.11, roll, 0.42)
  } else {
    // 侧颊斜扫修颜
    const leftOuter = lm[123] ? pt(123) : leftCheek
    const rightOuter = lm[352] ? pt(352) : rightCheek
    drawSoftEllipse(leftOuter.x, leftOuter.y, unit * 0.36, unit * 0.2, roll - 0.42, 0.92)
    drawSoftEllipse(rightOuter.x, rightOuter.y, unit * 0.36, unit * 0.2, roll + 0.42, 0.92)
  }

  // 扣除眼眶防止腮红盖住眼睛
  ctx.globalCompositeOperation = 'destination-out'
  ctx.fillStyle = '#fff'
  tracePoly(ctx, expandPolygon(leftEyePoly, 1.32))
  ctx.fill()
  tracePoly(ctx, expandPolygon(rightEyePoly, 1.32))
  ctx.fill()

  return blurLayer(canvas, Math.max(2, scale * 0.015))
}

/**
 * 基于 478 点人脸关键点生成 3 张 RGBA 语义软遮罩纹理，用于 GPU 实时皮肤精修、局部提亮与自然融合妆容。
 */
export function buildPortraitMasks(
  imageWidth: number,
  imageHeight: number,
  face: PortraitFaceAnalysis | null,
  blushStyle: BlushStyle,
): PortraitMaskSet {
  const maxMaskEdge = 768
  const ratio = Math.min(1, maxMaskEdge / Math.max(1, imageWidth, imageHeight))
  const width = Math.max(64, Math.round(imageWidth * ratio))
  const height = Math.max(64, Math.round(imageHeight * ratio))

  const empty = new Uint8ClampedArray(width * height * 4)
  if (!face) {
    return {
      width,
      height,
      maskA: packRgbaChannels(width, height, empty, empty, empty, empty),
      maskB: packRgbaChannels(width, height, empty, empty, empty, empty),
      maskC: packRgbaChannels(width, height, empty, empty, empty, empty),
    }
  }

  // 构造缩放到 mask 分辨率的临时 face 指标
  const scaledFace: PortraitFaceAnalysis = {
    ...face,
    center: { x: face.center.x * ratio, y: face.center.y * ratio },
    width: face.width * ratio,
    height: face.height * ratio,
    scale: face.scale * ratio,
    leftEyeCenter: { x: face.leftEyeCenter.x * ratio, y: face.leftEyeCenter.y * ratio },
    rightEyeCenter: { x: face.rightEyeCenter.x * ratio, y: face.rightEyeCenter.y * ratio },
    eyeDistance: face.eyeDistance * ratio,
    noseTip: { x: face.noseTip.x * ratio, y: face.noseTip.y * ratio },
    mouthCenter: { x: face.mouthCenter.x * ratio, y: face.mouthCenter.y * ratio },
    chinPoint: { x: face.chinPoint.x * ratio, y: face.chinPoint.y * ratio },
    foreheadTop: { x: face.foreheadTop.x * ratio, y: face.foreheadTop.y * ratio },
  }

  const lm = scaledFace.landmarks
  const { rightAxis, downAxis, eyeDistance, scale } = scaledFace
  const upAxis = { x: -downAxis.x, y: -downAxis.y }

  const faceOval = polyFromIndices(lm, FACE_OVAL_INDICES, width, height)
  const leftEyePoly = polyFromIndices(lm, LEFT_EYE_INDICES, width, height)
  const rightEyePoly = polyFromIndices(lm, RIGHT_EYE_INDICES, width, height)
  const leftBrowPoly = polyFromIndices(lm, LEFT_BROW_INDICES, width, height)
  const rightBrowPoly = polyFromIndices(lm, RIGHT_BROW_INDICES, width, height)
  const lipsOuter = polyFromIndices(lm, LIPS_OUTER_INDICES, width, height)
  const lipsInner = polyFromIndices(lm, LIPS_INNER_INDICES, width, height)

  // 1. 皮肤遮罩（脸部轮廓 + 柔顺颈肩延展，精确扣除眼、眉、唇）
  const [skinC, skinCtx] = makeCanvas(width, height)
  skinCtx.fillStyle = '#fff'
  tracePoly(skinCtx, expandPolygon(faceOval, 1.03))
  skinCtx.fill()
  // 向颈部下方柔和延伸（着色器内结合肤色门控自动排除衣领与头发）
  const leftJaw = toPixel(lm[172], width, height)
  const rightJaw = toPixel(lm[397], width, height)
  const neckDepth = scaledFace.height * 0.62
  const neckGrad = skinCtx.createLinearGradient(
    scaledFace.chinPoint.x,
    scaledFace.chinPoint.y - scaledFace.height * 0.08,
    scaledFace.chinPoint.x + downAxis.x * neckDepth,
    scaledFace.chinPoint.y + downAxis.y * neckDepth,
  )
  neckGrad.addColorStop(0, 'rgba(255,255,255,0.92)')
  neckGrad.addColorStop(0.7, 'rgba(255,255,255,0.55)')
  neckGrad.addColorStop(1, 'rgba(255,255,255,0)')
  skinCtx.fillStyle = neckGrad
  tracePoly(skinCtx, [
    leftJaw,
    rightJaw,
    { x: rightJaw.x + downAxis.x * neckDepth + rightAxis.x * scaledFace.width * 0.25, y: rightJaw.y + downAxis.y * neckDepth + rightAxis.y * scaledFace.width * 0.25 },
    { x: leftJaw.x + downAxis.x * neckDepth - rightAxis.x * scaledFace.width * 0.25, y: leftJaw.y + downAxis.y * neckDepth - rightAxis.y * scaledFace.width * 0.25 },
  ])
  skinCtx.fill()
  // 扣除眼睛与嘴唇保护区；眉毛与刘海由着色器 YCbCr 肤色置信度平滑屏蔽，避免眉周出现边界亮晕
  skinCtx.globalCompositeOperation = 'destination-out'
  skinCtx.fillStyle = '#fff'
  tracePoly(skinCtx, expandPolygon(leftEyePoly, 1.16))
  skinCtx.fill()
  tracePoly(skinCtx, expandPolygon(rightEyePoly, 1.16))
  skinCtx.fill()
  tracePoly(skinCtx, expandPolygon(lipsOuter, 1.04))
  skinCtx.fill()
  const skinAlpha = blurLayer(skinC, Math.max(3.5, scale * 0.036))

  // 2. 眼睛提亮遮罩
  const [eyeC, eyeCtx] = makeCanvas(width, height)
  eyeCtx.fillStyle = '#fff'
  tracePoly(eyeCtx, leftEyePoly)
  eyeCtx.fill()
  tracePoly(eyeCtx, rightEyePoly)
  eyeCtx.fill()
  const eyeAlpha = blurLayer(eyeC, Math.max(1, eyeDistance * 0.025))

  // 3. 黑眼圈/泪沟新月遮罩
  const [darkC, darkCtx] = makeCanvas(width, height)
  darkCtx.fillStyle = '#fff'
  for (const lowerIdx of [LEFT_EYE_LOWER_INDICES, RIGHT_EYE_LOWER_INDICES]) {
    const lower = polyFromIndices(lm, lowerIdx, width, height)
    const upperBand = lower.map(p => ({ x: p.x + downAxis.x * eyeDistance * 0.06, y: p.y + downAxis.y * eyeDistance * 0.06 }))
    const lowerBand = [...lower].reverse().map((p, i, arr) => {
      const t = arr.length > 1 ? i / (arr.length - 1) : 0.5
      const arch = Math.sin(Math.PI * t)
      const depth = eyeDistance * (0.14 + 0.2 * arch)
      return { x: p.x + downAxis.x * depth, y: p.y + downAxis.y * depth }
    })
    tracePoly(darkCtx, [...upperBand, ...lowerBand])
    darkCtx.fill()
  }
  darkCtx.globalCompositeOperation = 'destination-out'
  tracePoly(darkCtx, expandPolygon(leftEyePoly, 1.16))
  darkCtx.fill()
  tracePoly(darkCtx, expandPolygon(rightEyePoly, 1.16))
  darkCtx.fill()
  const darkCircleAlpha = blurLayer(darkC, Math.max(2.5, eyeDistance * 0.075))

  // 4. 眉毛遮罩
  const [browC, browCtx] = makeCanvas(width, height)
  browCtx.fillStyle = '#fff'
  tracePoly(browCtx, leftBrowPoly)
  browCtx.fill()
  tracePoly(browCtx, rightBrowPoly)
  browCtx.fill()
  const browAlpha = blurLayer(browC, Math.max(1.2, eyeDistance * 0.032))

  // 5. 嘴唇遮罩（外唇扣除内唇张口）
  const [lipC, lipCtx] = makeCanvas(width, height)
  lipCtx.fillStyle = '#fff'
  tracePoly(lipCtx, lipsOuter)
  lipCtx.fill()
  lipCtx.globalCompositeOperation = 'destination-out'
  tracePoly(lipCtx, expandPolygon(lipsInner, 0.94))
  lipCtx.fill()
  const lipAlpha = blurLayer(lipC, Math.max(1, eyeDistance * 0.024))

  // 6. 牙齿遮罩（内唇区域）
  const [teethC, teethCtx] = makeCanvas(width, height)
  teethCtx.fillStyle = '#fff'
  tracePoly(teethCtx, expandPolygon(lipsInner, 0.96))
  teethCtx.fill()
  const teethAlpha = blurLayer(teethC, Math.max(0.8, eyeDistance * 0.015))

  // 7. 腮红遮罩
  const blushAlpha = drawBlushChannel(width, height, scaledFace, blushStyle, leftEyePoly, rightEyePoly)

  // 8. 眼影遮罩（上眼睑向眉下柔和延伸，扣除眼球）
  const [shadowC, shadowCtx] = makeCanvas(width, height)
  shadowCtx.fillStyle = '#fff'
  for (const upperIdx of [LEFT_EYE_UPPER_INDICES, RIGHT_EYE_UPPER_INDICES]) {
    const upper = polyFromIndices(lm, upperIdx, width, height)
    const lifted = [...upper].reverse().map((p, i, arr) => {
      const t = arr.length > 1 ? i / (arr.length - 1) : 0.5
      const lift = eyeDistance * (0.1 + 0.14 * Math.sin(Math.PI * t))
      return { x: p.x + upAxis.x * lift, y: p.y + upAxis.y * lift }
    })
    tracePoly(shadowCtx, [...upper, ...lifted])
    shadowCtx.fill()
  }
  shadowCtx.globalCompositeOperation = 'destination-out'
  tracePoly(shadowCtx, expandPolygon(leftEyePoly, 1.02))
  shadowCtx.fill()
  tracePoly(shadowCtx, expandPolygon(rightEyePoly, 1.02))
  shadowCtx.fill()
  const eyeShadowAlpha = blurLayer(shadowC, Math.max(2, eyeDistance * 0.065))

  // 9. 眼线遮罩（紧贴上眼睑边缘）
  const [linerC, linerCtx] = makeCanvas(width, height)
  linerCtx.strokeStyle = '#fff'
  linerCtx.lineCap = 'round'
  linerCtx.lineJoin = 'round'
  linerCtx.lineWidth = Math.max(1.5, eyeDistance * 0.048)
  for (const upperIdx of [LEFT_EYE_UPPER_INDICES, RIGHT_EYE_UPPER_INDICES]) {
    const pts = polyFromIndices(lm, upperIdx, width, height)
    const nudged = pts.map(p => ({ x: p.x + upAxis.x * eyeDistance * 0.015, y: p.y + upAxis.y * eyeDistance * 0.015 }))
    tracePoly(linerCtx, nudged, false)
    linerCtx.stroke()
  }
  linerCtx.globalCompositeOperation = 'destination-out'
  linerCtx.fillStyle = '#fff'
  tracePoly(linerCtx, expandPolygon(leftEyePoly, 0.96))
  linerCtx.fill()
  tracePoly(linerCtx, expandPolygon(rightEyePoly, 0.96))
  linerCtx.fill()
  const eyelinerAlpha = blurLayer(linerC, Math.max(0.8, eyeDistance * 0.018))

  // 10. 鼻梁与 T 区立体高光遮罩
  const [hiC, hiCtx] = makeCanvas(width, height)
  const bridge = polyFromIndices(lm, NOSE_BRIDGE_INDICES, width, height)
  hiCtx.strokeStyle = 'rgba(255,255,255,0.95)'
  hiCtx.lineCap = 'round'
  hiCtx.lineWidth = Math.max(2.5, eyeDistance * 0.12)
  tracePoly(hiCtx, bridge, false)
  hiCtx.stroke()
  // 眉心额头与下巴柔光点
  const browMid = toPixel(lm[9], width, height)
  for (const [pt, rad, alpha] of [
    [{ x: browMid.x + upAxis.x * eyeDistance * 0.24, y: browMid.y + upAxis.y * eyeDistance * 0.24 }, eyeDistance * 0.22, 0.55],
    [scaledFace.chinPoint, eyeDistance * 0.16, 0.45],
    [scaledFace.noseTip, eyeDistance * 0.11, 0.85],
  ] as const) {
    const grad = hiCtx.createRadialGradient(pt.x, pt.y, 0, pt.x, pt.y, rad)
    grad.addColorStop(0, `rgba(255,255,255,${alpha})`)
    grad.addColorStop(1, 'rgba(255,255,255,0)')
    hiCtx.fillStyle = grad
    hiCtx.beginPath()
    hiCtx.arc(pt.x, pt.y, rad, 0, Math.PI * 2)
    hiCtx.fill()
  }
  const highlightAlpha = blurLayer(hiC, Math.max(2.2, eyeDistance * 0.06))

  // 11. 侧影修容遮罩（鼻梁两侧 + 双颊下颌线外缘）
  const [contourC, contourCtx] = makeCanvas(width, height)
  contourCtx.strokeStyle = 'rgba(255,255,255,0.85)'
  contourCtx.lineCap = 'round'
  contourCtx.lineWidth = Math.max(2.5, eyeDistance * 0.11)
  // 鼻影两侧
  for (const side of [-1, 1]) {
    const offset = eyeDistance * 0.14 * side
    const sidePts = bridge.map(p => ({ x: p.x + rightAxis.x * offset, y: p.y + rightAxis.y * offset }))
    tracePoly(contourCtx, sidePts, false)
    contourCtx.stroke()
  }
  // 两侧颧下/下颌修容带
  contourCtx.lineWidth = Math.max(4, scale * 0.075)
  const leftContour = polyFromIndices(lm, [234, 93, 132, 58, 172, 136], width, height)
  const rightContour = polyFromIndices(lm, [454, 323, 361, 288, 397, 365], width, height)
  tracePoly(contourCtx, leftContour, false)
  contourCtx.stroke()
  tracePoly(contourCtx, rightContour, false)
  contourCtx.stroke()
  // 限制修容在脸部范围附近
  const contourAlpha = blurLayer(contourC, Math.max(3, scale * 0.032))

  // 12. 唇部水光高光遮罩
  const [glossC, glossCtx] = makeCanvas(width, height)
  const lowerLipMid = toPixel(lm[15], width, height)
  const upperLipCupid = toPixel(lm[0], width, height)
  const glossGrad = glossCtx.createRadialGradient(
    lowerLipMid.x,
    lowerLipMid.y,
    0,
    lowerLipMid.x,
    lowerLipMid.y,
    eyeDistance * 0.19,
  )
  glossGrad.addColorStop(0, 'rgba(255,255,255,0.95)')
  glossGrad.addColorStop(1, 'rgba(255,255,255,0)')
  glossCtx.fillStyle = glossGrad
  glossCtx.beginPath()
  glossCtx.arc(lowerLipMid.x, lowerLipMid.y, eyeDistance * 0.19, 0, Math.PI * 2)
  glossCtx.fill()

  const cupidGrad = glossCtx.createRadialGradient(
    upperLipCupid.x,
    upperLipCupid.y,
    0,
    upperLipCupid.x,
    upperLipCupid.y,
    eyeDistance * 0.1,
  )
  cupidGrad.addColorStop(0, 'rgba(255,255,255,0.65)')
  cupidGrad.addColorStop(1, 'rgba(255,255,255,0)')
  glossCtx.fillStyle = cupidGrad
  glossCtx.beginPath()
  glossCtx.arc(upperLipCupid.x, upperLipCupid.y, eyeDistance * 0.1, 0, Math.PI * 2)
  glossCtx.fill()
  const glossAlpha = blurLayer(glossC, Math.max(1.2, eyeDistance * 0.024))

  return {
    width,
    height,
    maskA: packRgbaChannels(width, height, skinAlpha, eyeAlpha, darkCircleAlpha, browAlpha),
    maskB: packRgbaChannels(width, height, lipAlpha, teethAlpha, blushAlpha, eyeShadowAlpha),
    maskC: packRgbaChannels(width, height, eyelinerAlpha, highlightAlpha, contourAlpha, glossAlpha),
  }
}
