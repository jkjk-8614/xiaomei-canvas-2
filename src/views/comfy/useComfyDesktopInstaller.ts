import { useEffect, useRef, useState } from 'react'
import { api } from '../../api'
import { useWorkbench } from '../../store'
import type { ComfyInstallProgress } from '../../types'

export function useComfyDesktopInstaller(onLaunchedReady?: () => void) {
  const pushToast = useWorkbench((state) => state.pushToast)
  const [progress, setProgress] = useState<ComfyInstallProgress | null>(null)
  const [starting, setStarting] = useState(false)
  const lastStateRef = useRef<string>('idle')
  const onLaunchedRef = useRef(onLaunchedReady)

  useEffect(() => {
    onLaunchedRef.current = onLaunchedReady
  }, [onLaunchedReady])

  useEffect(() => {
    let active = true
    void api.comfyDesktopInstallStatus().then((status) => {
      if (!active || !status) return
      lastStateRef.current = status.state
      if (status.state !== 'idle') setProgress(status)
    }).catch(() => {})
    return () => { active = false }
  }, [])

  const isBusy = progress?.state === 'downloading' || progress?.state === 'launching'

  useEffect(() => {
    if (!isBusy) return
    let active = true
    const timer = window.setInterval(() => {
      void api.comfyDesktopInstallStatus().then((status) => {
        if (!active || !status) return
        setProgress(status)
        if (status.state !== lastStateRef.current) {
          lastStateRef.current = status.state
          if (status.state === 'launched') {
            pushToast({
              title: '已自动启动 ComfyUI 官方安装向导',
              body: '完成安装并打开 ComfyUI 后，小美画布会自动检测连接',
              tone: 'success',
            })
            onLaunchedRef.current?.()
          } else if (status.state === 'failed') {
            pushToast({
              title: '自动下载安装未完成',
              body: status.message || '可重试或点击官网页面用浏览器下载',
              tone: 'error',
            })
          }
        }
      }).catch(() => {})
    }, 350)
    return () => {
      active = false
      window.clearInterval(timer)
    }
  }, [isBusy, pushToast])

  async function startInstall() {
    if (starting || isBusy) return
    setStarting(true)
    try {
      const next = await api.startComfyDesktopInstall()
      lastStateRef.current = next.state
      setProgress(next)
      if (next.state === 'launched') {
        pushToast({
          title: '已启动 ComfyUI 官方安装向导',
          body: '请按安装向导完成安装并启动 ComfyUI',
          tone: 'success',
        })
        onLaunchedRef.current?.()
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      pushToast({ title: '无法启动自动下载', body: msg, tone: 'error' })
    } finally {
      setStarting(false)
    }
  }

  async function cancelInstall() {
    try {
      const next = await api.cancelComfyDesktopInstall()
      lastStateRef.current = next.state
      setProgress(next)
      pushToast({ title: '已取消下载 ComfyUI 安装包', body: '', tone: 'success' })
    } catch {
      // ignore
    }
  }

  async function openInstallerFolder() {
    if (!progress?.installerPath) return
    try {
      await api.openComfyFolder(progress.installerPath)
    } catch (err) {
      pushToast({
        title: '无法打开安装包所在目录',
        body: err instanceof Error ? err.message : String(err),
        tone: 'error',
      })
    }
  }

  return {
    progress,
    starting,
    isBusy,
    startInstall,
    cancelInstall,
    openInstallerFolder,
  }
}
