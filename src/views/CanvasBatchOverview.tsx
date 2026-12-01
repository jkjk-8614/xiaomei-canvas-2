import { useState } from 'react'
import { api } from '../api'
import { IconCheck, IconImage, IconImageTool, IconTrash } from '../components/NavIcons'
import type { Task } from '../types'
import { NodeError, NodeImage } from './CanvasNodeTools'

export type BatchScreenItem = {
  headline: string
  prompt: string
  taskId?: string
  skuImagePath?: string
}

type BatchOverviewProps = {
  mode: 'screens' | 'sku'
  items: BatchScreenItem[]
  tasks: Task[]
  locked: boolean
  ratio: string
  generationType: string
  canDragImage?: boolean
  onAddItem: () => void
  onUpdateItem: (index: number, patch: Partial<BatchScreenItem>) => void
  onRemoveItem: (index: number) => void
  onClearAll: () => void
  onGenerateItem: (index: number) => void
  onDuplicateGroup?: () => void
  onSpawnPaint?: (index: number) => void
  onStitchLong?: (paths: string[]) => Promise<void>
  onSwitchToVerticalRatio?: () => void
}

export function CanvasBatchOverview({
  mode,
  items,
  tasks,
  locked,
  ratio,
  generationType,
  canDragImage,
  onAddItem,
  onUpdateItem,
  onRemoveItem,
  onClearAll,
  onGenerateItem,
  onDuplicateGroup,
  onSpawnPaint,
  onStitchLong,
  onSwitchToVerticalRatio,
}: BatchOverviewProps) {
  const [editingIndex, setEditingIndex] = useState<number | null>(null)
  const [busyAction, setBusyAction] = useState<'download' | 'stitch' | null>(null)
  const [actionError, setActionError] = useState('')
  const [actionNotice, setActionNotice] = useState('')

  const isSku = mode === 'sku'
  const itemUnit = isSku ? '款' : '屏'

  const entries = items.map((item, index) => {
    const task = item.taskId ? tasks.find(candidate => candidate.id === item.taskId) : undefined
    const resultPath = task?.resultPaths[0]
    const status = task?.status
    return { item, index, task, resultPath, status }
  })

  const completedPaths = entries.flatMap(entry => entry.resultPath ? [entry.resultPath] : [])
  const doneCount = completedPaths.length
  const totalCount = items.length
  const canDownload = doneCount > 0 && !busyAction
  const isDetailVertical = !isSku && generationType === '详情页' && ratio === '9:16'
  const canStitch = !isSku && doneCount >= 2 && !busyAction

  async function handleDownloadAll() {
    if (!completedPaths.length) return
    setBusyAction('download')
    setActionError('')
    setActionNotice('')
    try {
      const saved = await api.saveCanvasFiles(completedPaths)
      if (saved > 0) setActionNotice(`已保存 ${saved} 张结果图`)
    } catch (error) {
      setActionError(error instanceof Error ? error.message : String(error))
    } finally {
      setBusyAction(null)
    }
  }

  async function handleStitch() {
    if (!onStitchLong || completedPaths.length < 2) return
    setBusyAction('stitch')
    setActionError('')
    setActionNotice('')
    try {
      await onStitchLong(completedPaths)
      setActionNotice('已生成详情长图并投放到画布右侧')
    } catch (error) {
      setActionError(error instanceof Error ? error.message : String(error))
    } finally {
      setBusyAction(null)
    }
  }

  const editingEntry = editingIndex !== null && editingIndex < items.length ? items[editingIndex] : null

  return (
    <aside className="canvas-batch-overview nodrag nopan" aria-label="结果总览">
      <svg className="canvas-batch-overview-wire" viewBox="0 0 48 220" preserveAspectRatio="none" aria-hidden="true">
        <path d="M 0 212 C 26 212, 20 14, 48 14" />
      </svg>

      <header className="canvas-batch-overview-head">
        <div className="canvas-batch-overview-title">
          <strong>结果总览</strong>
          <span className="canvas-batch-overview-dot" aria-hidden="true">·</span>
          <span className="canvas-batch-overview-count">{doneCount} / {totalCount} 完成</span>
        </div>
        <div className="canvas-batch-overview-actions">
          {onDuplicateGroup && (
            <button type="button" onClick={onDuplicateGroup} disabled={locked} title="复制当前批量生图整组节点">
              <IconImageTool tool="copy" size={12} />
              <span>复制整组</span>
            </button>
          )}
          <button type="button" onClick={onAddItem} disabled={locked || totalCount >= 20} title={isSku ? '新增一款 SKU' : '新增一屏'}>
            <span>+ {isSku ? '添加 SKU' : '添加屏'}</span>
          </button>
          <button type="button" onClick={() => void handleDownloadAll()} disabled={!canDownload} title="批量下载已完成结果图">
            <IconImageTool tool="download" size={12} />
            <span>{busyAction === 'download' ? '下载中' : '下载'}</span>
          </button>
          {!isSku && (
            <button type="button" onClick={() => void handleStitch()} disabled={!canStitch} title="将已完成各屏无缝纵向拼接为详情长图">
              <IconImageTool tool="grid" size={12} />
              <span>{busyAction === 'stitch' ? '拼接中' : '拼接'}</span>
            </button>
          )}
          <button
            type="button"
            className="is-danger"
            onClick={() => { setEditingIndex(null); onClearAll() }}
            disabled={locked || totalCount === 0}
            title={isSku ? '清空全部 SKU 列表' : '清空全部分屏'}
          >
            <IconTrash size={12} />
            <span>删除</span>
          </button>
        </div>
      </header>

      <div className={`canvas-batch-overview-stage nowheel${totalCount <= 1 ? ' is-single' : ' is-grid'}`}>
        {totalCount === 0 ? (
          <div className="canvas-batch-overview-empty">
            <IconImage size={26} />
            <span>{isSku ? '添加产品图或点击「+ 添加 SKU」开始编排' : '点击左侧「生成分屏提示词」或顶部「+ 添加屏」开始编排'}</span>
          </div>
        ) : (
          entries.map(({ item, index, task, resultPath, status }) => {
            const label = isSku ? `SKU ${index + 1}` : `第 ${index + 1} 屏`
            const isWorking = status === 'queued' || status === 'running'
            const isFailed = status === 'failed' || status === 'cancelled'
            return (
              <article key={index} className={`canvas-batch-overview-card${resultPath ? ' has-result' : ''}${isWorking ? ' is-working' : ''}`}>
                <div className="canvas-batch-overview-preview">
                  <span className="canvas-batch-overview-badge">{label}</span>
                  <div className="canvas-batch-overview-card-top-actions">
                    <button
                      type="button"
                      className="canvas-batch-overview-pill"
                      onClick={() => setEditingIndex(editingIndex === index ? null : index)}
                      disabled={locked}
                    >
                      <IconImageTool tool="edit" size={11} />
                      <span>编辑提示词</span>
                    </button>
                    {totalCount > 1 && (
                      <button
                        type="button"
                        className="canvas-batch-overview-pill is-icon"
                        aria-label={`删除${label}`}
                        title={`移除${label}`}
                        disabled={locked}
                        onClick={() => {
                          if (editingIndex === index) setEditingIndex(null)
                          onRemoveItem(index)
                        }}
                      >
                        ×
                      </button>
                    )}
                  </div>

                  {resultPath ? (
                    <NodeImage path={resultPath} label={`${label}成图`} canDrag={canDragImage} />
                  ) : isWorking ? (
                    <div className="canvas-batch-overview-placeholder is-working">
                      <span className="canvas-batch-spinner" aria-hidden="true" />
                      <span>{status === 'running' ? '正在生成…' : '排队中…'}</span>
                    </div>
                  ) : (
                    <div className="canvas-batch-overview-placeholder">
                      {item.skuImagePath ? (
                        <div className="canvas-batch-overview-sku-ref">
                          <NodeImage path={item.skuImagePath} label={`${label}产品原图`} />
                          <small>等待生成成图</small>
                        </div>
                      ) : (
                        <>
                          <IconImage size={22} />
                          <span>{isFailed ? (status === 'cancelled' ? '已取消' : '生成失败') : '等待生成'}</span>
                        </>
                      )}
                    </div>
                  )}

                  <span className="canvas-batch-overview-seq">{index + 1}</span>
                </div>

                <div className="canvas-batch-overview-meta">
                  <input
                    className="canvas-batch-overview-headline"
                    value={item.headline}
                    disabled={locked}
                    aria-label={`${label}名称`}
                    placeholder={isSku ? `SKU ${index + 1} 规格名称` : `第 ${index + 1} 屏标题`}
                    onChange={event => onUpdateItem(index, { headline: event.target.value })}
                  />
                  {item.prompt.trim() && (
                    <p className="canvas-batch-overview-prompt-snippet" title={item.prompt}>{item.prompt}</p>
                  )}
                  {task?.error && <NodeError error={task.error} />}
                  <div className="canvas-batch-overview-card-foot">
                    <button
                      type="button"
                      disabled={locked || !item.prompt.trim()}
                      onClick={() => onGenerateItem(index)}
                    >
                      <IconImageTool tool="play" size={11} />
                      <span>{resultPath ? '重绘' : '生成'}</span>
                    </button>
                    {onSpawnPaint && (
                      <button
                        type="button"
                        disabled={locked}
                        onClick={() => onSpawnPaint(index)}
                        title="在画布中拆出独立绘画节点精修此屏"
                      >
                        <IconImageTool tool="generate" size={11} />
                        <span>在画布中编辑</span>
                      </button>
                    )}
                  </div>
                </div>
              </article>
            )
          })
        )}
      </div>

      {editingEntry && editingIndex !== null && (
        <div className="canvas-batch-overview-editor">
          <div className="canvas-batch-overview-editor-head">
            <strong>{isSku ? `编辑 SKU ${editingIndex + 1} 文案与提示词` : `编辑第 ${editingIndex + 1} 屏提示词`}</strong>
            <button type="button" onClick={() => setEditingIndex(null)}>完成</button>
          </div>
          <label>
            <span>{isSku ? 'SKU 名称 / 卖点标签' : '分屏标题'}</span>
            <input
              value={editingEntry.headline}
              disabled={locked}
              onChange={event => onUpdateItem(editingIndex, { headline: event.target.value })}
            />
          </label>
          <label>
            <span>{isSku ? 'SKU 生图提示词' : '分屏生图提示词'}</span>
            <textarea
              rows={4}
              value={editingEntry.prompt}
              disabled={locked}
              placeholder={isSku ? '描述该款 SKU 的卖点标签、版式与画面要求' : '描述这一屏的构图、卖点文案与光影要求'}
              onChange={event => onUpdateItem(editingIndex, { prompt: event.target.value })}
            />
          </label>
        </div>
      )}

      {actionError && <div className="canvas-batch-overview-banner is-error"><NodeError error={actionError} /></div>}
      {actionNotice && (
        <div className="canvas-batch-overview-banner is-ok" role="status">
          <IconCheck size={12} />
          <span>{actionNotice}</span>
        </div>
      )}

      <footer className="canvas-batch-overview-foot">
        <span className="canvas-batch-overview-progress">
          <i className={doneCount > 0 && doneCount === totalCount ? 'is-done' : ''} aria-hidden="true" />
          {doneCount}/{totalCount} {itemUnit}完成
        </span>
        <span className="canvas-batch-overview-tip">
          {isSku ? (
            '每款 SKU 独立成图，支持单款重绘与画布精修'
          ) : generationType === '详情页' && !isDetailVertical ? (
            <button
              type="button"
              className="canvas-batch-overview-tip-btn"
              disabled={locked || !onSwitchToVerticalRatio}
              onClick={onSwitchToVerticalRatio}
              title="点击一键将画幅比例切换为 9:16"
            >
              长图拼接：先把详情页画幅设为 9:16
            </button>
          ) : canStitch ? (
            '可点击顶部「拼接」输出无缝详情长图'
          ) : (
            '长图拼接：完成 2 屏及以上后可一键拼接'
          )}
        </span>
      </footer>
    </aside>
  )
}
