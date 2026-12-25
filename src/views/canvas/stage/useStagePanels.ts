import { type Runner } from '../workflow/canvasWorkflowRun'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type { XYPosition } from '@xyflow/react'
import { api } from '../../../api'
import { type ProviderProbeResult } from '../CanvasExtraPanels'
import { type AlignmentGuideLine } from '../canvasNavHelpers'
import { type CanvasLibraryActions } from '../media/CanvasAssetLibrary'
import { type StagePicker } from './stageTypes'
import { type useStageGraph } from './useStageGraph'

interface Inputs {
  graphState: ReturnType<typeof useStageGraph>
}

export function useStagePanels({ graphState }: Inputs) {
  const { providers } = graphState

  const [showWorkflows, setShowWorkflows] = useState(false)
  const [picker, setPicker] = useState<StagePicker | null>(null)
  const [multiConnectTargetId, setMultiConnectTargetId] = useState<string | null>(null)
  const pickerPanel = useRef<HTMLDivElement>(null)
  function focusPickerPanel(panel: HTMLDivElement | null) {
    pickerPanel.current = panel
    if (panel && !panel.contains(document.activeElement)) panel.focus({ preventScroll: true })
  }
  const [showShortcuts, setShowShortcuts] = useState(false)
  const shortcutId = useId()
  const shortcutRef = useRef<HTMLElement>(null)
  const shortcutTrigger = useRef<HTMLButtonElement>(null)
  const logDialog = useRef<HTMLDialogElement>(null)
  const [showFavorites, setShowFavorites] = useState(false)
  const favoritesRef = useRef<HTMLElement>(null)
  const favoritesActions = useRef<CanvasLibraryActions>(null)
  const favoritesTrigger = useRef<HTMLButtonElement>(null)
  const favoritesId = useId()
  useEffect(() => {
    if (!showShortcuts) return
    shortcutRef.current?.querySelector('button')?.focus({ preventScroll: true })
    function dismissOnOutsideClick(event: globalThis.PointerEvent) {
      if (!(event.target instanceof Node) ||
        shortcutRef.current?.contains(event.target) ||
        shortcutTrigger.current?.contains(event.target)) return
      setShowShortcuts(false)
    }
    document.addEventListener('pointerdown', dismissOnOutsideClick, true)
    return () => document.removeEventListener('pointerdown', dismissOnOutsideClick, true)
  }, [showShortcuts])
  const [alignmentLines, setAlignmentLines] = useState<AlignmentGuideLine[]>([])
  const [showPromptQuick, setShowPromptQuick] = useState(false)
  const [agentOpen, setAgentOpen] = useState(false)
  const [networkOpen, setNetworkOpen] = useState(false)
  const [networkProbes, setNetworkProbes] = useState<Record<string, ProviderProbeResult>>({})
  const [networkProbing, setNetworkProbing] = useState(false)
  const dragFollowRef = useRef<{
    rootId: string
    rootOrigin: XYPosition
    downstreamOrigins: Map<string, XYPosition>
  } | null>(null)

  const runNetworkProbe = useCallback(async () => {
    if (networkProbing) return
    const targets = providers.filter((p) => (p.transport === 'http' && p.hasKey) || p.transport !== 'http')
    if (targets.length === 0) return
    setNetworkProbing(true)
    try {
      const entries = await Promise.all(
        targets.map(async (p): Promise<[string, ProviderProbeResult]> => {
          const started = performance.now()
          try {
            if (p.transport === 'http') {
              const list = await api.discoverProviderModels(p.id)
              const ms = Math.max(1, Math.round(performance.now() - started))
              return [p.id, { status: 'ok', latencyMs: ms, detail: `${list.length || p.models.length} 模型` }]
            }
            const cli = await api.detectCli(p.transport)
            const ms = Math.max(1, Math.round(performance.now() - started))
            return [
              p.id,
              cli.loggedIn === false
                ? { status: 'warn', latencyMs: ms, detail: '未登录' }
                : { status: 'ok', latencyMs: ms, detail: cli.version || '就绪' },
            ]
          } catch {
            const ms = Math.max(1, Math.round(performance.now() - started))
            return [p.id, { status: 'warn', latencyMs: ms, detail: '连接异常' }]
          }
        }),
      )
      setNetworkProbes(Object.fromEntries(entries))
    } finally {
      setNetworkProbing(false)
    }
  }, [networkProbing, providers])
  const [returning, setReturning] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [workflowRunners] = useState(()=>new Map<string,Runner>())
  const [mountWorkflow,setMountWorkflow] = useState(false)
  const activeCodexRun = useRef<{done:Set<string>;targets:Set<string>;signal:AbortSignal}|null>(null)
  const runningNodes = useRef(new Set<string>())
  const runningNodePromises = useRef(new Map<string, Promise<boolean>>())

  return {
    setSaveError, favoritesRef, favoritesActions, setPicker, setReturning, runningNodePromises,
    runningNodes, activeCodexRun, showFavorites, multiConnectTargetId, picker, setMultiConnectTargetId,
    showWorkflows, pickerPanel, focusPickerPanel, setShowShortcuts, shortcutRef, shortcutTrigger, setShowWorkflows,
    setShowFavorites, favoritesTrigger, setAlignmentLines, dragFollowRef, returning, showShortcuts,
    showPromptQuick, setShowPromptQuick, setMountWorkflow, workflowRunners, shortcutId, logDialog,
    favoritesId, saveError, mountWorkflow, alignmentLines, networkOpen, networkProbes, setNetworkOpen,
    runNetworkProbe, networkProbing, agentOpen, setAgentOpen,
  }
}
