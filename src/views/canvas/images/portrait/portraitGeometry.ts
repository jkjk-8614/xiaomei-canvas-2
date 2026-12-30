import type { PortraitParams } from './portraitParams'

export interface NormalizedPoint {
  x: number
  y: number
  z?: number
  visibility?: number
}

export interface Point2D {
  x: number
  y: number
}

export interface PortraitFaceAnalysis {
  index: number
  landmarks: ReadonlyArray<NormalizedPoint>
  /** 包围盒（归一化坐标 0..1） */
  box: { minX: number; minY: number; maxX: number; maxY: number; width: number; height: number }
  /** 像素空间下的脸部中心、宽、高与特征基轴 */
  center: Point2D
  width: number
  height: number
  scale: number
  rightAxis: Point2D
  downAxis: Point2D
  leftEyeCenter: Point2D
  rightEyeCenter: Point2D
  eyeDistance: number
  noseTip: Point2D
  mouthCenter: Point2D
  chinPoint: Point2D
  foreheadTop: Point2D
}

export interface PortraitPoseAnalysis {
  landmarks: ReadonlyArray<NormalizedPoint>
  hasTorso: boolean
  hasLegs: boolean
  shoulderCenter: Point2D
  hipCenter: Point2D
  leftShoulder: Point2D
  rightShoulder: Point2D
  leftElbow?: Point2D
  rightElbow?: Point2D
  leftHip?: Point2D
  rightHip?: Point2D
  leftKnee?: Point2D
  rightKnee?: Point2D
  leftAnkle?: Point2D
  rightAnkle?: Point2D
  shoulderWidth: number
  torsoHeight: number
}

export interface PortraitViewTransform {
  /** 相对于 100% 原图像素的缩放倍率 */
  zoom: number
  /** 舞台中心到图像中心的偏移（CSS px） */
  offsetX: number
  offsetY: number
}

// MediaPipe Canonical 468/478 FaceMesh 公开拓扑索引
export const FACE_OVAL_INDICES = [
  10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377,
  152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109,
] as const

export const LEFT_EYE_INDICES = [
  33, 246, 161, 160, 159, 158, 157, 173, 133, 155, 154, 153, 145, 144, 163, 7,
] as const

export const RIGHT_EYE_INDICES = [
  263, 466, 388, 387, 386, 385, 384, 398, 362, 382, 381, 380, 374, 373, 390, 249,
] as const

export const LEFT_EYE_UPPER_INDICES = [33, 246, 161, 160, 159, 158, 157, 173, 133] as const
export const RIGHT_EYE_UPPER_INDICES = [263, 466, 388, 387, 386, 385, 384, 398, 362] as const
export const LEFT_EYE_LOWER_INDICES = [33, 7, 163, 144, 145, 153, 154, 155, 133] as const
export const RIGHT_EYE_LOWER_INDICES = [263, 249, 390, 373, 374, 380, 381, 382, 362] as const

export const LEFT_BROW_INDICES = [70, 63, 105, 66, 107, 55, 65, 52, 53, 46] as const
export const RIGHT_BROW_INDICES = [300, 293, 334, 296, 336, 285, 295, 282, 283, 276] as const

export const LIPS_OUTER_INDICES = [
  61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291, 375, 321, 405, 314, 17, 84, 181, 91, 146,
] as const

export const LIPS_INNER_INDICES = [
  78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308, 324, 318, 402, 317, 14, 87, 178, 88, 95,
] as const

export const NOSE_BRIDGE_INDICES = [168, 6, 197, 195, 5, 4] as const

export function toPixel(point: NormalizedPoint, width: number, height: number): Point2D {
  return { x: point.x * width, y: point.y * height }
}

export function averagePoints(
  landmarks: ReadonlyArray<NormalizedPoint>,
  indices: ReadonlyArray<number>,
  width: number,
  height: number,
): Point2D {
  let sx = 0
  let sy = 0
  let count = 0
  for (const idx of indices) {
    const pt = landmarks[idx]
    if (!pt) continue
    sx += pt.x * width
    sy += pt.y * height
    count++
  }
  return count ? { x: sx / count, y: sy / count } : { x: width * 0.5, y: height * 0.5 }
}

function pointAt(
  landmarks: ReadonlyArray<NormalizedPoint>,
  index: number,
  width: number,
  height: number,
  fallback: Point2D,
): Point2D {
  const pt = landmarks[index]
  return pt ? { x: pt.x * width, y: pt.y * height } : fallback
}

function normalizeVec(dx: number, dy: number, fallbackX: number, fallbackY: number): Point2D {
  const len = Math.hypot(dx, dy)
  if (len < 1e-5) return { x: fallbackX, y: fallbackY }
  return { x: dx / len, y: dy / len }
}

export function analyzePortraitFace(
  landmarks: ReadonlyArray<NormalizedPoint>,
  width: number,
  height: number,
  index = 0,
): PortraitFaceAnalysis | null {
  if (landmarks.length < 468 || width <= 0 || height <= 0) return null
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const pt of landmarks) {
    if (pt.x < minX) minX = pt.x
    if (pt.y < minY) minY = pt.y
    if (pt.x > maxX) maxX = pt.x
    if (pt.y > maxY) maxY = pt.y
  }
  const boxWidth = Math.max(0.01, maxX - minX)
  const boxHeight = Math.max(0.01, maxY - minY)
  const center = { x: ((minX + maxX) * 0.5) * width, y: ((minY + maxY) * 0.5) * height }
  const leftEyeCenter = landmarks[468]
    ? toPixel(landmarks[468], width, height)
    : averagePoints(landmarks, LEFT_EYE_INDICES, width, height)
  const rightEyeCenter = landmarks[473]
    ? toPixel(landmarks[473], width, height)
    : averagePoints(landmarks, RIGHT_EYE_INDICES, width, height)
  const rightAxis = normalizeVec(
    rightEyeCenter.x - leftEyeCenter.x,
    rightEyeCenter.y - leftEyeCenter.y,
    1,
    0,
  )
  const downAxis = { x: -rightAxis.y, y: rightAxis.x }
  const eyeDistance = Math.max(12, Math.hypot(rightEyeCenter.x - leftEyeCenter.x, rightEyeCenter.y - leftEyeCenter.y))
  const pixelWidth = boxWidth * width
  const pixelHeight = boxHeight * height
  const noseTip = pointAt(landmarks, 1, width, height, center)
  const mouthCenter = averagePoints(landmarks, LIPS_OUTER_INDICES, width, height)
  const chinPoint = pointAt(landmarks, 152, width, height, { x: center.x, y: maxY * height })
  const foreheadTop = pointAt(landmarks, 10, width, height, { x: center.x, y: minY * height })

  return {
    index,
    landmarks,
    box: { minX, minY, maxX, maxY, width: boxWidth, height: boxHeight },
    center,
    width: pixelWidth,
    height: pixelHeight,
    scale: Math.max(pixelWidth, pixelHeight, eyeDistance * 2.1),
    rightAxis,
    downAxis,
    leftEyeCenter,
    rightEyeCenter,
    eyeDistance,
    noseTip,
    mouthCenter,
    chinPoint,
    foreheadTop,
  }
}

export function analyzePortraitPose(
  landmarks: ReadonlyArray<NormalizedPoint>,
  width: number,
  height: number,
): PortraitPoseAnalysis | null {
  if (landmarks.length < 29 || width <= 0 || height <= 0) return null
  const visible = (idx: number, threshold = 0.35) => {
    const pt = landmarks[idx]
    return pt && (pt.visibility === undefined || pt.visibility >= threshold) ? toPixel(pt, width, height) : undefined
  }
  const leftShoulder = visible(11)
  const rightShoulder = visible(12)
  if (!leftShoulder || !rightShoulder) return null
  const leftHip = visible(23)
  const rightHip = visible(24)
  const leftElbow = visible(13, 0.25)
  const rightElbow = visible(14, 0.25)
  const leftKnee = visible(25, 0.25)
  const rightKnee = visible(26, 0.25)
  const leftAnkle = visible(27, 0.2)
  const rightAnkle = visible(28, 0.2)

  const shoulderCenter = {
    x: (leftShoulder.x + rightShoulder.x) * 0.5,
    y: (leftShoulder.y + rightShoulder.y) * 0.5,
  }
  const shoulderWidth = Math.max(20, Math.hypot(rightShoulder.x - leftShoulder.x, rightShoulder.y - leftShoulder.y))
  const hasTorso = Boolean(leftHip && rightHip)
  const hipCenter = leftHip && rightHip
    ? { x: (leftHip.x + rightHip.x) * 0.5, y: (leftHip.y + rightHip.y) * 0.5 }
    : { x: shoulderCenter.x, y: Math.min(height * 0.92, shoulderCenter.y + shoulderWidth * 1.45) }
  const torsoHeight = Math.max(shoulderWidth * 0.85, Math.abs(hipCenter.y - shoulderCenter.y))
  const hasLegs = Boolean(hasTorso && (leftKnee || rightKnee))

  return {
    landmarks,
    hasTorso,
    hasLegs,
    shoulderCenter,
    hipCenter,
    leftShoulder,
    rightShoulder,
    leftElbow,
    rightElbow,
    leftHip,
    rightHip,
    leftKnee,
    rightKnee,
    leftAnkle,
    rightAnkle,
    shoulderWidth,
    torsoHeight,
  }
}

export function evaluatePortraitStatus(faceCount: number, detecting: boolean, error?: string): {
  headline: string
  suitable: boolean
} {
  if (error) return { headline: '检测未完成', suitable: false }
  if (detecting) return { headline: '正在检测人像…', suitable: false }
  if (faceCount <= 0) return { headline: '未检测到人脸', suitable: false }
  return {
    headline: `适合精修 · 检测到 ${faceCount} 张脸`,
    suitable: true,
  }
}

export function computePortraitView(
  mode: 'full' | 'face',
  imageWidth: number,
  imageHeight: number,
  stageWidth: number,
  stageHeight: number,
  face?: PortraitFaceAnalysis | null,
): PortraitViewTransform {
  if (imageWidth <= 0 || imageHeight <= 0 || stageWidth <= 0 || stageHeight <= 0) {
    return { zoom: 1, offsetX: 0, offsetY: 0 }
  }
  const padW = Math.max(120, stageWidth - 36)
  const padH = Math.max(120, stageHeight - 36)
  const fitZoom = Math.min(padW / imageWidth, padH / imageHeight)

  if (mode === 'full' || !face) {
    return { zoom: fitZoom, offsetX: 0, offsetY: 0 }
  }

  // 人脸特写视角：给头顶、发丝和肩颈留出自然构图边距
  const focusW = Math.max(face.width * 2.15, imageWidth * 0.16)
  const focusH = Math.max(face.height * 2.05, imageHeight * 0.16)
  const rawZoom = Math.min(stageWidth / focusW, stageHeight / focusH)
  const zoom = Math.max(fitZoom, Math.min(8, rawZoom))

  const targetX = face.center.x
  const targetY = face.center.y - face.height * 0.04
  const rawOffsetX = (imageWidth * 0.5 - targetX) * zoom
  const rawOffsetY = (imageHeight * 0.5 - targetY) * zoom

  // 避免平移过度导致画面大半空白
  const maxPanX = Math.max(0, (imageWidth * zoom - stageWidth) * 0.5) + stageWidth * 0.18
  const maxPanY = Math.max(0, (imageHeight * zoom - stageHeight) * 0.5) + stageHeight * 0.18
  return {
    zoom,
    offsetX: Math.max(-maxPanX, Math.min(maxPanX, rawOffsetX)),
    offsetY: Math.max(-maxPanY, Math.min(maxPanY, rawOffsetY)),
  }
}

export function clampZoom(zoom: number, minZoom = 0.15, maxZoom = 8): number {
  return Math.max(minZoom, Math.min(maxZoom, zoom))
}

interface RadialScaleOp {
  kind: 'scale'
  cx: number
  cy: number
  radius: number
  strength: number // 正值放大，负值缩小
}

interface PushOp {
  kind: 'push'
  cx: number
  cy: number
  dx: number
  dy: number
  radius: number
}

type LocalWarpOp = RadialScaleOp | PushOp

function pushTowards(
  ops: LocalWarpOp[],
  from: Point2D,
  to: Point2D,
  amount: number,
  radius: number,
) {
  if (Math.abs(amount) < 1e-4 || radius <= 1) return
  const dir = normalizeVec(to.x - from.x, to.y - from.y, 0, 0)
  ops.push({
    kind: 'push',
    cx: from.x,
    cy: from.y,
    dx: dir.x * amount,
    dy: dir.y * amount,
    radius,
  })
}

function pushAlongAxis(
  ops: LocalWarpOp[],
  center: Point2D,
  axis: Point2D,
  amount: number,
  radius: number,
) {
  if (Math.abs(amount) < 1e-4 || radius <= 1) return
  ops.push({
    kind: 'push',
    cx: center.x,
    cy: center.y,
    dx: axis.x * amount,
    dy: axis.y * amount,
    radius,
  })
}

export function hasGeometryWarp(params: PortraitParams): boolean {
  return Boolean(
    params.eyeEnlarge ||
    params.eyeDistance ||
    params.eyeTilt ||
    params.eyeHeight ||
    params.browHeight ||
    params.browDistance ||
    params.browThickness ||
    params.browArch ||
    params.noseSlim ||
    params.noseWing ||
    params.noseLength ||
    params.noseTip ||
    params.mouthSize ||
    params.mouthWidth ||
    params.mouthSmile ||
    params.lipThickness ||
    params.philtrum ||
    params.faceSlim ||
    params.faceSmall ||
    params.cheekboneSlim ||
    params.jawSlim ||
    params.chinLength ||
    params.foreheadHeight ||
    params.bodySlim ||
    params.legLengthen ||
    params.waistSlim ||
    params.headSmall ||
    params.armSlim ||
    params.shoulderAdjust,
  )
}

export function buildWarpOperations(
  width: number,
  height: number,
  face: PortraitFaceAnalysis | null,
  pose: PortraitPoseAnalysis | null,
  params: PortraitParams,
): { ops: LocalWarpOp[]; legStretch?: { yStart: number; yEnd: number; strength: number } } {
  const ops: LocalWarpOp[] = []

  if (face) {
    const lm = face.landmarks
    const pt = (idx: number, fb = face.center) => pointAt(lm, idx, width, height, fb)
    const { rightAxis, downAxis, eyeDistance, scale } = face
    const upAxis = { x: -downAxis.x, y: -downAxis.y }
    const leftAxis = { x: -rightAxis.x, y: -rightAxis.y }

    // 1. 眼睛
    if (params.eyeEnlarge) {
      const s = (params.eyeEnlarge / 100) * 0.24
      const r = eyeDistance * 0.44
      ops.push({ kind: 'scale', cx: face.leftEyeCenter.x, cy: face.leftEyeCenter.y, radius: r, strength: s })
      ops.push({ kind: 'scale', cx: face.rightEyeCenter.x, cy: face.rightEyeCenter.y, radius: r, strength: s })
    }
    if (params.eyeDistance) {
      const shift = (params.eyeDistance / 100) * eyeDistance * 0.085
      const r = eyeDistance * 0.48
      pushAlongAxis(ops, face.leftEyeCenter, leftAxis, shift, r)
      pushAlongAxis(ops, face.rightEyeCenter, rightAxis, shift, r)
    }
    if (params.eyeTilt) {
      const shift = (params.eyeTilt / 100) * eyeDistance * 0.08
      const r = eyeDistance * 0.34
      pushAlongAxis(ops, pt(33, face.leftEyeCenter), upAxis, shift, r)
      pushAlongAxis(ops, pt(263, face.rightEyeCenter), upAxis, shift, r)
    }
    if (params.eyeHeight) {
      const shift = (params.eyeHeight / 100) * eyeDistance * 0.055
      const r = eyeDistance * 0.28
      pushAlongAxis(ops, pt(159, face.leftEyeCenter), upAxis, shift, r)
      pushAlongAxis(ops, pt(145, face.leftEyeCenter), downAxis, shift, r)
      pushAlongAxis(ops, pt(386, face.rightEyeCenter), upAxis, shift, r)
      pushAlongAxis(ops, pt(374, face.rightEyeCenter), downAxis, shift, r)
    }

    // 2. 眉毛
    const leftBrow = averagePoints(lm, LEFT_BROW_INDICES, width, height)
    const rightBrow = averagePoints(lm, RIGHT_BROW_INDICES, width, height)
    if (params.browHeight) {
      const shift = (params.browHeight / 100) * eyeDistance * 0.09
      const r = eyeDistance * 0.46
      pushAlongAxis(ops, leftBrow, upAxis, shift, r)
      pushAlongAxis(ops, rightBrow, upAxis, shift, r)
    }
    if (params.browDistance) {
      const shift = (params.browDistance / 100) * eyeDistance * 0.08
      const r = eyeDistance * 0.42
      pushAlongAxis(ops, pt(107, leftBrow), leftAxis, shift, r)
      pushAlongAxis(ops, pt(336, rightBrow), rightAxis, shift, r)
    }
    if (params.browThickness) {
      const shift = (params.browThickness / 100) * eyeDistance * 0.045
      const r = eyeDistance * 0.26
      pushAlongAxis(ops, pt(105, leftBrow), upAxis, shift, r)
      pushAlongAxis(ops, pt(52, leftBrow), downAxis, shift, r)
      pushAlongAxis(ops, pt(334, rightBrow), upAxis, shift, r)
      pushAlongAxis(ops, pt(282, rightBrow), downAxis, shift, r)
    }
    if (params.browArch) {
      const shift = (params.browArch / 100) * eyeDistance * 0.08
      const r = eyeDistance * 0.34
      pushAlongAxis(ops, pt(70, leftBrow), upAxis, shift, r)
      pushAlongAxis(ops, pt(300, rightBrow), upAxis, shift, r)
    }

    // 3. 鼻子
    if (params.noseSlim) {
      const amt = (params.noseSlim / 100) * eyeDistance * 0.085
      const r = eyeDistance * 0.38
      const bridgeMid = pt(6, face.noseTip)
      pushTowards(ops, pt(198, face.noseTip), bridgeMid, amt, r)
      pushTowards(ops, pt(420, face.noseTip), bridgeMid, amt, r)
    }
    if (params.noseWing) {
      const amt = (params.noseWing / 100) * eyeDistance * 0.1
      const r = eyeDistance * 0.34
      pushTowards(ops, pt(129, face.noseTip), face.noseTip, amt, r)
      pushTowards(ops, pt(358, face.noseTip), face.noseTip, amt, r)
    }
    if (params.noseLength) {
      const shift = (params.noseLength / 100) * eyeDistance * 0.11
      const r = eyeDistance * 0.44
      pushAlongAxis(ops, face.noseTip, downAxis, shift, r)
      pushAlongAxis(ops, pt(2, face.noseTip), downAxis, shift * 0.75, r * 0.85)
    }
    if (params.noseTip) {
      const s = (-params.noseTip / 100) * 0.18
      ops.push({ kind: 'scale', cx: face.noseTip.x, cy: face.noseTip.y, radius: eyeDistance * 0.32, strength: s })
    }

    // 4. 嘴唇
    const leftCorner = pt(61, face.mouthCenter)
    const rightCorner = pt(291, face.mouthCenter)
    const upperLip = pt(0, face.mouthCenter)
    const lowerLip = pt(17, face.mouthCenter)
    if (params.mouthSize) {
      const s = (params.mouthSize / 100) * 0.22
      ops.push({
        kind: 'scale',
        cx: face.mouthCenter.x,
        cy: face.mouthCenter.y,
        radius: eyeDistance * 0.56,
        strength: s,
      })
    }
    if (params.mouthWidth) {
      const shift = (params.mouthWidth / 100) * eyeDistance * 0.11
      const r = eyeDistance * 0.34
      pushAlongAxis(ops, leftCorner, leftAxis, shift, r)
      pushAlongAxis(ops, rightCorner, rightAxis, shift, r)
    }
    if (params.mouthSmile) {
      const lift = (params.mouthSmile / 100) * eyeDistance * 0.09
      const out = (params.mouthSmile / 100) * eyeDistance * 0.035
      const r = eyeDistance * 0.32
      ops.push({
        kind: 'push',
        cx: leftCorner.x,
        cy: leftCorner.y,
        dx: upAxis.x * lift + leftAxis.x * out,
        dy: upAxis.y * lift + leftAxis.y * out,
        radius: r,
      })
      ops.push({
        kind: 'push',
        cx: rightCorner.x,
        cy: rightCorner.y,
        dx: upAxis.x * lift + rightAxis.x * out,
        dy: upAxis.y * lift + rightAxis.y * out,
        radius: r,
      })
    }
    if (params.lipThickness) {
      const shift = (params.lipThickness / 100) * eyeDistance * 0.06
      const r = eyeDistance * 0.3
      pushAlongAxis(ops, upperLip, upAxis, shift, r)
      pushAlongAxis(ops, lowerLip, downAxis, shift, r)
    }
    if (params.philtrum) {
      const shift = (params.philtrum / 100) * eyeDistance * 0.08
      const r = eyeDistance * 0.44
      pushAlongAxis(ops, face.mouthCenter, downAxis, shift, r)
    }

    // 5. 脸型（沿人脸自身坐标系精准收窄，平滑不扭曲背景）
    if (params.faceSlim) {
      const amt = (params.faceSlim / 100) * scale * 0.075
      const r = scale * 0.42
      const target = {
        x: face.noseTip.x + downAxis.x * scale * 0.14,
        y: face.noseTip.y + downAxis.y * scale * 0.14,
      }
      pushTowards(ops, pt(132, face.center), target, amt * 0.9, r)
      pushTowards(ops, pt(361, face.center), target, amt * 0.9, r)
      pushTowards(ops, pt(172, face.center), face.mouthCenter, amt, r * 0.9)
      pushTowards(ops, pt(397, face.center), face.mouthCenter, amt, r * 0.9)
    }
    if (params.faceSmall) {
      const s = -(params.faceSmall / 100) * 0.12
      ops.push({ kind: 'scale', cx: face.center.x, cy: face.center.y, radius: scale * 0.78, strength: s })
    }
    if (params.cheekboneSlim) {
      const amt = (params.cheekboneSlim / 100) * scale * 0.065
      const r = scale * 0.34
      pushTowards(ops, pt(234, face.center), face.noseTip, amt, r)
      pushTowards(ops, pt(454, face.center), face.noseTip, amt, r)
    }
    if (params.jawSlim) {
      const amt = (params.jawSlim / 100) * scale * 0.07
      const r = scale * 0.35
      pushTowards(ops, pt(136, face.center), face.chinPoint, amt, r)
      pushTowards(ops, pt(365, face.center), face.chinPoint, amt, r)
      pushTowards(ops, pt(150, face.center), face.chinPoint, amt * 0.75, r * 0.85)
      pushTowards(ops, pt(379, face.center), face.chinPoint, amt * 0.75, r * 0.85)
    }
    if (params.chinLength) {
      const shift = (params.chinLength / 100) * scale * 0.08
      pushAlongAxis(ops, face.chinPoint, downAxis, shift, scale * 0.38)
    }
    if (params.foreheadHeight) {
      // 正值抬高发际线（额头变宽阔），负值压低发际线
      const shift = (params.foreheadHeight / 100) * scale * 0.075
      pushAlongAxis(ops, face.foreheadTop, upAxis, shift, scale * 0.48)
    }
    if (params.headSmall) {
      const s = -(params.headSmall / 100) * 0.15
      ops.push({
        kind: 'scale',
        cx: face.center.x - downAxis.x * scale * 0.12,
        cy: face.center.y - downAxis.y * scale * 0.12,
        radius: scale * 0.92,
        strength: s,
      })
    }
  } else if (params.headSmall) {
    const s = -(params.headSmall / 100) * 0.12
    ops.push({ kind: 'scale', cx: width * 0.5, cy: height * 0.22, radius: Math.min(width, height) * 0.28, strength: s })
  }

  // 6. 身材塑形（有 Pose 优先按精准姿态骨骼，无 Pose 时按人脸位置或画幅中心平稳推算）
  const torsoCenterX = pose
    ? (pose.shoulderCenter.x + pose.hipCenter.x) * 0.5
    : face
      ? face.center.x
      : width * 0.5
  const torsoTopY = pose
    ? pose.shoulderCenter.y
    : face
      ? Math.min(height * 0.85, face.chinPoint.y + face.height * 0.25)
      : height * 0.34
  const torsoWidth = pose
    ? pose.shoulderWidth
    : face
      ? face.width * 2.2
      : width * 0.34
  const torsoHeight = pose
    ? pose.torsoHeight
    : face
      ? face.height * 2.2
      : height * 0.34
  const waistY = pose
    ? pose.shoulderCenter.y + (pose.hipCenter.y - pose.shoulderCenter.y) * 0.62
    : Math.min(height * 0.82, torsoTopY + torsoHeight * 0.58)
  const hipY = pose
    ? pose.hipCenter.y
    : Math.min(height * 0.88, torsoTopY + torsoHeight)

  if (params.bodySlim) {
    const amt = (params.bodySlim / 100) * torsoWidth * 0.16
    const r = Math.max(torsoWidth * 0.62, Math.min(width, height) * 0.14)
    const levels = [torsoTopY + torsoHeight * 0.32, waistY, hipY]
    for (const y of levels) {
      if (y >= height * 0.96) continue
      const target = { x: torsoCenterX, y }
      pushTowards(ops, { x: torsoCenterX - torsoWidth * 0.45, y }, target, amt, r)
      pushTowards(ops, { x: torsoCenterX + torsoWidth * 0.45, y }, target, amt, r)
    }
  }

  if (params.waistSlim) {
    const amt = (params.waistSlim / 100) * torsoWidth * 0.2
    const r = Math.max(torsoWidth * 0.46, Math.min(width, height) * 0.1)
    const target = { x: torsoCenterX, y: waistY }
    pushTowards(ops, { x: torsoCenterX - torsoWidth * 0.42, y: waistY }, target, amt, r)
    pushTowards(ops, { x: torsoCenterX + torsoWidth * 0.42, y: waistY }, target, amt, r)
  }

  if (params.armSlim) {
    const amt = (params.armSlim / 100) * torsoWidth * 0.12
    const r = Math.max(torsoWidth * 0.36, Math.min(width, height) * 0.08)
    if (pose?.leftElbow && pose?.rightElbow) {
      const midL = { x: (pose.leftShoulder.x + pose.leftElbow.x) * 0.5, y: (pose.leftShoulder.y + pose.leftElbow.y) * 0.5 }
      const midR = { x: (pose.rightShoulder.x + pose.rightElbow.x) * 0.5, y: (pose.rightShoulder.y + pose.rightElbow.y) * 0.5 }
      pushTowards(ops, midL, { x: torsoCenterX, y: midL.y }, amt, r)
      pushTowards(ops, midR, { x: torsoCenterX, y: midR.y }, amt, r)
    } else {
      const armY = torsoTopY + torsoHeight * 0.36
      pushTowards(ops, { x: torsoCenterX - torsoWidth * 0.62, y: armY }, { x: torsoCenterX, y: armY }, amt, r)
      pushTowards(ops, { x: torsoCenterX + torsoWidth * 0.62, y: armY }, { x: torsoCenterX, y: armY }, amt, r)
    }
  }

  if (params.shoulderAdjust) {
    const shift = (params.shoulderAdjust / 100) * torsoWidth * 0.12
    const r = Math.max(torsoWidth * 0.42, Math.min(width, height) * 0.09)
    const leftSh = pose?.leftShoulder ?? { x: torsoCenterX - torsoWidth * 0.5, y: torsoTopY }
    const rightSh = pose?.rightShoulder ?? { x: torsoCenterX + torsoWidth * 0.5, y: torsoTopY }
    // 正值拉平/微展形成直角肩，负值柔和收窄溜肩感
    ops.push({ kind: 'push', cx: leftSh.x, cy: leftSh.y, dx: -shift * 0.55, dy: -shift * 0.65, radius: r })
    ops.push({ kind: 'push', cx: rightSh.x, cy: rightSh.y, dx: shift * 0.55, dy: -shift * 0.65, radius: r })
  }

  let legStretch: { yStart: number; yEnd: number; strength: number } | undefined
  if (params.legLengthen > 0) {
    const yStart = Math.max(0.25, Math.min(0.75, hipY / height))
    const ankleY = pose?.leftAnkle && pose?.rightAnkle
      ? (pose.leftAnkle.y + pose.rightAnkle.y) * 0.5 / height
      : 0.96
    const yEnd = Math.max(yStart + 0.16, Math.min(0.98, ankleY))
    legStretch = {
      yStart,
      yEnd,
      strength: (params.legLengthen / 100) * 0.18,
    }
  }

  return { ops, legStretch }
}

/**
 * 为 WebGL2 高密度三角网格计算正向变形后的顶点位置（归一化 0..1 坐标系）与对应采样 UV。
 * 保证四条画面外边界精确固定在 0 与 1，避免露黑边或撕裂。
 */
export function buildDeformedMesh(
  cols: number,
  rows: number,
  width: number,
  height: number,
  face: PortraitFaceAnalysis | null,
  pose: PortraitPoseAnalysis | null,
  params: PortraitParams,
): { positions: Float32Array; uvs: Float32Array; indices: Uint32Array } {
  const vertCount = (cols + 1) * (rows + 1)
  const positions = new Float32Array(vertCount * 2)
  const uvs = new Float32Array(vertCount * 2)
  const { ops, legStretch } = buildWarpOperations(width, height, face, pose, params)

  let ptr = 0
  for (let row = 0; row <= rows; row++) {
    const v = row / rows
    for (let col = 0; col <= cols; col++) {
      const u = col / cols
      uvs[ptr] = u
      uvs[ptr + 1] = v

      let x = u * width
      let y = v * height

      // 局部五官与体态液化（C² 平滑衰减轻核）
      if (ops.length) {
        let totalDx = 0
        let totalDy = 0
        for (let i = 0; i < ops.length; i++) {
          const op = ops[i]
          const rx = x - op.cx
          const ry = y - op.cy
          const distSq = rx * rx + ry * ry
          const rSq = op.radius * op.radius
          if (distSq >= rSq) continue
          const normSq = distSq / rSq
          const weight = (1 - normSq) * (1 - normSq)
          if (op.kind === 'scale') {
            totalDx += rx * op.strength * weight
            totalDy += ry * op.strength * weight
          } else {
            totalDx += op.dx * weight
            totalDy += op.dy * weight
          }
        }
        // 边界平滑归零阻尼：四条边严格不动，永不穿帮
        const edgeDamp = Math.min(1, Math.min(u, 1 - u, v, 1 - v) * 14)
        const maxShift = Math.max(width, height) * 0.14
        const len = Math.hypot(totalDx, totalDy)
        const clampRatio = len > maxShift ? maxShift / len : 1
        x += totalDx * clampRatio * edgeDamp
        y += totalDy * clampRatio * edgeDamp
      }

      // 拉长美腿：将髋部以下区域平滑延展并微微向上提拉腰线，保持 [0, 1] 边界不变
      let nu = x / width
      let nv = y / height
      if (legStretch && legStretch.strength > 0) {
        const { yStart, yEnd, strength } = legStretch
        if (nv > 0 && nv < 1) {
          // 构造平滑单调的纵轴重映射：腰线微提，腿段拉长，脚底以下平滑收拢回 1
          const span = Math.max(0.05, yEnd - yStart)
          if (nv <= yStart) {
            nv = nv * (1 - strength * 0.28)
          } else if (nv <= yEnd) {
            const t = (nv - yStart) / span
            const top = yStart * (1 - strength * 0.28)
            const bottom = Math.min(0.992, yEnd + (1 - yEnd) * strength * 0.45)
            // 使用柔和缓动让膝盖到脚踝最自然拉长
            const eased = t + strength * 0.08 * Math.sin(Math.PI * t)
            nv = top + (bottom - top) * Math.max(0, Math.min(1, eased))
          } else {
            const t = (nv - yEnd) / Math.max(1e-4, 1 - yEnd)
            const bottom = Math.min(0.992, yEnd + (1 - yEnd) * strength * 0.45)
            nv = bottom + (1 - bottom) * t
          }
        }
      }

      // 转换至 WebGL NDC (-1..1)，纹理 Y 向上翻转由绘制坐标系统一处理
      positions[ptr] = Math.max(0, Math.min(1, nu)) * 2 - 1
      positions[ptr + 1] = 1 - Math.max(0, Math.min(1, nv)) * 2
      ptr += 2
    }
  }

  const indices = new Uint32Array(cols * rows * 6)
  let iPtr = 0
  const stride = cols + 1
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const a = row * stride + col
      const b = a + 1
      const c = a + stride
      const d = c + 1
      indices[iPtr++] = a
      indices[iPtr++] = c
      indices[iPtr++] = b
      indices[iPtr++] = b
      indices[iPtr++] = c
      indices[iPtr++] = d
    }
  }

  return { positions, uvs, indices }
}
