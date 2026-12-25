import { createContext, useContext, useLayoutEffect } from 'react'
import { useNodeId } from '@xyflow/react'
import type { Runner } from './canvasWorkflowRun'

export const WorkflowRunners = createContext<Map<string,Runner>|null>(null)

export function useWorkflowRunner(run:Runner | undefined) {
  const runners=useContext(WorkflowRunners)
  const id=useNodeId()
  useLayoutEffect(()=>{
    if (!runners || !id || !run) return
    runners.set(id,run)
    return ()=>{if (runners.get(id)===run) runners.delete(id)}
  },[runners,id,run])
}
