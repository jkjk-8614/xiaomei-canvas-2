import { useState } from 'react'
import { api } from '../../../api'
import { IconChevronDown, IconImageTool, IconPlus, IconRefresh, IconTrash } from '../../../components/NavIcons'
import type { Provider } from '../../../types'
import { ModelFields, NodeDialog, NodeImage, type ModelConfig, type NodePatch } from '../graph/CanvasNodeTools'
import type { useNodeAction } from '../graph/canvasNodeData'
import { fileName } from '../graph/canvasNodePorts'
import { imageTextRecognitionPrompt, readImageTextGroups } from '../images/canvasImageText'

type CopyLine = { original: string; replacement: string }
type TemplateCopy = string | { lines: CopyLine[]; noText?: boolean }
export type CloneCopyByTemplate = Record<string, TemplateCopy>

function copyLines(value: TemplateCopy | undefined): CopyLine[] {
  return typeof value === 'string' ? value.split(/\r?\n/).filter(line => line.trim())
    .map(original => ({ original, replacement: '' })) : value?.lines ?? []
}

export function CanvasCloneCopy({ paths, copy, providers, model, action, disabled, patch }: {
  paths: string[]
  copy?: CloneCopyByTemplate
  providers: Provider[]
  model: ModelConfig
  action: ReturnType<typeof useNodeAction>
  disabled: boolean
  patch: NodePatch
}) {
  const [opened, setOpened] = useState<string>()
  const [recognizing, setRecognizing] = useState(false)
  const canRecognize = !!model.providerId && !!model.model && !disabled && !action.busy

  function recognize(templates: string[]) {
    const { providerId, model: name } = model
    if (!providerId || !name || !canRecognize || !templates.length) return
    void action.run(async () => {
      setRecognizing(true)
      try {
        const result = await Promise.allSettled(templates.map(async path => {
          const { reply } = await api.runMultimodalChat({ providerId, model: name, userPrompt: imageTextRecognitionPrompt, imagePaths: [path] })
          return readImageTextGroups(reply)
        }))
        const next = { ...copy }
        const succeeded: string[] = []
        const errors: string[] = []
        result.forEach((entry, index) => {
          const path = templates[index]
          if (entry.status === 'rejected') {
            errors.push(`${fileName(path)}，${entry.reason instanceof Error ? entry.reason.message : String(entry.reason)}`)
            return
          }
          const previous = copyLines(copy?.[path])
          next[path] = {
            lines: entry.value.map(group => ({ original: group.text, replacement: previous.find(line => line.original === group.text)?.replacement ?? '' })),
            noText: !entry.value.length,
          }
          succeeded.push(path)
        })
        if (succeeded.length) {
          patch({ recognizedCopy: next })
          setOpened(path => path && paths.includes(path) ? path : succeeded[0])
        }
        if (errors.length) throw new Error(errors.join('\n'))
      } finally {
        setRecognizing(false)
      }
    })
  }

  function changeLines(path: string, lines: CopyLine[]) {
    patch({ recognizedCopy: { ...copy, [path]: { lines } } })
  }

  return <section className="canvas-clone-copy" aria-label="模板文案">
    <div className="canvas-clone-copy-toolbar">
      <button type="button" disabled={!canRecognize || !paths.length} onClick={() => recognize(paths)}>
        <IconImageTool tool="scanText" size={15} />{recognizing ? '识别中…' : '识别模板文字'}
      </button>
      <details className="canvas-clone-copy-models">
        <summary title={model.model}>识字模型<IconChevronDown size={13} /></summary>
        <fieldset disabled={disabled || action.busy}>
          <ModelFields label="识字" labels={['识字平台', '识字模型']} providers={providers} value={model}
            onChange={textModel => patch({ textModel })} />
        </fieldset>
      </details>
    </div>
    <div className="canvas-clone-copy-list nowheel">
      {!paths.length && <p className="canvas-clone-copy-hint">请先选择或连接版式模板。</p>}
      {paths.map((path, index) => {
        const lines = copyLines(copy?.[path])
        return <details key={path} className="canvas-clone-copy-template" open={opened === path}
          onToggle={event => {
            const open = event.currentTarget.open
            setOpened(previous => open ? path : previous === path ? undefined : previous)
          }}>
          <summary>
            <IconChevronDown size={13} />
            <strong>模板 {index + 1}</strong><span title={fileName(path)}>{fileName(path)}</span>
            <small>{lines.length} 处文案</small>
          </summary>
          <div className="canvas-clone-copy-edit">
            <div className="canvas-clone-copy-actions">
              <NodeDialog title={fileName(path)} button="查看大图" closeIcon className="canvas-clone-preview"
                icon={<IconImageTool tool="search" size={14} />}>
                <NodeImage path={path} label={fileName(path)} />
              </NodeDialog>
              <button type="button" disabled={!canRecognize} onClick={() => recognize([path])}><IconRefresh size={14} />重新识别</button>
              <button type="button" disabled={disabled || action.busy} onClick={() => changeLines(path, [...lines, { original: '', replacement: '' }])}>
                <IconPlus size={14} />添加原文
              </button>
            </div>
            <p className="canvas-clone-copy-hint">{!lines.length && copy?.[path] !== undefined ? '没有识别到文案。可以手动添加原文。' : '只填写需要替换的新文案。'}</p>
            {lines.map((line, row) => <div className="canvas-clone-copy-line" key={row}>
              <label>模板原文<input value={line.original} disabled={disabled || action.busy} onChange={event =>
                changeLines(path, lines.map((item, i) => i === row ? { ...item, original: event.target.value } : item))} /></label>
              <label>替换成<input value={line.replacement} placeholder="输入新文案" disabled={disabled || action.busy}
                onChange={event => changeLines(path, lines.map((item, i) => i === row ? { ...item, replacement: event.target.value } : item))} /></label>
              <button type="button" title="移除此处文案" aria-label="移除此处文案" disabled={disabled || action.busy}
                onClick={() => changeLines(path, lines.filter((_, i) => i !== row))}><IconTrash size={14} /></button>
            </div>)}
          </div>
        </details>
      })}
    </div>
  </section>
}
