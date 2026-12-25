import { api } from '../../api'
import { ProviderSelectOptions } from '../../components/ProviderSelectOptions'
import { IconCheck, IconDownload, IconFolderMove, IconSparkle, IconTrash } from '../../components/NavIcons'
import { type Asset, type Provider } from '../../types'
import { type NavScope } from './assetCollections'
import { type Dispatch, type SetStateAction } from 'react'

interface Props {
  checkedIds: string[]
  checkedImageCount: number
  setCheckedIds: Dispatch<SetStateAction<string[]>>
  pageAssets: Asset[]
  checkedAssets: Asset[]
  copySelectedToCanvas: (targetAssets: Asset[]) => Promise<void>
  addAssetsToImageLibrary: (ids: string[]) => void
  navScope: NavScope
  bulkMoveSelected: () => Promise<void>
  bulkTrashSelected: () => Promise<void>
  activeAiProvider: Provider | undefined
  setAiProviderId: Dispatch<SetStateAction<string>>
  chatProviders: Provider[]
  activeAiModel: string
  setAiModel: Dispatch<SetStateAction<string>>
  aiPromptText: string
  setAiPromptText: Dispatch<SetStateAction<string>>
  aiBusy: boolean
  runSmartClassify: (targetAssets: Asset[]) => Promise<void>
  runReversePrompt: (targetAssets: Asset[], customHint?: string) => Promise<void>
  runBatchCutout: (targetAssets: Asset[]) => Promise<void>
}

export function AssetBatchActions({
  checkedIds,
  checkedImageCount,
  setCheckedIds,
  pageAssets,
  checkedAssets,
  copySelectedToCanvas,
  addAssetsToImageLibrary,
  navScope,
  bulkMoveSelected,
  bulkTrashSelected,
  activeAiProvider,
  setAiProviderId,
  chatProviders,
  activeAiModel,
  setAiModel,
  aiPromptText,
  setAiPromptText,
  aiBusy,
  runSmartClassify,
  runReversePrompt,
  runBatchCutout,
}: Props) {
  return (
    <div className="am-batch-panel">
      <div className="am-batch-row">
        <span className="am-batch-caption">
          <strong>管理</strong> · 已选 {checkedIds.length} 个，其中 {checkedImageCount} 张图片
        </span>
        <div className="am-batch-actions">
          <button
            type="button"
            className="btn small"
            onClick={() => setCheckedIds(pageAssets.map((a) => a.id))}
          >
            <IconCheck size={12} /> 全选
          </button>
          <button
            type="button"
            className="btn small"
            disabled={!checkedIds.length}
            onClick={() => setCheckedIds([])}
          >
            清空
          </button>
          <button
            type="button"
            className="btn small"
            disabled={!checkedAssets.length}
            onClick={() => void api.saveCanvasFiles(checkedAssets.map((a) => a.path))}
          >
            <IconDownload size={12} /> 下载所选
          </button>
          <button
            type="button"
            className="btn small"
            disabled={!checkedImageCount}
            onClick={() => void copySelectedToCanvas(checkedAssets)}
          >
            复制到画布
          </button>
          <button
            type="button"
            className="btn small"
            disabled={!checkedImageCount}
            onClick={() => addAssetsToImageLibrary(checkedAssets.map((a) => a.id))}
          >
            加入图片资产库
          </button>
          <button
            type="button"
            className="btn small"
            disabled={!checkedIds.length || navScope.kind === 'trash'}
            onClick={() => void bulkMoveSelected()}
          >
            <IconFolderMove size={12} /> 移动
          </button>
          <button
            type="button"
            className="btn small danger"
            disabled={!checkedIds.length || navScope.kind === 'trash'}
            onClick={() => void bulkTrashSelected()}
          >
            <IconTrash size={12} /> 移入回收站
          </button>
        </div>
      </div>

      <div className="am-batch-row am-batch-ai-row">
        <span className="am-batch-caption"><strong>AI 处理</strong></span>
        <select
          aria-label="AI 平台"
          value={activeAiProvider?.id ?? ''}
          onChange={(e) => setAiProviderId(e.target.value)}
        >
          {chatProviders.length === 0 ? (
            <option value="">未配置平台</option>
          ) : (
            <ProviderSelectOptions providers={chatProviders} />
          )}
        </select>
        <select
          aria-label="AI 模型"
          value={activeAiModel}
          onChange={(e) => setAiModel(e.target.value)}
        >
          {!activeAiProvider || activeAiProvider.models.length === 0 ? (
            <option value="">无可用模型</option>
          ) : (
            activeAiProvider.models.map((m) => <option key={m} value={m}>{m}</option>)
          )}
        </select>
        <input
          value={aiPromptText}
          onChange={(e) => setAiPromptText(e.target.value)}
          placeholder="描述图片或分类要求"
          style={{ flex: 1, minWidth: '8rem' }}
        />
        <button
          type="button"
          className="btn small"
          disabled={aiBusy || !checkedImageCount}
          onClick={() => void runSmartClassify(checkedAssets)}
        >
          <IconSparkle size={12} /> 智能分类
        </button>
        <button
          type="button"
          className="btn small dark-run"
          disabled={aiBusy || !checkedImageCount}
          onClick={() => void runReversePrompt(checkedAssets, aiPromptText)}
        >
          提示词反推
        </button>
        <button
          type="button"
          className="btn small"
          disabled={aiBusy || !checkedImageCount}
          onClick={() => void runBatchCutout(checkedAssets)}
        >
          去背景
        </button>
      </div>
    </div>
  )
}
