import { useEffect, useState } from 'react'
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react'
import { api, type CanvasDocumentPreview } from '../../../api'
import { IconDoc, IconImageTool, IconTrash } from '../../../components/NavIcons'
import { ArchivedConnectionPorts } from './CanvasImportedMedia'
import { CanvasNodeResize } from '../graph/CanvasNodeResize'
import { NodeDialog, NodeError } from '../graph/CanvasNodeTools'
import { useNodeAction } from '../graph/canvasNodeData'
import { fileName } from '../graph/canvasNodePorts'
import type { UploadNodeData } from '../CanvasView'
import './CanvasDocumentCard.css'

const minimum = [48, 48] as const
const badges: Record<string, string> = { pdf: 'PDF', docx: 'W', doc: 'W', wps: 'W', xlsx: 'X', xls: 'X', et: 'X',
  pptx: 'P', ppt: 'P', dps: 'P', xmind: 'XM' }

type Reading = { value: CanvasDocumentPreview } | { error: string }

function documentBadge(path: string) {
  return badges[fileName(path).split('.').at(-1)?.toLowerCase() ?? '']
}

export function CanvasDocumentIcon({ path }: { path: string }) {
  const badge = documentBadge(path)
  return <span className="canvas-document-icon" aria-hidden="true"><IconDoc size={27} />
    {badge && <span data-badge={badge}>{badge}</span>}
  </span>
}

function useDocumentReading(path: string) {
  const badge = documentBadge(path)
  const [reading, setReading] = useState<Reading>()

  useEffect(() => {
    let active = true
    void api.inspectCanvasDocument(path).then(value => {
      if (active) setReading({ value })
    }, error => {
      if (active) setReading({ error: String(error) })
    })
    return () => { active = false }
  }, [path])

  const value = reading && 'value' in reading ? reading.value : undefined
  const status = !reading ? '正在读取文字…'
    : 'error' in reading ? reading.error
    : !reading.value.text ? '未读取到文字。扫描件可先识字，或上传页面图片。'
    : [`已读取 ${Array.from(reading.value.text).length.toLocaleString('zh-CN')} 字`,
      badge === 'X' && '最多 8 个工作表，每表 80 行、30 列',
      reading.value.truncated && '仅显示部分内容', badge && 'Agent 识图需将文档内图片另行上传'].filter(Boolean).join(' · ')

  return { status, text: value?.text, failed: Boolean(reading && 'error' in reading) }
}

function DocumentText({ status, text, path, action }: Pick<ReturnType<typeof useDocumentReading>, 'status' | 'text'> & {
  path: string; action: ReturnType<typeof useNodeAction>
}) {
  return <>
    <p className="canvas-document-summary">{status}</p>
    <div className="canvas-document-scroll" role="region" tabIndex={0} aria-label="文档文字">
      <pre>{text}</pre>
    </div>
    <footer>
      <NodeError error={action.error} />
      <button type="button" disabled={action.busy} onClick={() => void action.run(async () => {
        await api.saveCanvasFiles([path])
      })}>下载文件</button>
    </footer>
  </>
}

export function CanvasDocumentText({ path, action }: { path: string; action: ReturnType<typeof useNodeAction> }) {
  const reading = useDocumentReading(path)
  return <DocumentText {...reading} path={path} action={action} />
}

export function CanvasDocumentCard({ id, data, selected }: NodeProps<Node<UploadNodeData>>) {
  const path = data.path
  const name = data.label || fileName(path)
  const reading = useDocumentReading(path)
  const action = useNodeAction()

  function save() {
    void action.run(async () => { await api.saveCanvasFiles([path]) })
  }

  function open() {
    void action.run(() => api.openCanvasFile(path))
  }

  function replace() {
    void action.run(async () => {
      const [next] = await api.pickCanvasFiles(false)
      if (next) data.onChange?.(id, { path: next, label: fileName(next), importedMedia: undefined })
    })
  }

  return <div className="canvas-document-card" data-sized={data.cardSized || undefined}>
    <ArchivedConnectionPorts data={data} />
    {selected && <div className="canvas-document-toolbar nodrag nopan" role="group" aria-label="文件操作">
      <button type="button" disabled={action.busy} onClick={replace}><IconImageTool tool="replace" size={14} />替换</button>
      <button type="button" disabled={action.busy} onClick={open}>打开原文件</button>
      <button type="button" disabled={action.busy} onClick={save}><IconImageTool tool="download" size={14} />下载</button>
    </div>}
    {selected && <button type="button" className="canvas-uploaded-delete nodrag nopan" aria-label="删除上传节点"
      onClick={() => data.onDelete?.(id)}><IconTrash size={12} /></button>}
    <div className="canvas-document-body">
      <CanvasDocumentIcon path={path} />
      <strong className="canvas-document-name" title={name}>{name}</strong>
      <p className="canvas-document-status" role="status" data-error={reading.failed || undefined}>{reading.status}</p>
      <NodeDialog title={name} button="预览文件" closeIcon className="canvas-document-dialog"
        triggerClassName="canvas-document-preview-button nodrag nopan">
        <DocumentText {...reading} path={path} action={action} />
      </NodeDialog>
      <NodeError error={action.error} />
    </div>
    {selected && <span className="canvas-uploaded-name" title={name}>{name}</span>}
    <Handle id="file" type="source" position={Position.Right} title="输出文档" className="xm-handle" />
    {selected && data.onFirstResize && data.onSizeChange && <CanvasNodeResize id={id} minimum={minimum}
      onFirstChange={data.onFirstResize} onSizeChange={data.onSizeChange} />}
  </div>
}
