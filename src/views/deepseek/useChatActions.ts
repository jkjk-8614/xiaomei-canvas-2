import { useState } from 'react'
import { api } from '../../api'
import { readChatClipboardImage, takeChatImages } from './chatClipboard'
import type { ChatMessage, ChatSession } from '../../types'
import { EMPTY_USAGE, GROUP_MAP_KEY, CUSTOM_GROUPS_KEY, saveJson, DEFAULT_GROUPS } from './chatPreferences'
import type { useDeepSeekWorkbenchState } from './useDeepSeekWorkbenchState'

interface Inputs {
  deepSeekWorkbenchState: ReturnType<typeof useDeepSeekWorkbenchState>
}

export function useChatActions({ deepSeekWorkbenchState }: Inputs) {
  const {
    sessionGroupMap, setSessionGroupMap, customGroups, setCustomGroups, activeSession, composerTarget,
    pushToast, setSessions, setActiveId, defaultTarget, setDraft, setPendingImages, setMainTab,
    textareaRef, draft, pendingImages, streaming, followReply, setMessages, refreshSessions,
    modelOptions, setModelOverride, skills, renaming, setRenaming, sessions, activeId, pickImageFiles,
    ensureImageUrl, messages, activeRef,
  } = deepSeekWorkbenchState
  const [pasteCount, setPasteCount] = useState(0)
  const [submitting, setSubmitting] = useState(false)
  const pasting = pasteCount > 0

  function assignSessionGroup(sessionId: string, groupName: string) {
    const next = { ...sessionGroupMap, [sessionId]: groupName }
    setSessionGroupMap(next)
    saveJson(GROUP_MAP_KEY, next)
  }

  function handleCreateGroup() {
    const name = window.prompt('输入新工作区分组名称：')?.trim()
    if (!name) return
    if (!DEFAULT_GROUPS.includes(name as typeof DEFAULT_GROUPS[number]) && !customGroups.includes(name)) {
      const next = [...customGroups, name]
      setCustomGroups(next)
      saveJson(CUSTOM_GROUPS_KEY, next)
    }
    if (activeSession) assignSessionGroup(activeSession.id, name)
  }

  async function ensureSession(): Promise<ChatSession | null> {
    const target = composerTarget
    if (!target.providerId || !target.model) {
      pushToast({
        title: '还没有可用的对话模型',
        body: '请先在「API 设置」里配置平台、模型和密钥。',
        tone: 'error',
      })
      return null
    }
    if (activeSession) return activeSession
    try {
      const created = await api.createChatSession(target.providerId, target.model)
      setSessions((current) => [created, ...current])
      setActiveId(created.id)
      assignSessionGroup(created.id, '小美画布历史')
      return created
    } catch (err) {
      pushToast({
        title: '新建会话失败',
        body: err instanceof Error ? err.message : String(err),
        tone: 'error',
      })
      return null
    }
  }

  async function handleNewSession() {
    const target = composerTarget.providerId ? composerTarget : defaultTarget()
    if (!target.providerId || !target.model) {
      pushToast({
        title: '还没有可用的对话模型',
        body: '请先在「API 设置」里配置平台、模型和密钥。',
        tone: 'error',
      })
      return
    }
    try {
      const created = await api.createChatSession(target.providerId, target.model)
      setSessions((current) => [created, ...current])
      setActiveId(created.id)
      assignSessionGroup(created.id, '小美画布历史')
      setDraft('')
      setPendingImages([])
      setMainTab('chat')
      textareaRef.current?.focus()
    } catch (err) {
      pushToast({
        title: '新建会话失败',
        body: err instanceof Error ? err.message : String(err),
        tone: 'error',
      })
    }
  }

  async function submit() {
    const content = draft.trim()
    if ((!content && pendingImages.length === 0) || streaming || pasting || submitting) return
    setSubmitting(true)
    try {
      const session = await ensureSession()
      if (!session) return
      const target = composerTarget
      const images = pendingImages
      followReply()
      setMainTab('chat')
      const placeholder = await api.sendChatMessage({
        sessionId: session.id,
        content,
        imagePaths: images,
        providerId: target.providerId,
        model: target.model,
      })
      // Only consume the submitted draft once the backend accepts it.
      setDraft(current => current === draft ? '' : current)
      setPendingImages(current => current.filter(path => !images.includes(path)))
      setMessages(session.id, (current) => {
        const now = Math.floor(Date.now() / 1000)
        const user: ChatMessage = {
          id: `local-${Date.now()}`,
          seq: placeholder.seq - 1,
          sessionId: session.id,
          role: 'user',
          content,
          status: 'done',
          error: null,
          model: target.model,
          providerId: target.providerId,
          attachments: images,
          usage: EMPTY_USAGE,
          createdAt: now,
        }
        const existing = current.findIndex((message) => message.id === placeholder.id)
        if (current.some(m => m.role === 'user' && m.seq === user.seq)) {
          return existing >= 0 ? current : [...current, placeholder]
        }
        if (existing >= 0) {
          return [...current.slice(0, existing), user, ...current.slice(existing)]
        }
        return [...current, user, placeholder]
      })
      void refreshSessions()
    } catch (err) {
      pushToast({
        title: '发送失败',
        body: err instanceof Error ? err.message : String(err),
        tone: 'error',
      })
    } finally {
      setSubmitting(false)
    }
  }

  async function handleRetry(message: ChatMessage) {
    if (streaming) return
    try {
      const placeholder = await api.retryChatMessage(message.id)
      setMessages(message.sessionId, (current) =>
        current.map((item) => (item.id === message.id ? placeholder : item)),
      )
    } catch (err) {
      pushToast({
        title: '重试失败',
        body: err instanceof Error ? err.message : String(err),
        tone: 'error',
      })
    }
  }

  async function handleStop() {
    if (!streaming) return
    try {
      await api.cancelChatMessage(streaming.id)
    } catch (err) {
      pushToast({
        title: '停止失败',
        body: err instanceof Error ? err.message : String(err),
        tone: 'error',
      })
    }
  }

  async function handleModelChange(key: string) {
    const option = modelOptions.find((item) => item.key === key)
    if (!option) return
    setModelOverride({
      sessionId: activeSession?.id ?? '',
      providerId: option.providerId,
      model: option.model,
    })
    if (!activeSession) return
    try {
      const updated = await api.updateChatSession(activeSession.id, {
        providerId: option.providerId,
        model: option.model,
      })
      setSessions((current) =>
        current.map((session) => (session.id === updated.id ? updated : session)),
      )
    } catch (err) {
      pushToast({
        title: '切换模型失败',
        body: err instanceof Error ? err.message : String(err),
        tone: 'error',
      })
    }
  }

  async function handleApplySkill(skillId: string) {
    const prompt =
      skillId === ''
        ? ''
        : (skills.find((skill) => skill.id === skillId)?.systemPrompt ?? '')
    const session = activeSession ?? (await ensureSession())
    if (!session) return
    try {
      const updated = await api.updateChatSession(session.id, { systemPrompt: prompt })
      setSessions((current) =>
        current.map((item) => (item.id === updated.id ? updated : item)),
      )
      pushToast({
        title: prompt ? '已套用 Skill 插件' : '已清空系统提示词',
        body: activeSession?.title ?? '新会话',
        tone: 'success',
      })
    } catch (err) {
      pushToast({
        title: '套用 Skill 失败',
        body: err instanceof Error ? err.message : String(err),
        tone: 'error',
      })
    }
  }

  async function handleRenameCommit() {
    if (!renaming) return
    const title = renaming.title.trim()
    setRenaming(null)
    if (!title) return
    try {
      const updated = await api.renameChatSession(renaming.id, title)
      setSessions((current) =>
        current.map((item) => (item.id === updated.id ? updated : item)),
      )
    } catch (err) {
      pushToast({
        title: '重命名失败',
        body: err instanceof Error ? err.message : String(err),
        tone: 'error',
      })
    }
  }

  async function handleDelete(id: string) {
    const session = sessions.find((item) => item.id === id)
    if (!session) return
    if (!window.confirm(`删除会话「${session.title}」？消息会一并删除。`)) return
    try {
      await api.deleteChatSession(id)
      const rest = sessions.filter((item) => item.id !== id)
      setSessions(rest)
      if (activeId === id) {
        setActiveId(rest[0]?.id ?? '')
      }
    } catch (err) {
      pushToast({
        title: '删除会话失败',
        body: err instanceof Error ? err.message : String(err),
        tone: 'error',
      })
    }
  }

  async function handlePickImages() {
    attachImages(await pickImageFiles(true))
  }

  async function handlePaste(event: React.ClipboardEvent<HTMLTextAreaElement>) {
    const images = takeChatImages(event)
    if (!images.length) return
    setPasteCount(count => count + 1)
    try {
      for (const file of images) {
        if (activeRef.current !== activeId) break
        try {
          const path = await api.saveCanvasClipboardImage(await readChatClipboardImage(file))
          if (activeRef.current === activeId) attachImages([path])
        } catch (err) {
          pushToast({
            title: '粘贴图片失败',
            body: err instanceof Error ? err.message : String(err),
            tone: 'error',
          })
        }
      }
    } finally {
      setPasteCount(count => count - 1)
    }
  }

  function attachImages(picked: string[]) {
    for (const path of picked) void ensureImageUrl(path)
    setPendingImages((current) => [
      ...current,
      ...picked.filter((path) => !current.includes(path)),
    ])
  }

  function handleExportMarkdown() {
    if (!messages.length) return
    const md = messages
      .map((m) => `### ${m.role === 'user' ? '用户' : 'DeepSeek'}\n\n${m.content}`)
      .join('\n\n---\n\n')
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `${activeSession?.title || 'deepseek-chat'}.md`
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      if (event.nativeEvent.isComposing || event.keyCode === 229) return
      void submit()
    }
  }

  return {
    handleNewSession, handleExportMarkdown, handleCreateGroup, handleRenameCommit, handleDelete,
    assignSessionGroup, handleApplySkill, handleRetry, submit, handleKeyDown, handlePickImages,
    handleModelChange, handleStop, handlePaste, pasting, submitting,
  }
}
