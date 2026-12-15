import { useEffect, useEffectEvent } from 'react'
import { getCurrentWebview } from '@tauri-apps/api/webview'

export function useLayerDrop(accept:(path:string)=>void, enabled:boolean) {
  const pick=useEffectEvent(accept)
  useEffect(()=>{
    if(!enabled || !('__TAURI_INTERNALS__' in window))return
    let active=true
    const subscription=getCurrentWebview().onDragDropEvent(({payload})=>{
      if(!active || payload.type!=='drop')return
      const path=payload.paths.find(p=>/\.(?:png|jpg|jpeg|webp|gif)$/i.test(p))
      if(path)pick(path)
    })
    return ()=>{ active=false;void subscription.then(dispose=>dispose()) }
  },[enabled])
}
