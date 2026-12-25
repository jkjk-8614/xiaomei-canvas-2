import type {
  StoryboardMode, StoryboardItem, StoryboardState, StoryboardSubject,
  StoryboardComicPanel,
} from './types.ts'
import { GRID9_COUNT } from './options.ts'

export function makeId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID().slice(0, 8)}`
  }
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`
}

export function defaultItemTitle(mode: StoryboardMode, index: number, isSpread?: boolean): string {
  const num = index + 1
  switch (mode) {
    case 'comic': return `第 ${num} 页`
    case 'film': return `镜头 ${String(num).padStart(2, '0')}`
    case 'picture_book': return isSpread ? `第 ${num} 跨页` : `第 ${num} 页`
    case 'ecommerce': return `第 ${num} 屏`
    case 'grid9': return `第 ${num} 帧`
  }
}

export function createBlankItem(
  mode: StoryboardMode,
  index: number,
  defaultSubjectIds: string[] = [],
  overrides?: Partial<StoryboardItem>,
): StoryboardItem {
  const base: StoryboardItem = {
    id: makeId(mode),
    title: defaultItemTitle(mode, index),
    prompt: '',
    subjectIds: [...defaultSubjectIds],
    useStyleRef: true,
    locked: false,
    selected: false,
    imageHistory: [],
    activeVersionIndex: -1,
    status: 'idle',
  }
  if (mode === 'comic') {
    base.panelLayout = '4格'
    base.panels = [
      { id: makeId('pnl'), action: '', speaker: '', dialogue: '' },
    ]
  } else if (mode === 'film') {
    base.shotSize = '中景'
    base.cameraAngle = '平视'
    base.cameraMove = '固定'
    base.subjectAction = ''
    base.startState = ''
    base.endState = ''
    base.duration = 4
    base.videoPrompt = ''
  } else if (mode === 'picture_book') {
    base.isSpread = false
    base.textMargin = '底部留白'
    base.narration = ''
  } else if (mode === 'ecommerce') {
    base.headline = ''
    base.sellingPoint = ''
    base.scene = ''
    base.proofVisual = ''
    base.missingInfo = ''
  } else if (mode === 'grid9') {
    base.motionPhase = index === 0 ? '起始姿态' : index === GRID9_COUNT - 1 ? '结束姿态' : `过渡帧 ${index + 1}`
  }
  return { ...base, ...overrides }
}

export function createDefaultGrid9Items(defaultSubjectIds: string[] = []): StoryboardItem[] {
  return Array.from({ length: GRID9_COUNT }, (_, idx) => createBlankItem('grid9', idx, defaultSubjectIds))
}

export function createDefaultStoryboardState(): StoryboardState {
  const gridItems = createDefaultGrid9Items()
  return {
    version: 1,
    mode: 'comic',
    rawDraft: '',
    polishedDraft: '',
    usePolished: false,
    subjects: [],
    localStylePaths: [],
    ratio: '3:4',
    resolution: '1K',
    quality: 'auto',
    executionMode: 'coherent',
    skipExisting: true,
    modes: {
      comic: {
        settings: {
          pageCount: 4,
          defaultLayout: '4格',
          readingOrder: 'ltr',
          continuePrevious: false,
          previousSummary: '',
        },
        items: [],
        activeItemId: null,
        videoPickIds: [],
      },
      film: {
        settings: {
          shotCount: 6,
          targetDuration: 30,
        },
        items: [],
        activeItemId: null,
        videoPickIds: [],
      },
      picture_book: {
        settings: {
          pageCount: 6,
          ageRange: '3-6 岁',
          narrationLength: 'short',
          wordless: false,
        },
        items: [],
        activeItemId: null,
        videoPickIds: [],
      },
      ecommerce: {
        settings: {
          itemCount: 6,
          deliverableType: 'detail_page',
          targetAudience: '',
          confirmedPoints: '',
        },
        items: [],
        activeItemId: null,
        videoPickIds: [],
      },
      grid9: {
        settings: {
          startState: '',
          endState: '',
          motionChange: '',
          lockCameraAndBg: true,
        },
        items: gridItems,
        activeItemId: gridItems[0].id,
        videoPickIds: [],
      },
    },
  }
}

export function createStoryboardSubject(name: string, mode: StoryboardMode, imagePaths: string[] = []): StoryboardSubject {
  return {
    id: makeId('sub'),
    name: name.trim() || (mode === 'ecommerce' ? '主推商品' : '主角'),
    description: '',
    imagePaths: [...new Set(imagePaths.filter(Boolean))],
    locks: mode === 'ecommerce' ? ['product_appearance', 'packaging', 'logo'] : ['appearance', 'outfit'],
  }
}

export function createComicPanel(): StoryboardComicPanel {
  return { id: makeId('pnl'), action: '', speaker: '', dialogue: '' }
}
