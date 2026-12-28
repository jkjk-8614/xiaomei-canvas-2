import { api } from '../../api'
import { ProviderSelectOptions } from '../../components/ProviderSelectOptions'
import {
  IconDownload, IconFilm, IconFolder, IconGear, IconImage, IconPlay, IconPlus, IconRefresh, IconTrash,
  IconX,
} from '../../components/NavIcons'
import type { AppPreferences } from '../../types'
import { AssetPickerModal } from '../ecommerce/ecommerceHelpers'
import { PROMPT_TEMPLATES, DURATION_QUICK, CATEGORY_OPTIONS, STATUS_TEXT } from './videoPresets'
import { useVideoWorkbenchViewState } from './useVideoWorkbenchViewState'
import { useVideoGroupActions } from './useVideoGroupActions'
import { useVideoJobActions } from './useVideoJobActions'
import './VideoWorkbenchView.css'

export function VideoWorkbenchView() {
  const videoWorkbenchViewState = useVideoWorkbenchViewState()
  const videoGroupActions = useVideoGroupActions({ videoWorkbenchViewState })
  const videoJobActions = useVideoJobActions({ videoWorkbenchViewState })

  const {
    groups, selectedGroupIds, setConfigOpen, busy, error, setError, setNewGroupName, setNewGroupImages,
    setNewGroupOpen, setSelectedGroupIds, prefs, canvasPreviewCache, imageCache, pickImageFiles,
    setPickerTarget, activeTemplate, setActiveTemplate, setPrompt, prompt, activeProvider,
    setProviderId, setModel, videoProviders, activeModel, availableModels, durations, duration,
    setDuration, ratio, setRatio, ratios, resolution, setResolution, resolutions, category, setCategory,
    customCategory, setCustomCategory, optCopyExpert, setOptCopyExpert, optAddModel, setOptAddModel,
    optVoiceover, setOptVoiceover, optSubtitles, setOptSubtitles, yanzu, optAutoRetry, setOptAutoRetry,
    jobs, loadAll, retryingJobIds, setJobs, configDialogRef, setSourceDraft, setPublicBaseUrlDraft,
    lightDismiss, source, publicBaseUrlDraft, publicBaseUrl, setPrefs, setTab, mediaStorage,
    newGroupDialogRef, newGroupName, newGroupImages, pickerTarget, previewVideoUrl, setPreviewVideoUrl,
  } = videoWorkbenchViewState
  const { refreshFromFolder, renameGroup, removeGroup, updateGroupImages, handleCreateGroup } = videoGroupActions
  const {
    isConfigReady, videoStatus, storage, submitSelectedGroups, updateVideoJob, retryVideoJob,
    previewJobVideo, assetDirDisplay, outputDirDisplay, draftStorage, saveVideoConfig,
  } = videoJobActions

  return (
    <div className="vw-page">
      <header className="vw-topbar">
        <div className="vw-title-block">
          <div className="vw-title-row">
            <h1>视频工作台</h1>
            <span className="vw-count-badge">素材组 {groups.length}</span>
            <span className="vw-count-badge">已选 {selectedGroupIds.length}</span>
          </div>
          <p className="muted">批量管理商品素材组、编排提示词并在线预览成片</p>
        </div>

        <div className="row">
          <button
            type="button"
            className="vw-config-pill"
            onClick={() => setConfigOpen(true)}
          >
            <span className={`vw-dot ${isConfigReady ? 'ok' : 'warn'}`} />
            <span>
              {[videoStatus, storage.label].filter(Boolean).join(' · ')}
            </span>
            <IconGear size={14} />
          </button>
          <button
            type="button"
            className="btn small"
            disabled={busy}
            onClick={() => void refreshFromFolder()}
          >
            <IconRefresh size={14} /> 刷新素材
          </button>
        </div>
      </header>

      {error && (
        <div className="vw-error" role="alert">
          <span>{error}</span>
          <button type="button" className="btn small" onClick={() => setError('')}>
            关闭
          </button>
        </div>
      )}

      <div className="vw-scroll">
        {/* 1. 素材库 */}
        <section className="card vw-card">
          <div className="row between vw-card-head">
            <div className="row">
              <h2>素材库</h2>
              <span className="vw-count-badge">{groups.length}</span>
            </div>
            <div className="row">
              <button
                type="button"
                className="btn small primary"
                onClick={() => {
                  setNewGroupName(`素材组 ${groups.length + 1}`)
                  setNewGroupImages([])
                  setNewGroupOpen(true)
                }}
              >
                <IconPlus size={14} /> 新建素材组
              </button>
              <button
                type="button"
                className="btn small"
                disabled={groups.length === 0}
                onClick={() => setSelectedGroupIds(groups.map((g) => g.id))}
              >
                全选
              </button>
              <button
                type="button"
                className="btn small"
                disabled={selectedGroupIds.length === 0}
                onClick={() => setSelectedGroupIds([])}
              >
                清除选择
              </button>
              <button
                type="button"
                className="btn small"
                onClick={() => {
                  if (prefs.videoAssetDir) {
                    void api.openFolder(prefs.videoAssetDir).catch((e) => setError(String(e)))
                  } else {
                    setConfigOpen(true)
                  }
                }}
              >
                <IconFolder size={14} /> 打开本地素材目录
              </button>
            </div>
          </div>

          {groups.length === 0 ? (
            <div className="vw-empty-drop">
              <IconImage size={26} />
              <strong>还没有素材组</strong>
              <span className="muted">
                点击下方按钮新建第一个商品素材组，或把图片按子文件夹放入本地素材目录后点击「刷新素材」。
              </span>
              <div className="row">
                <button
                  type="button"
                  className="btn primary"
                  onClick={() => {
                    setNewGroupName('商品素材组 1')
                    setNewGroupImages([])
                    setNewGroupOpen(true)
                  }}
                >
                  <IconPlus size={14} /> 新建素材组
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    if (prefs.videoAssetDir) {
                      void api.openFolder(prefs.videoAssetDir).catch((e) => setError(String(e)))
                    } else {
                      setConfigOpen(true)
                    }
                  }}
                >
                  打开本地素材目录
                </button>
              </div>
            </div>
          ) : (
            <div className="vw-group-grid">
              {groups.map((group) => {
                const checked = selectedGroupIds.includes(group.id)
                return (
                  <article
                    key={group.id}
                    className={`vw-group-card ${checked ? 'selected' : ''}`}
                  >
                    <div className="row between">
                      <label className="vw-group-check">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setSelectedGroupIds((curr) =>
                              curr.includes(group.id)
                                ? curr.filter((x) => x !== group.id)
                                : [...curr, group.id],
                            )
                          }
                        />
                        <input
                          className="vw-group-name-input"
                          defaultValue={group.name}
                          aria-label="素材组名称"
                          onBlur={(e) => void renameGroup(group, e.target.value)}
                        />
                      </label>
                      <button
                        type="button"
                        className="btn small"
                        aria-label="删除素材组"
                        onClick={() => void removeGroup(group.id)}
                      >
                        <IconTrash size={13} />
                      </button>
                    </div>

                    <div className="vw-group-thumbs">
                      {group.imagePaths.map((p) => {
                        const thumb = canvasPreviewCache[p]?.url ?? imageCache[p]
                        return (
                          <div key={p} className="vw-mini-thumb">
                            {thumb ? <img src={thumb} alt="" /> : <IconImage size={16} />}
                            <button
                              type="button"
                              aria-label="移除参考图"
                              onClick={() =>
                                void updateGroupImages(
                                  group,
                                  group.imagePaths.filter((x) => x !== p),
                                )
                              }
                            >
                              <IconX size={10} />
                            </button>
                          </div>
                        )
                      })}
                      <button
                        type="button"
                        className="vw-mini-add"
                        title="从本机添加图片"
                        onClick={async () => {
                          const picked = await pickImageFiles(true)
                          if (picked.length) {
                            await updateGroupImages(group, [
                              ...new Set([...group.imagePaths, ...picked]),
                            ])
                          }
                        }}
                      >
                        <IconPlus size={14} />
                      </button>
                      <button
                        type="button"
                        className="vw-mini-add"
                        title="从素材库选择"
                        onClick={() =>
                          setPickerTarget({ groupId: group.id, current: group.imagePaths })
                        }
                      >
                        <IconFolder size={13} />
                      </button>
                    </div>
                    <small className="muted">共 {group.imagePaths.length} 张参考图</small>
                  </article>
                )
              })}
            </div>
          )}
        </section>

        {/* 2. 生成设置 */}
        <section className="card vw-card">
          <div className="row between vw-card-head">
            <h2>生成设置</h2>
            <div className="row vw-templates">
              <span className="muted">快捷模板：</span>
              {PROMPT_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  className={`vw-tpl-chip ${activeTemplate === tpl.id ? 'active' : ''}`}
                  onClick={() => {
                    setActiveTemplate(tpl.id)
                    setPrompt(tpl.prompt)
                  }}
                >
                  {tpl.label}
                </button>
              ))}
            </div>
          </div>

          <div className="vw-settings-grid">
            <label className="field">
              <span>视频提示词</span>
              <textarea
                rows={5}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="描述商品镜头调度、细节特写与光影节奏…"
              />
            </label>

            <div className="vw-right-params">
              <div className="vw-model-row">
                <label className="field">
                  <span>API 平台</span>
                  <select
                    value={activeProvider?.id ?? ''}
                    onChange={(e) => {
                      setProviderId(e.target.value)
                      setModel('')
                    }}
                  >
                    {videoProviders.length === 0 && <option value="">请先配置视频 API 平台</option>}
                    <ProviderSelectOptions providers={videoProviders.map(({ provider }) => provider)} />
                  </select>
                </label>
                <label className="field">
                  <span>视频模型</span>
                  <select value={activeModel} onChange={(e) => setModel(e.target.value)}>
                    {availableModels.length === 0 && <option value="">暂无视频模型</option>}
                    {availableModels.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="vw-subparam-row">
                <div className="field">
                  <span>时长</span>
                  <div className="vw-duration-bar">
                    {DURATION_QUICK.filter(sec => durations.includes(sec)).map((sec) => (
                      <button
                        key={sec}
                        type="button"
                        className={`vw-sec-btn ${duration === sec ? 'active' : ''}`}
                        onClick={() => setDuration(sec)}
                      >
                        {sec}s
                      </button>
                    ))}
                    <select
                      aria-label="精确秒数"
                      value={duration}
                      onChange={(e) => setDuration(Number(e.target.value))}
                    >
                      {durations.map((sec) => (
                        <option key={sec} value={sec}>
                          {sec} 秒
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <label className="field">
                  <span>比例</span>
                  <select value={ratio} onChange={(e) => setRatio(e.target.value)}>
                    {ratios.map((item) => (
                      <option key={item.value} value={item.value}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="field">
                  <span>分辨率</span>
                  <select
                    value={resolution}
                    onChange={(e) => setResolution(e.target.value)}
                  >
                    {resolutions.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </div>
          </div>

          <div className="vw-enhance-row">
            <label className="vw-cat-field">
              <span>商品分类</span>
              <select value={category} onChange={(e) => setCategory(e.target.value)}>
                {CATEGORY_OPTIONS.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
            {category === '自定义品类' && (
              <input
                className="vw-custom-cat"
                value={customCategory}
                onChange={(e) => setCustomCategory(e.target.value)}
                placeholder="输入商品品类名称"
              />
            )}
            <label className="vw-check-pill">
              <input
                type="checkbox"
                checked={optCopyExpert}
                onChange={(e) => setOptCopyExpert(e.target.checked)}
              />
              <span>文案专家</span>
            </label>
            <label className="vw-check-pill">
              <input
                type="checkbox"
                checked={optAddModel}
                onChange={(e) => setOptAddModel(e.target.checked)}
              />
              <span>添加模特</span>
            </label>
            <label className="vw-check-pill">
              <input
                type="checkbox"
                checked={optVoiceover}
                onChange={(e) => setOptVoiceover(e.target.checked)}
              />
              <span>人声口播</span>
            </label>
            <label className="vw-check-pill">
              <input
                type="checkbox"
                checked={optSubtitles}
                onChange={(e) => setOptSubtitles(e.target.checked)}
              />
              <span>画面字幕</span>
            </label>
          </div>

          <div className="row between vw-submit-bar">
            {yanzu ? <small className="muted">提交中断后按原请求号查询</small> : <label className="row" style={{ cursor: 'pointer' }} title="平台明确返回生成失败或限流时，自动重试一次">
              <input
                type="checkbox"
                checked={optAutoRetry}
                onChange={(e) => setOptAutoRetry(e.target.checked)}
              />
              <span>全局失败自动重试</span>
            </label>}
            <button
              type="button"
              className="btn primary vw-run-btn"
              disabled={busy}
              onClick={() => void submitSelectedGroups()}
            >
              <IconPlay size={15} />
              <span>
                {busy
                  ? '正在提交视频任务…'
                  : `生成所选素材组${selectedGroupIds.length ? ` (${selectedGroupIds.length})` : ''}`}
              </span>
            </button>
          </div>
        </section>

        {/* 3. 生成队列 */}
        <section className="card vw-card">
          <div className="row between vw-card-head">
            <div className="row">
              <h2>生成队列</h2>
              <span className="vw-count-badge">{jobs.length}</span>
            </div>
            <button
              type="button"
              className="btn small"
              disabled={jobs.every((j) => j.status === 'queued' || j.status === 'running')}
              onClick={async () => {
                await api.clearFinishedVideoJobs().catch(() => {})
                await loadAll()
              }}
            >
              清理已结束任务
            </button>
          </div>

          {jobs.length === 0 ? (
            <div className="vw-queue-empty">
              <IconFilm size={26} />
              <strong>暂无视频任务</strong>
              <span className="muted">
                选中上方素材组并点击「生成所选素材组」，任务进度与成片预览会显示在这里。
              </span>
            </div>
          ) : (
            <div className="vw-table-wrap">
              <table className="vw-table">
                <thead>
                  <tr>
                    <th>素材组 / 成片</th>
                    <th>参考图</th>
                    <th>参数</th>
                    <th>提交日期</th>
                    <th>状态</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {jobs.map((job) => (
                    <tr key={job.id}>
                      <td>
                        <strong>{job.groupName}</strong>
                        <div className="muted vw-prompt-snippet" title={job.prompt}>
                          {job.prompt}
                        </div>
                        {job.error && <div className="error-line">{job.error}</div>}
                      </td>
                      <td className="mono">{job.imagePaths.length} 张</td>
                      <td className="mono">
                        {job.model} · {String(job.params.duration ?? 10)}s ·{' '}
                        {String(job.params.ratio ?? '9:16')} ·{' '}
                        {String(job.params.resolution ?? '720P')}
                      </td>
                      <td className="mono muted">
                        {new Date(job.createdAt * 1000).toLocaleString('zh-CN', { hour12: false })}
                      </td>
                      <td>
                        <span className={`badge status-${job.status}`}>
                          {STATUS_TEXT[job.status]}
                        </span>
                      </td>
                      <td>
                        <div className="row">
                          {job.status === 'running' && job.remoteId && (
                            <button
                              type="button"
                              className="btn small"
                              onClick={() => void updateVideoJob(job.id, api.pollVideoWorkbenchJob)}
                            >
                              查进度
                            </button>
                          )}
                          {(job.status === 'queued' || job.status === 'running') && (
                            <button
                              type="button"
                              className="btn small"
                              title="停止本地任务。平台已收到的请求可能继续生成并计费"
                              onClick={() => void updateVideoJob(job.id, api.cancelVideoWorkbenchJob)}
                            >
                              取消
                            </button>
                          )}
                          {job.status === 'failed' && (
                            <button type="button" className="btn small" disabled={retryingJobIds.includes(job.id)}
                              onClick={() => void retryVideoJob(job.id)}>
                              {retryingJobIds.includes(job.id) ? '重试中…' : '重试'}
                            </button>
                          )}
                          {job.resultPath && (
                            <>
                              <button
                                type="button"
                                className="btn small primary"
                                onClick={() => void previewJobVideo(job)}
                              >
                                预览
                              </button>
                              <button
                                type="button"
                                className="btn small"
                                onClick={() => void api.saveCanvasFiles([job.resultPath!])}
                              >
                                <IconDownload size={13} /> 下载
                              </button>
                            </>
                          )}
                          {job.status !== 'running' && job.status !== 'queued' && (
                            <button
                              type="button"
                              className="btn small danger"
                              disabled={retryingJobIds.includes(job.id)}
                              onClick={async () => {
                                try {
                                  await api.deleteVideoWorkbenchJob(job.id)
                                  setJobs(current => current.filter(item => item.id !== job.id))
                                } catch (error) {
                                  setError(error instanceof Error ? error.message : String(error))
                                }
                              }}
                            >
                              删除
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <footer className="vw-footer">
          <div className="vw-path-item">
            <span className="muted">素材目录：</span>
            <span className="mono">{assetDirDisplay}</span>
            <button
              type="button"
              className="vw-link-btn"
              onClick={() => {
                if (prefs.videoAssetDir) {
                  void api.openFolder(prefs.videoAssetDir).catch((e) => setError(String(e)))
                } else {
                  setConfigOpen(true)
                }
              }}
            >
              打开目录
            </button>
          </div>
          <div className="vw-path-item">
            <span className="muted">输出目录：</span>
            <span className="mono">{outputDirDisplay}</span>
            <button
              type="button"
              className="vw-link-btn"
              onClick={() => {
                if (prefs.videoOutputDir) {
                  void api.openFolder(prefs.videoOutputDir).catch((e) => setError(String(e)))
                } else {
                  setConfigOpen(true)
                }
              }}
            >
              打开目录
            </button>
          </div>
        </footer>
      </div>

      {/* 配置弹窗 */}
      <dialog
        ref={configDialogRef}
        className="ec-modal-dialog"
        aria-labelledby="vw-config-title"
        {...({ closedby: 'any' } as Record<string, string>)}
        onClose={() => {
          setSourceDraft(undefined)
          setPublicBaseUrlDraft(null)
          setConfigOpen(false)
        }}
        onPointerDown={lightDismiss.onPointerDown}
        onPointerUp={lightDismiss.onPointerUp}
      >
        <header className="ec-picker-head">
          <h2 id="vw-config-title">视频工作台配置</h2>
          <button type="button" className="btn small" onClick={() => setConfigOpen(false)}>
            <IconX size={15} />
          </button>
        </header>
        <div className="ec-modal-body">
          <div className="field">
            <label htmlFor="video-reference-source">视频参考图发送方式</label>
            <select id="video-reference-source" value={source} disabled={busy}
              onChange={event => setSourceDraft(event.target.value as AppPreferences['videoReferenceSource'])}>
              <option value="auto">沿用资产管理设置</option>
              <option value="temp6789">6789 临时图床（无需自有公网）</option>
              <option value="publicUrl">自有公网（使用已上传的图片）</option>
            </select>
            <small className="muted" aria-live="polite" style={{ overflowWrap: 'anywhere' }}>{draftStorage.detail}</small>
            {(source === 'publicUrl' || (source === 'auto' && !draftStorage.uploading)) && (
              <label className="field">
                <span>{source === 'publicUrl' ? '自有公网地址前缀' : '素材公网地址前缀（可选）'}</span>
                <input
                  value={publicBaseUrlDraft ?? publicBaseUrl}
                  placeholder="例如：https://cdn.example.com/video-assets"
                  onChange={(event) => setPublicBaseUrlDraft(event.target.value)}
                />
              </label>
            )}
          </div>
          <label className="field">
            <span>本地素材目录</span>
            <div className="row">
              <input
                style={{ flex: 1 }}
                value={prefs.videoAssetDir ?? ''}
                onChange={(e) => setPrefs((curr) => ({ ...curr, videoAssetDir: e.target.value }))}
              />
              <button
                type="button"
                className="btn small"
                onClick={async () => {
                  const dir = await api.pickFolder().catch(() => null)
                  if (dir) setPrefs((curr) => ({ ...curr, videoAssetDir: dir }))
                }}
              >
                选择
              </button>
            </div>
          </label>
          <label className="field">
            <span>成片输出目录</span>
            <div className="row">
              <input
                style={{ flex: 1 }}
                value={prefs.videoOutputDir ?? ''}
                onChange={(e) => setPrefs((curr) => ({ ...curr, videoOutputDir: e.target.value }))}
              />
              <button
                type="button"
                className="btn small"
                onClick={async () => {
                  const dir = await api.pickFolder().catch(() => null)
                  if (dir) setPrefs((curr) => ({ ...curr, videoOutputDir: dir }))
                }}
              >
                选择
              </button>
            </div>
          </label>
          <div className="row between">
            <button
              type="button"
              className="btn small"
              onClick={() => {
                setConfigOpen(false)
                setTab('settings')
              }}
            >
              前往 API 设置管理视频模型
            </button>
            <div className="row">
              <button type="button" className="btn" onClick={() => setConfigOpen(false)}>
                取消
              </button>
              <button
                type="button"
                className="btn primary"
                disabled={busy || draftStorage.blocked || (source === 'temp6789' && !mediaStorage)}
                onClick={() => void saveVideoConfig()}
              >
                保存配置
              </button>
            </div>
          </div>
        </div>
      </dialog>

      {/* 新建素材组弹窗 */}
      <dialog
        ref={newGroupDialogRef}
        className="ec-modal-dialog"
        aria-labelledby="vw-new-group-title"
        {...({ closedby: 'any' } as Record<string, string>)}
        onClose={() => setNewGroupOpen(false)}
        onPointerDown={lightDismiss.onPointerDown}
        onPointerUp={lightDismiss.onPointerUp}
      >
        <header className="ec-picker-head">
          <h2 id="vw-new-group-title">新建商品素材组</h2>
          <button type="button" className="btn small" onClick={() => setNewGroupOpen(false)}>
            <IconX size={15} />
          </button>
        </header>
        <div className="ec-modal-body">
          <label className="field">
            <span>素材组名称</span>
            <input
              value={newGroupName}
              onChange={(e) => setNewGroupName(e.target.value)}
              placeholder="例如：秋季新品摆台相框"
            />
          </label>
          <div className="row">
            <button
              type="button"
              className="btn small"
              onClick={async () => {
                const picked = await pickImageFiles(true)
                if (picked.length) setNewGroupImages((curr) => [...new Set([...curr, ...picked])])
              }}
            >
              <IconPlus size={13} /> 选择本机图片
            </button>
            <button
              type="button"
              className="btn small"
              onClick={() => setPickerTarget({ groupId: 'new', current: newGroupImages })}
            >
              <IconFolder size={13} /> 从素材库选择
            </button>
            <span className="muted">已选 {newGroupImages.length} 张</span>
          </div>
          {newGroupImages.length > 0 && (
            <div className="vw-group-thumbs">
              {newGroupImages.map((p) => {
                const thumb = canvasPreviewCache[p]?.url ?? imageCache[p]
                return (
                  <div key={p} className="vw-mini-thumb">
                    {thumb ? <img src={thumb} alt="" /> : <IconImage size={16} />}
                    <button
                      type="button"
                      aria-label="移除图片"
                      onClick={() => setNewGroupImages((curr) => curr.filter((x) => x !== p))}
                    >
                      <IconX size={10} />
                    </button>
                  </div>
                )
              })}
            </div>
          )}
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn" onClick={() => setNewGroupOpen(false)}>
              取消
            </button>
            <button
              type="button"
              className="btn primary"
              disabled={busy}
              onClick={() => void handleCreateGroup()}
            >
              创建素材组
            </button>
          </div>
        </div>
      </dialog>

      {/* 素材库选择弹窗 */}
      {pickerTarget && (
        <AssetPickerModal
          key={`${pickerTarget.groupId}-${pickerTarget.current.join('|')}`}
          open
          initialSelected={pickerTarget.current}
          onConfirm={(paths) => {
            if (pickerTarget.groupId === 'new') {
              setNewGroupImages(paths)
            } else {
              const target = groups.find((g) => g.id === pickerTarget.groupId)
              if (target) void updateGroupImages(target, paths)
            }
          }}
          onClose={() => setPickerTarget(null)}
        />
      )}

      {/* 成片预览灯箱 */}
      {previewVideoUrl && (
        <div
          className="lightbox"
          onClick={() => {
            setPreviewVideoUrl(null)
          }}
        >
          <div className="lightbox-inner" onClick={(e) => e.stopPropagation()}>
            <video src={previewVideoUrl.url} controls autoPlay style={{ maxHeight: '72vh', maxWidth: '80vw' }} />
            <div className="row between">
              <strong>{previewVideoUrl.title}</strong>
              <button
                type="button"
                className="btn small"
                onClick={() => {
                  setPreviewVideoUrl(null)
                }}
              >
                关闭
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
