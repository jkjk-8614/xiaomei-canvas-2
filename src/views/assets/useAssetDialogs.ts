import { useCallback, useRef, useState } from 'react'
import { api } from '../../api'
import { useDialogLightDismiss } from '../../components/dialogLightDismiss'
import type { Asset } from '../../types'

export function useAssetDialogs() {

  // 重命名 / 移动 / 标签编辑弹窗
  const [editing, setEditing] = useState<Asset | null>(null)
  const [editMode, setEditMode] = useState<'rename' | 'move' | 'tags'>('rename')
  const [editName, setEditName] = useState('')
  const [editFolder, setEditFolder] = useState('')
  const [editTagsText, setEditTagsText] = useState('')
  const [editToneText, setEditToneText] = useState('')
  const [editStyleText, setEditStyleText] = useState('')
  const [editError, setEditError] = useState('')
  const [savingEdit, setSavingEdit] = useState(false)

  // 大图预览灯箱（原生 <dialog closedby="any">）
  const [lightboxAsset, setLightboxAsset] = useState<Asset | null>(null)
  const [zoomed, setZoomed] = useState(false)
  const centerZoomedImage = useCallback((image: HTMLImageElement | null) => {
    image?.scrollIntoView({ block: 'center', inline: 'center' })
  }, [])
  const [detailPreviewState, setDetailPreviewState] = useState<{
    assetId: string
    preview: Awaited<ReturnType<typeof api.readAssetPreview>> | null
  } | null>(null)
  const [reverseBusy, setReverseBusy] = useState(false)
  const [reverseDraftState, setReverseDraftState] = useState<{ assetId: string; text: string } | null>(null)

  const editDialog = useRef<HTMLDialogElement>(null)
  const lightboxDialog = useRef<HTMLDialogElement>(null)
  const resultsBody = useRef<HTMLDivElement>(null)
  const lightDismiss = useDialogLightDismiss()
  const lightboxDismiss = useDialogLightDismiss()


  return {
    resultsBody, detailPreviewState, lightboxAsset, reverseDraftState,
    setDetailPreviewState, lightboxDialog, setEditing, setEditMode, setEditName, setEditFolder,
    setEditTagsText, setEditToneText, setEditStyleText, setEditError, editDialog, editing, savingEdit,
    editMode, editTagsText, editToneText, editStyleText, setSavingEdit, editName, editFolder,
    setReverseBusy, setReverseDraftState, setZoomed, setLightboxAsset, reverseBusy, lightDismiss,
    editError, lightboxDismiss, zoomed, centerZoomedImage,
  }
}
