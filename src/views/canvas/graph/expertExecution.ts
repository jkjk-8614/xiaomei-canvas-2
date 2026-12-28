import type { api as canvasApi } from '../../../api'
import type { Skill } from '../../../types'
import type { ModelConfig, NodePatch } from './CanvasNodeTools'
import type { AdvancedData } from './advancedTypes'
import { fileName } from './canvasNodePorts.ts'

export type Expert = {
  id: string
  name: string
  instructions: string
  skillId?: string
  role?: string
  deliverable?: string
  model?: ModelConfig
  review?: boolean
}

export type ExpertLink = { source: string; target: string }
export const EXPERT_INPUT = 'input'
export const EXPERT_OUTPUT = 'output'

export function expertGraphPosition(id: string, expertIndex: number) {
  if (id === EXPERT_INPUT) return { x: 50, y: 300 }
  if (id === EXPERT_OUTPUT) return { x: 340 + expertIndex * 300, y: 300 }
  return { x: 330 + expertIndex * 300, y: 275 }
}

export function defaultExpertLinks(experts: Expert[]): ExpertLink[] {
  const ids = [EXPERT_INPUT, ...experts.map(expert => expert.id), EXPERT_OUTPUT]
  return ids.slice(1).map((target, index) => ({ source: ids[index], target }))
}

export function expertOrder(experts: Expert[], links: ExpertLink[]): Expert[] {
  const byId = new Map(experts.map(expert => [expert.id, expert]))
  const result: Expert[] = []
  const next = new Map(links.map(link => [link.source, link.target]))
  const visited = new Set<string>([EXPERT_INPUT])
  let id = next.get(EXPERT_INPUT)
  while (id && id !== EXPERT_OUTPUT) {
    if (visited.has(id)) throw new Error('专家流程存在循环，请重新连接')
    const expert = byId.get(id)
    if (!expert) break
    visited.add(id)
    result.push(expert)
    id = next.get(id)
  }
  if (id !== EXPERT_OUTPUT || result.length !== experts.length) {
    throw new Error('请把输入、所有专家和输出连成一条流程')
  }
  return result
}

export function expertInputSignature(data: Record<string, unknown>, upstreamText: string, images: string[], files: string[]) {
  const local = Array.isArray(data.referencePaths) ? data.referencePaths : []
  return JSON.stringify([data.request, upstreamText, [...new Set([...images, ...local])], files,
    data.experts, data.expertLinks, data.textModel])
}

type ExpertInputs = Pick<AdvancedData, 'experts' | 'expertLinks' | 'expertReview' | 'expertResults' | 'expertRuns'
  | 'request' | 'upstreamText' | 'referencePaths' | 'textModel'>

export async function executeExpertTeam(
  data: ExpertInputs, references: string[], files: string[], skills: Skill[],
  selectModel: (model?: ModelConfig) => { providerId: string; model: string },
  api: Pick<typeof canvasApi, 'readCanvasTableFile' | 'runMultimodalChat'>,
  patch: NodePatch, continueReviewed = false, signal?: AbortSignal, onRunning?: (id: string) => void,
) {
  const experts = data.experts ?? []
  if (!experts.length) throw new Error('请打开编排并添加至少一位专家')
  const route = expertOrder(experts, data.expertLinks ?? defaultExpertLinks(experts))
  const documents = await Promise.all(files.map(async path => `${fileName(path)}\n${await api.readCanvasTableFile(path)}`))
  const task = [data.request, data.upstreamText, ...documents].filter(Boolean).join('\n').trim()
  if (!task && !references.length) throw new Error('请填写任务要求或连接上游素材')
  const plan = route.map(expert => {
    const skill = skills.find(item => item.id === expert.skillId)
    if (expert.skillId && !skill) throw new Error(`${expert.name}关联的 Skill 已移除，请重新选择`)
    const systemPrompt = [skill?.systemPrompt ?? expert.instructions, expert.role, expert.deliverable && `交付要求：${expert.deliverable}`]
      .filter(Boolean).join('\n\n')
    if (!systemPrompt.trim()) throw new Error(`请为${expert.name}填写职责或选择 Skill`)
    return { expert, systemPrompt, model: selectModel(expert.model ?? data.textModel) }
  })
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([plan, task, references])))
  const signature = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('')
  const start = continueReviewed ? data.expertReview?.next : 0
  if (start === undefined || (continueReviewed && data.expertReview?.signature !== signature)) {
    throw new Error('工作流或上游素材已变更，请结束审阅后重新运行')
  }
  const results = continueReviewed ? (data.expertResults ?? []).slice(0, start) : []
  const startedAt = (continueReviewed && data.expertReview?.startedAt) || new Date().toISOString()
  patch({ expertRunSignature: undefined, expertResults: [...results], ...(!continueReviewed && { expertReview: null }) }, false)
  for (let index = start; index < plan.length; index++) {
    signal?.throwIfAborted()
    const { expert, model, systemPrompt } = plan[index]
    onRunning?.(expert.id)
    const userPrompt = [task || '分析所连接的参考图。', ...results.map(item => `${item.name}\n${item.text}`)].join('\n\n')
    const reply = await api.runMultimodalChat({ ...model, systemPrompt,
      userPrompt, imagePaths: references })
    if (!reply.reply.trim()) throw new Error(`${expert.name}未返回结果，请检查模型后重试`)
    results.push({ id: expert.id, name: expert.name, text: reply.reply, inputText: userPrompt, model: model.model })
    patch({ expertResults: [...results] }, false)
    if (expert.review) {
      patch({ expertReview: { next: index + 1, signature, startedAt } }, false)
      return expert
    }
  }
  patch({
    expertRunSignature: expertInputSignature(data, data.upstreamText ?? '', references, files),
    outputText: results.at(-1)?.text ?? '', expertReview: null,
    expertRuns: [{ id: crypto.randomUUID(), completedAt: new Date().toISOString(), results }, ...(data.expertRuns ?? [])].slice(0, 20),
  }, false)
}

export const reviewRequired = '专家协作已暂停，请打开编排审阅结果并从这里继续'
