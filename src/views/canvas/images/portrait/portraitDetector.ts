import type { FaceLandmarker, FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision'
import { isTauri } from '@tauri-apps/api/core'
import { api } from '../../../../api'
import {
  analyzePortraitFace,
  analyzePortraitPose,
  type PortraitFaceAnalysis,
  type PortraitPoseAnalysis,
} from './portraitGeometry'

type VisionFileset = Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>

const FALLBACK_MODEL_URLS = {
  face: 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
  pose: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
} as const

let filesetPromise: Promise<VisionFileset> | null = null
let faceLandmarkerPromise: Promise<FaceLandmarker> | null = null
let poseLandmarkerPromise: Promise<PoseLandmarker> | null = null

async function getVisionFileset(): Promise<VisionFileset> {
  if (!filesetPromise) {
    filesetPromise = import('@mediapipe/tasks-vision').then(({ FilesetResolver }) => FilesetResolver.forVisionTasks('/mediapipe/wasm')).catch(error => {
      filesetPromise = null
      throw error
    })
  }
  return filesetPromise
}

async function loadModelBytes(kind: 'face' | 'pose'): Promise<Uint8Array> {
  if (isTauri()) {
    const buffer = await api.readCanvasPortraitModel(kind)
    return new Uint8Array(buffer)
  }
  const response = await fetch(FALLBACK_MODEL_URLS[kind])
  if (!response.ok) {
    throw new Error(`模型下载失败（HTTP ${response.status}）`)
  }
  return new Uint8Array(await response.arrayBuffer())
}

async function getFaceLandmarker(): Promise<FaceLandmarker> {
  if (!faceLandmarkerPromise) {
    faceLandmarkerPromise = (async () => {
      const [fileset, bytes] = await Promise.all([getVisionFileset(), loadModelBytes('face')])
      const { FaceLandmarker } = await import('@mediapipe/tasks-vision')
      try {
        return await FaceLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetBuffer: bytes.slice(), delegate: 'GPU' },
          runningMode: 'IMAGE',
          numFaces: 5,
          minFaceDetectionConfidence: 0.45,
          minFacePresenceConfidence: 0.45,
        })
      } catch {
        return await FaceLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetBuffer: bytes.slice(), delegate: 'CPU' },
          runningMode: 'IMAGE',
          numFaces: 5,
          minFaceDetectionConfidence: 0.45,
          minFacePresenceConfidence: 0.45,
        })
      }
    })().catch(error => {
      faceLandmarkerPromise = null
      throw error
    })
  }
  return faceLandmarkerPromise
}

async function getPoseLandmarker(): Promise<PoseLandmarker> {
  if (!poseLandmarkerPromise) {
    poseLandmarkerPromise = (async () => {
      const [fileset, bytes] = await Promise.all([getVisionFileset(), loadModelBytes('pose')])
      const { PoseLandmarker } = await import('@mediapipe/tasks-vision')
      try {
        return await PoseLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetBuffer: bytes.slice(), delegate: 'GPU' },
          runningMode: 'IMAGE',
          numPoses: 1,
          minPoseDetectionConfidence: 0.45,
          minPosePresenceConfidence: 0.45,
        })
      } catch {
        return await PoseLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetBuffer: bytes.slice(), delegate: 'CPU' },
          runningMode: 'IMAGE',
          numPoses: 1,
          minPoseDetectionConfidence: 0.45,
          minPosePresenceConfidence: 0.45,
        })
      }
    })().catch(error => {
      poseLandmarkerPromise = null
      throw error
    })
  }
  return poseLandmarkerPromise
}

function makeDetectionCanvas(image: HTMLImageElement, maxEdge = 1280): HTMLCanvasElement {
  const natW = image.naturalWidth || image.width
  const natH = image.naturalHeight || image.height
  const scale = Math.min(1, maxEdge / Math.max(1, natW, natH))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(natW * scale))
  canvas.height = Math.max(1, Math.round(natH * scale))
  const ctx = canvas.getContext('2d')!
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
  return canvas
}

export async function detectPortraitFaces(image: HTMLImageElement): Promise<PortraitFaceAnalysis[]> {
  const natW = image.naturalWidth || image.width
  const natH = image.naturalHeight || image.height
  if (natW <= 0 || natH <= 0) return []
  const landmarker = await getFaceLandmarker()
  const probe = makeDetectionCanvas(image, 1280)
  const result = landmarker.detect(probe)
  const faces = (result.faceLandmarks ?? [])
    .map((landmarks, idx) => analyzePortraitFace(landmarks, natW, natH, idx))
    .filter((item): item is PortraitFaceAnalysis => item !== null)
    .sort((a, b) => b.width * b.height - a.width * a.height)
    .map((item, idx) => ({ ...item, index: idx }))
  return faces
}

export async function detectPortraitPose(image: HTMLImageElement): Promise<PortraitPoseAnalysis | null> {
  const natW = image.naturalWidth || image.width
  const natH = image.naturalHeight || image.height
  if (natW <= 0 || natH <= 0) return null
  const landmarker = await getPoseLandmarker()
  const probe = makeDetectionCanvas(image, 960)
  const result = landmarker.detect(probe)
  const primary = result.landmarks?.[0]
  if (!primary) return null
  return analyzePortraitPose(primary, natW, natH)
}
