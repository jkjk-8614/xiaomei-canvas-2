import { type WebPlatform } from '../../api'
import { YANZU_API, YANZU_VIDEO } from '../../yanzu'
import { type CliTransport } from '../../types'

export type PresetKey = '6789api' | 'yanzu'

export interface PresetItem {
  key: PresetKey
  name: string
  address: string
  types: string[]
}

export const presets: PresetItem[] = [
  { key: '6789api', name: '6789API', address: 'https://www.6789api.top', types: ['图像', '视频', 'LLM'] },
  { key: 'yanzu', name: '彦祖中转站', address: YANZU_API, types: ['图像', '视频', 'LLM'] },
]

export const personalVideoPreset: PresetItem = {
  key: 'yanzu', name: '彦祖专用视频', address: YANZU_VIDEO, types: ['视频'],
}

export const cliMeta = {
  flow: {
    name: 'Google Flow',
    shortName: 'Google Flow',
    type: '图片与视频生成',
    login: '',
    docs: 'https://support.google.com/flow/',
  },
  doubao_cli: {
    name: '豆包 CLI', shortName: '豆包 CLI', type: '图片、视频与对话',
    login: 'doubao login', docs: 'https://www.npmjs.com/package/@bytedance/doubao-cli',
  },
  dreamina_canvas: {
    name: '即梦画布 CLI', shortName: '即梦画布 CLI', type: '文生图与图生图',
    login: 'dreamina-canvas auth login', docs: 'https://jimeng.jianying.com/tutorials/canvas-cli',
  },
  codex: {
    name: 'GPT CLI (Codex)',
    shortName: 'GPT CLI',
    type: '对话、识图与内置生图',
    login: 'codex login',
    docs: 'https://developers.openai.com/codex/cli/',
  },
  antigravity: {
    name: 'Antigravity CLI',
    shortName: 'Antigravity CLI',
    type: '对话、识图与内置生图',
    login: 'agy login',
    docs: 'https://antigravity.google/docs/getting-started?tab=cli',
  },
} satisfies Record<
  CliTransport,
  {
    name: string
    shortName: string
    type: string
    login: string
    docs: string
  }
>

export type LocalCliTransport = Exclude<CliTransport, 'flow'>

export const LOCAL_CLI_ORDER: readonly LocalCliTransport[] = [
  'dreamina_canvas',
  'doubao_cli',
  'codex',
  'antigravity',
]

export const DEFAULT_WEB_PLATFORMS: WebPlatform[] = [
  {
    id: 'flow',
    name: 'Google Flow',
    home: 'https://flow.google.com/',
    open: false,
    queueKinds: ['text2image', 'image2image', 'video'],
  },
]
