import { api } from '../../api'
import type { CanvasImagePreview } from '../../store'
import { IconBag, IconDownload, IconImage, IconPlus, IconTasks, IconTrash } from '../../components/NavIcons'
import { type ReferenceStudy } from './detailReferences'
import { type DetailScreen } from './detailPlanner'
import { type Task, type TaskStatus } from '../../types'
import { type EcommerceWorkflowId, type PlannedPromptItem } from './ecommerceModel'
import { DetailEditor } from './DetailEditor'
import { type Dispatch, type SetStateAction } from 'react'

const STATUS_LABELS: Record<TaskStatus, string> = {
  queued: '排队中',
  running: '生成中',
  succeeded: '已完成',
  failed: '失败',
  cancelled: '已取消',
}

export interface LocalInpaintResult {
  id: string
  path: string
  prompt: string
  model: string
  createdAt: number
}

interface Props {
  workflow: EcommerceWorkflowId
  activePlan: PlannedPromptItem[]
  trackedTasks: Task[]
  inpaintResults: LocalInpaintResult[]
  busy: boolean
  setMainPlan: Dispatch<SetStateAction<PlannedPromptItem[]>>
  detailRows: PlannedPromptItem[]
  setDetailPlan: Dispatch<SetStateAction<PlannedPromptItem[]>>
  runAllPlannedItems: (mode: "main_image" | "detail_page") => Promise<void>
  tasks: Task[]
  requestSendToCanvas: (report: string, images: string[]) => Promise<void>
  setTrackedTaskIds: Dispatch<SetStateAction<string[]>>
  setInpaintResults: Dispatch<SetStateAction<LocalInpaintResult[]>>
  runPlannedItem: (mode: "main_image" | "detail_page", item: PlannedPromptItem) => Promise<void>
  studies: ReferenceStudy[]
  detailRefs: string[]
  editScreen: (id: string, patch: Partial<DetailScreen>) => void
  canvasPreviewCache: Record<string, CanvasImagePreview>
  imageCache: Record<string, string>
  setPreviewPath: Dispatch<SetStateAction<string | null>>
  cancelTask: (id: string) => Promise<void>
  retryTask: (id: string) => Promise<void>
}

export function EcommerceResults({
  workflow,
  activePlan,
  trackedTasks,
  inpaintResults,
  busy,
  setMainPlan,
  detailRows,
  setDetailPlan,
  runAllPlannedItems,
  tasks,
  requestSendToCanvas,
  setTrackedTaskIds,
  setInpaintResults,
  runPlannedItem,
  studies,
  detailRefs,
  editScreen,
  canvasPreviewCache,
  imageCache,
  setPreviewPath,
  cancelTask,
  retryTask,
}: Props) {
  const isPlanWorkflow = workflow === 'main_image' || workflow === 'detail_page'
  return (
    <section className="ec-results-col" aria-label="策划与生成结果">
      <header className="ec-results-head">
        <div>
          <h2>
            {workflow === 'main_image'
              ? '主图提示词'
              : workflow === 'detail_page'
                ? '详情页分段提示词'
                : '生成结果'}
          </h2>
        </div>

        <div className="row">
          <span className="ec-count-pill">
            {isPlanWorkflow
              ? `${activePlan.length} ${workflow === 'main_image' ? '组' : '段'}`
              : `${trackedTasks.length + inpaintResults.length} 项`}
          </span>

          {isPlanWorkflow ? (
            <>
              <button
                type="button"
                className="btn small"
                disabled={busy}
                onClick={() => {
                  const nextItem: PlannedPromptItem = {
                    id: `${Date.now()}`,
                    title:
                      workflow === 'main_image'
                        ? `主图 ${activePlan.length + 1}`
                        : `第 ${activePlan.length + 1} 屏`,
                    focus: '',
                    prompt: '',
                  }
                  if (workflow === 'main_image') setMainPlan((c) => [...c, nextItem])
                  else {
                    const template = detailRows.find(row => row.detail)?.detail
                    if (template) nextItem.detail = {
                      category: template.category, art: template.art, layout: '情境',
                      ...(template.reference !== undefined ? { reference: null, studio: template.studio } : {}),
                      subject: '', subtitle: '', tags: '', specs: '', visible: true,
                    }
                    setDetailPlan(c => [...c, nextItem])
                  }
                }}
              >
                <IconPlus size={14} /> 新增
              </button>
              <button
                type="button"
                className="btn small primary"
                disabled={busy || activePlan.length === 0}
                onClick={() => void runAllPlannedItems(workflow)}
              >
                全部生图
              </button>
              <button
                type="button"
                className="btn small"
                disabled={activePlan.length === 0}
                onClick={() => {
                  const report = activePlan
                    .map(
                      (item, i) =>
                        `### ${i + 1}. ${item.title}\n${item.focus ? `卖点：${item.focus}\n` : ''}${item.prompt}`,
                    )
                    .join('\n\n')
                  const imgs = activePlan
                    .flatMap((item) => tasks.find((t) => t.id === item.taskId)?.resultPaths ?? [])
                  void requestSendToCanvas(report, imgs)
                }}
              >
                发送到画布
              </button>
              <button
                type="button"
                className="btn small"
                disabled={busy || activePlan.length === 0}
                onClick={() => {
                  if (workflow === 'main_image') setMainPlan([])
                  else setDetailPlan([])
                }}
              >
                <IconTrash size={14} /> 清空
              </button>
            </>
          ) : (
            <button
              type="button"
              className="btn small"
              disabled={trackedTasks.length === 0 && inpaintResults.length === 0}
              onClick={() => {
                setTrackedTaskIds([])
                setInpaintResults([])
              }}
            >
              <IconTrash size={14} /> 清空
            </button>
          )}
        </div>
      </header>

      <div className="ec-results-body">
        {isPlanWorkflow ? (
          activePlan.length === 0 ? (
            <div className="ec-empty-panel">
              <IconTasks size={28} />
              <strong>
                {workflow === 'main_image' ? '还没有主图提示词' : '还没有详情页分段提示词'}
              </strong>
              <span>先智能分析产品，再生成可编辑的提示词；确认后再进行生图。</span>
            </div>
          ) : (
            <div className="ec-plan-list">
              {activePlan.map((item, idx) => {
                const linkedTask = item.taskId
                  ? tasks.find((t) => t.id === item.taskId)
                  : undefined
                return (
                  <article key={item.id} className="ec-plan-card">
                    <div className="ec-plan-head">
                      <span className="ec-step-num">{String(idx + 1).padStart(2, '0')}</span>
                      <input
                        value={item.title}
                        aria-label="分屏标题"
                        disabled={busy || item.detail?.manual}
                        onChange={(e) => {
                          const val = e.target.value
                          const update = (list: PlannedPromptItem[]) =>
                            list.map((x) => (x.id === item.id ? { ...x, title: val } : x))
                          if (workflow === 'main_image') setMainPlan(update)
                          else setDetailPlan(update)
                        }}
                      />
                      <button
                        type="button"
                        className="btn small primary"
                        disabled={busy || !item.prompt.trim()}
                        onClick={() => void runPlannedItem(workflow, item)}
                      >
                        立即生图
                      </button>
                      <button
                        type="button"
                        className="btn small"
                        disabled={busy}
                        aria-label="删除此条"
                        onClick={() => {
                          const remove = (list: PlannedPromptItem[]) =>
                            list.filter((x) => x.id !== item.id)
                          if (workflow === 'main_image') setMainPlan(remove)
                          else setDetailPlan(remove)
                        }}
                      >
                        <IconTrash size={14} />
                      </button>
                    </div>

                    {item.detail && (
                      <DetailEditor studies={studies} paths={detailRefs} item={item} screen={item.detail} busy={busy}
                        change={patch => editScreen(item.id, patch)}
                        changeFocus={focus => setDetailPlan(rows => rows.map(row =>
                          row.id === item.id ? { ...row, focus } : row))}
                      />
                    )}
                    {!item.detail && item.focus && <div className="muted">策划重点：{item.focus}</div>}

                    <textarea
                      rows={4}
                      value={item.prompt}
                      disabled={busy}
                      aria-label="完整生图提示词"
                      placeholder="输入或编辑生图提示词…"
                      onChange={(e) => {
                        const val = e.target.value
                        const update = (list: PlannedPromptItem[]) =>
                          list.map((x) => (x.id === item.id ? { ...x, prompt: val, detail: x.detail && { ...x.detail, manual: true } } : x))
                        if (workflow === 'main_image') setMainPlan(update)
                        else setDetailPlan(update)
                      }}
                    />

                    {linkedTask && (
                      <div className="row between">
                        <span className={`badge status-${linkedTask.status}`}>
                          {STATUS_LABELS[linkedTask.status]}
                        </span>
                        {linkedTask.error && <span className="error-line">{linkedTask.error}</span>}
                        {linkedTask.resultPaths.length > 0 && (
                          <div className="thumb-row">
                            {linkedTask.resultPaths.map((p) => {
                              const thumb = canvasPreviewCache[p]?.url ?? imageCache[p]
                              return (
                                <button
                                  key={p}
                                  type="button"
                                  className="history-thumbnail"
                                  onClick={() => setPreviewPath(p)}
                                >
                                  {thumb ? (
                                    <img src={thumb} alt={item.title} className="thumb" />
                                  ) : (
                                    <IconImage size={20} />
                                  )}
                                </button>
                              )
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </article>
                )
              })}
            </div>
          )
        ) : trackedTasks.length === 0 && inpaintResults.length === 0 ? (
          <div className="ec-empty-panel">
            <IconBag size={28} />
            <strong>还没有任务</strong>
            <span>上传素材并设置参数后开始生成，实时进度与结果将显示在这里。</span>
          </div>
        ) : (
          <div className="ec-queue-grid">
            {inpaintResults.map((res) => {
              const thumb = canvasPreviewCache[res.path]?.url ?? imageCache[res.path]
              return (
                <article key={res.id} className="ec-task-card">
                  <div className="row between">
                    <span className="badge status-succeeded">重绘完成</span>
                    <span className="muted">{res.model}</span>
                  </div>
                  <button
                    type="button"
                    className="ec-task-thumb"
                    onClick={() => setPreviewPath(res.path)}
                  >
                    {thumb ? <img src={thumb} alt="重绘结果" /> : <IconImage size={26} />}
                  </button>
                  <p className="prompt-line">{res.prompt}</p>
                  <div className="row">
                    <button
                      type="button"
                      className="btn small primary"
                      onClick={() => void requestSendToCanvas(res.prompt, [res.path])}
                    >
                      送到画布
                    </button>
                    <button
                      type="button"
                      className="btn small"
                      onClick={() => void api.saveCanvasFiles([res.path])}
                    >
                      <IconDownload size={13} /> 下载
                    </button>
                  </div>
                </article>
              )
            })}

            {trackedTasks.map((task) => {
              const first = task.resultPaths[0]
              const thumb = first ? (canvasPreviewCache[first]?.url ?? imageCache[first]) : ''
              return (
                <article key={task.id} className="ec-task-card">
                  <div className="row between">
                    <span className={`badge status-${task.status}`}>
                      {STATUS_LABELS[task.status]}
                    </span>
                    <span className="muted">{task.model}</span>
                  </div>
                  {first ? (
                    <button
                      type="button"
                      className="ec-task-thumb"
                      onClick={() => setPreviewPath(first)}
                    >
                      {thumb ? <img src={thumb} alt="生成结果" /> : <IconImage size={26} />}
                    </button>
                  ) : (
                    <div className="ec-task-thumb">
                      <IconImage size={26} />
                    </div>
                  )}
                  <p className="prompt-line">{task.prompt}</p>
                  {task.error && <p className="error-line">{task.error}</p>}
                  <div className="row">
                    {(task.status === 'queued' || task.status === 'running') && (
                      <button
                        type="button"
                        className="btn small"
                        onClick={() => void cancelTask(task.id)}
                      >
                        取消
                      </button>
                    )}
                    {(task.status === 'failed' || task.status === 'cancelled') && (
                      <button
                        type="button"
                        className="btn small primary"
                        onClick={() => void retryTask(task.id)}
                      >
                        重试
                      </button>
                    )}
                    {task.resultPaths.length > 0 && (
                      <>
                        <button
                          type="button"
                          className="btn small primary"
                          onClick={() =>
                            void requestSendToCanvas(task.prompt, task.resultPaths)
                          }
                        >
                          送到画布
                        </button>
                        <button
                          type="button"
                          className="btn small"
                          onClick={() => void api.saveCanvasFiles(task.resultPaths)}
                        >
                          <IconDownload size={13} /> 下载
                        </button>
                      </>
                    )}
                  </div>
                </article>
              )
            })}
          </div>
        )}
      </div>
    </section>
  )
}
