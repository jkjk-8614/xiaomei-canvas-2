import { useRef, useState } from 'react'
import { IconImageTool } from '../../../components/NavIcons'
import { useWorkbench } from '../../../store'
import { type Provider } from '../../../types'
import { CanvasReferenceStrip } from '../chat/CanvasChatPanels'
import { CanvasPromptActions } from './CanvasPromptActions'
import { CanvasPromptEditor } from './CanvasPromptEditor'
import { CanvasPaintCount, CanvasPaintModel, CanvasPaintParameters, DoubaoParameters } from './CanvasPaintControls'
import { useFloatingNodeMetrics } from '../graph/canvasNodeData'
import { type PaintNodeData } from '../graph/nodeTypes'
import { type RotationPreview } from '../media/uploadGeometry'
import { paintSubmissionError } from './paintErrors'
import { PaintResultTools } from './PaintResultTools'

export function PaintNodeFloatingOverlays({
  id, data, dragging, focused, showComposer, result, originalPath, originals, resultIndex, results, svgPath,
  nodeWidth, tallImage, sliceGallery, pickedSlice, emptyPreview, compactEditTask, smartEditTask,
  refs, references, refsLocked, providers, activeProvider, modelName, inputSize,
  busy, onPreviewRotation,
}: {
  id: string
  data: PaintNodeData
  dragging?: boolean
  focused: boolean
  showComposer: boolean
  result?: string
  originalPath?: string
  originals: string[]
  resultIndex: number
  results: string[]
  svgPath?: string
  nodeWidth: number
  tallImage: boolean
  sliceGallery: boolean
  pickedSlice?: number
  emptyPreview: boolean
  compactEditTask: boolean
  smartEditTask: boolean
  refs: string[]
  references: string[]
  refsLocked: boolean
  providers: Provider[]
  activeProvider?: Provider
  modelName: string
  inputSize?: { width: number; height: number }
  busy: boolean
  onPreviewRotation: (preview?: RotationPreview) => void
}) {
  const prompts = useWorkbench(state => state.prompts)
  const composerRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const findInputRef = useRef<HTMLInputElement>(null)
  const [findOpen, setFindOpen] = useState(false)
  const [findQuery, setFindQuery] = useState('')
  const [findMatchIdx, setFindMatchIdx] = useState(0)
  const [expandedPromptId, setExpandedPromptId] = useState<string | null>(null)
  const promptExpanded = expandedPromptId === id

  const promptText = data.extraPrompt ?? ''
  const pendingUpstream = data.pendingUpstreamNames?.join(' → ')
  const upstreamStatus = !busy && pendingUpstream && !paintSubmissionError(data)
    ? `运行时将先执行上游「${pendingUpstream}」`
    : undefined
  const findMatches = (() => {
    const q = findQuery.trim().toLowerCase()
    if (!q) return [] as number[]
    const lower = promptText.toLowerCase()
    const indices: number[] = []
    let pos = lower.indexOf(q, 0)
    while (pos !== -1) {
      indices.push(pos)
      pos = lower.indexOf(q, pos + Math.max(1, q.length))
    }
    return indices
  })()

  function jumpToFindMatch(step: number) {
    if (!findMatches.length) return
    const nextIdx = (findMatchIdx + step + findMatches.length) % findMatches.length
    setFindMatchIdx(nextIdx)
    const start = findMatches[nextIdx]
    const len = findQuery.trim().length
    const el = textareaRef.current
    if (el) {
      el.focus()
      el.setSelectionRange(start, start + len)
    }
  }
  const { zoom, measuredHeight } = useFloatingNodeMetrics(id, dragging)
  const safeZoom = Math.max(0.2, zoom)
  const nodeHeight = measuredHeight ?? nodeWidth
  // 严格固定在绘画节点正下方水平居中，保持恒定屏幕宽度（664px），不因窗口边界跳到上方或压盖图片
  const composerWidth = 664
  const composerLeft = (nodeWidth * safeZoom - composerWidth) / (2 * safeZoom)
  const composerTop = nodeHeight + 20 / safeZoom
  const resultToolsGap = sliceGallery ? 12 : 14

  function removeReference(path: string) {
    const linked = data.linkedImagePaths?.includes(path)
    data.onChange?.(id, {
      referencePaths: refs.filter(item => item !== path),
      imageOrder: data.imageOrder?.filter(item => item !== path),
      excludedLinkedPaths: linked ? [...new Set([...(data.excludedLinkedPaths ?? []), path])] : data.excludedLinkedPaths,
    })
  }

  function pickReferences() {
    data.pickCanvasImages?.(refs, 20, referencePaths => {
      const selected = new Set(referencePaths)
      data.onChange?.(id, {
        referencePaths,
        excludedLinkedPaths: data.excludedLinkedPaths?.filter(path => !selected.has(path)),
      })
    })
  }

  return (
    <>
      {focused && result && <PaintResultTools key={result} id={id} path={result} originalPath={originalPath} data={data} gridImages={results}
        onPreviewRotation={onPreviewRotation} tallImage={tallImage} svgPath={svgPath}
        gridFold={sliceGallery ? { folded: !!data.gridSlicesFolded, toggle: () => data.onChange?.(id, { gridSlicesFolded: !data.gridSlicesFolded }) } : undefined}
        downloadPaths={sliceGallery && pickedSlice === undefined ? results : undefined}
        style={{
          left: '50%',
          bottom: `calc(100% + ${resultToolsGap / safeZoom}px)`,
          transform: `translateX(-50%) scale(${1 / safeZoom})`,
          transformOrigin: 'bottom center',
        }}
        onReplace={path => data.onChange?.(id, {
          resultReplacements: { ...data.resultReplacements, [originals[resultIndex]]: path },
          ...(sliceGallery ? { referencePaths: refs.map(reference => reference === result ? path : reference) } : {}),
        })} />}

      {showComposer && <div
        ref={composerRef}
        className={'paint-composer nodrag nopan nowheel' +
          (emptyPreview ? ' is-placeholder-composer' : '') + (compactEditTask || smartEditTask ? ' is-expansion-composer' : '') +
          (sliceGallery ? ' is-grid-slice-composer' : '')}
        onBlur={event => {
          const next = event.relatedTarget as HTMLElement | null
          if (next && composerRef.current?.contains(next)) return
          if (composerRef.current?.querySelector(':is(dialog[open], [popover]:popover-open)')) return
          if (findOpen) return
          setExpandedPromptId(null)
        }}
        style={{
          left: composerLeft,
          top: composerTop,
          width: composerWidth,
          transform: `scale(${1 / safeZoom})`,
          transformOrigin: 'top left',
        }}>
        <div className="composer-top-row">
          {data.batchLoopSource && (
            <button
              type="button"
              className="composer-batch-source"
              title={`来自上游「批量执行」· 已选 ${data.batchLoopSource.count} ${data.batchLoopSource.unit}（点击选中批量节点）`}
              aria-label={`批量输入，共 ${data.batchLoopSource.count} ${data.batchLoopSource.unit}，点击定位上游批量执行节点`}
              onClick={() => data.onFocusNode?.(data.batchLoopSource!.id)}
            >
              <IconImageTool tool="batchQueue" size={16} />
              <span>批量</span>
              <em aria-hidden="true">{data.batchLoopSource.count}</em>
            </button>
          )}
          <CanvasReferenceStrip variant="paint" images={references}
            onReorder={refsLocked ? undefined : imageOrder => data.onChange?.(id, { imageOrder })}
            onRemove={refsLocked ? undefined : removeReference} />
          <div className="composer-reference-actions">
            {!!references.length && (
              <span className="muted">
                {data.batchLoopSource ? `+${references.length} 固定参考图` : `${references.length} 输入图`}
              </span>
            )}
            {!refsLocked && <button type="button" className="btn small" onClick={pickReferences}>从画布选择</button>}
          </div>
        </div>

        {data.savedGeneration?.prompt && data.savedGeneration.prompt !== promptText &&
          <details className="paint-upstream">
            <summary>查看上次生成的完整提示词</summary>
            <pre className="nowheel">{data.savedGeneration.prompt}</pre>
          </details>}
        {data.upstreamText && <details className="paint-upstream">
          <summary>查看上游提示词</summary>
          <pre className="nowheel">{data.upstreamText}</pre>
        </details>}
        {upstreamStatus && (
          <div className="paint-upstream-pending" role="status">
            <IconImageTool tool="flow" size={13} />
            <span>{upstreamStatus}</span>
          </div>
        )}
        <CanvasPromptEditor
          textareaRef={textareaRef}
          ariaLabel="绘画提示词"
          placeholder={data.batchLoopSource
            ? (data.batchLoopSource.rotatePrompts
              ? '输入公共提示词（将与上游批量轮换提示词合并）...'
              : '描述你想生成的图片，将依次应用到批量队列的每一项...')
            : data.assetKind === 'multi_angle_grid' ? '填写九格共同的编辑或拍摄要求，留空自动安排九个视角' : '描述你想生成或编辑的图片...'}
          value={promptText}
          expanded={promptExpanded}
          forceExpanded={findOpen}
          onExpand={() => setExpandedPromptId(id)}
          onCollapse={() => setExpandedPromptId(null)}
          onChange={extraPrompt => data.onChange?.(id, { extraPrompt })}
          onSubmit={data.batchLoopSource
            ? (!busy && !data.batchLoopSource.running && data.batchLoopSource.count > 0
              ? () => data.onRunBatchLoop?.(data.batchLoopSource!.id)
              : undefined)
            : (!busy ? () => data.onRun?.(id) : undefined)}
          actions={
            <CanvasPromptActions mode="library" prompt={promptText} upstream={data.upstreamText}
              templates={prompts} onUse={extraPrompt => data.onChange?.(id, { extraPrompt })} />
          }
        />

        {findOpen && (
          <div className="paint-find-bar" role="search" aria-label="查找提示词内容">
            <input
              ref={findInputRef}
              type="text"
              value={findQuery}
              onChange={event => {
                setFindQuery(event.target.value)
                setFindMatchIdx(0)
              }}
              onKeyDown={event => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  if (event.nativeEvent.isComposing || event.keyCode === 229) return
                  jumpToFindMatch(event.shiftKey ? -1 : 1)
                } else if (event.key === 'Escape') {
                  event.stopPropagation()
                  setFindOpen(false)
                }
              }}
              placeholder="查找提示词内容"
            />
            {findQuery.trim() && (
              <span className="paint-find-count">
                {findMatches.length ? `${Math.min(findMatchIdx + 1, findMatches.length)}/${findMatches.length}` : '0/0'}
              </span>
            )}
            <button type="button" aria-label="上一个匹配项" title="上一个匹配项"
              disabled={!findMatches.length} onClick={() => jumpToFindMatch(-1)}>⌃</button>
            <button type="button" aria-label="下一个匹配项" title="下一个匹配项"
              disabled={!findMatches.length} onClick={() => jumpToFindMatch(1)}>⌄</button>
            <button type="button" aria-label="清空关键词" title="清空关键词"
              disabled={!findQuery} onClick={() => { setFindQuery(''); setFindMatchIdx(0); findInputRef.current?.focus() }}>
              <IconImageTool tool="eraser" size={13} />
            </button>
            <button type="button" aria-label="关闭查找" title="关闭查找"
              onClick={() => setFindOpen(false)}>×</button>
          </div>
        )}

        <div className="composer-bottom-bar">
          <div className="row composer-controls">
            <CanvasPaintModel providers={providers} activeProvider={activeProvider} model={modelName}
              doubao={!data.doubaoImage || data.smartEdit || data.canvasExpansion ? undefined : { prompt: [data.upstreamText, promptText].filter(Boolean).join('\n').trim(), pending: pendingUpstream,
                value:data.doubaoImage, onSelect:doubaoImage=>data.onChange?.(id,{doubaoImage}) }}
              onSelect={(providerId, model) => data.onChange?.(id, { providerId, model, doubaoImage:undefined })} />
            {data.doubaoImage ? <DoubaoParameters value={data.doubaoImage}
              prompt={[data.upstreamText, promptText].filter(Boolean).join('\n').trim()} pending={pendingUpstream}
              onSelect={doubaoImage=>data.onChange?.(id,{doubaoImage})}/> : <><CanvasPaintParameters
              fields={data}
              activeProvider={activeProvider}
              modelName={modelName}
              inputSize={inputSize}
              allowNativeOptions={!data.smartEdit && !data.canvasExpansion}
              rememberDefaults={!data.renderResult && !data.fusionCropOrigin}
              onPatch={patch => data.onChange?.(id, patch)}
            />
            {data.assetKind !== 'multi_angle_grid' && <CanvasPaintCount
              count={data.n ?? 1}
              max={activeProvider?.transport === 'flow' ? 4 : 8}
              onChange={n => data.onChange?.(id, { n })}
            />}</>}
          </div>

          <div className="row composer-actions">
            <button
              type="button"
              className="composer-icon-btn"
              aria-label="查找提示词内容"
              aria-pressed={findOpen}
              title="查找提示词内容"
              onClick={() => {
                setFindOpen(prev => {
                  const next = !prev
                  if (next) {
                    setExpandedPromptId(id)
                    window.setTimeout(() => findInputRef.current?.focus(), 0)
                  }
                  return next
                })
              }}
            >
              <IconImageTool tool="search" size={16} />
            </button>
            <CanvasPromptActions mode="optimize" prompt={promptText} upstream={data.upstreamText}
              templates={prompts} onUse={extraPrompt => data.onChange?.(id, { extraPrompt })} />
            {data.batchLoopSource ? (
              <button
                type="button"
                className="composer-go-btn is-batch-run"
                aria-label={`批量执行 ${data.batchLoopSource.count} ${data.batchLoopSource.unit}（Ctrl/Cmd + Enter）`}
                title={data.batchLoopSource.count === 0
                  ? '请先在批量执行节点中勾选至少 1 张图片'
                  : `批量执行 ${data.batchLoopSource.count} ${data.batchLoopSource.unit}（Ctrl/Cmd + Enter）`}
                disabled={busy || data.batchLoopSource.running || data.batchLoopSource.count === 0}
                onClick={() => data.onRunBatchLoop?.(data.batchLoopSource!.id)}
              >
                <IconImageTool tool="batchQueue" size={15} />
                <span>{busy || data.batchLoopSource.running ? '执行中…' : `执行 ${data.batchLoopSource.count} ${data.batchLoopSource.unit}`}</span>
              </button>
            ) : (
              <button type="button" className="composer-go-btn"
                aria-label={data.doubaoImage ? '使用豆包生成' : '运行（Ctrl/Cmd + Enter）'}
                title={data.doubaoImage ? '使用豆包生成并回传原图' : '运行（Ctrl/Cmd + Enter）'}
                disabled={busy} onClick={() => data.onRun?.(id)}>
                <IconImageTool tool="generate" size={18} />
              </button>
            )}
          </div>
        </div>
      </div>}
    </>
  )
}
