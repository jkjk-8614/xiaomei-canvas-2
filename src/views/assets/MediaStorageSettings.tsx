import { useEffect, useState } from 'react'
import { api, type MediaStorageConfig, type MediaStorageInput, type MediaStorageProvider, type MediaStorageSettings } from '../../api'
import { IconUpload } from '../../components/NavIcons'
import { useWorkbench } from '../../store'
import { PROVIDERS } from '../video/videoStorage'
import './MediaStorageSettings.css'

type Draft = MediaStorageConfig & { accessKey: string; secretKey: string }

function makeDraft(
  provider: MediaStorageProvider,
  settings: MediaStorageSettings,
  currentPrefix: string,
): Draft {
  const config = settings.profiles[provider]?.config ?? {
    provider,
    endpoint: '',
    bucket: '',
    publicBaseUrl: provider === 'r2' ? currentPrefix : '',
    apiFolder: 'video-jobs',
    assetPrefix: 'canvas-materials',
  }
  return { ...config, accessKey: '', secretKey: '' }
}

export function MediaStorageSettings({ currentPrefix }: { currentPrefix: string }) {
  const [settings, setSettings] = useState<MediaStorageSettings>()
  const [draft, setDraft] = useState<Draft>()
  const [autoUpload, setAutoUpload] = useState(false)
  const [showSecret, setShowSecret] = useState(false)
  const [busy, setBusy] = useState<'test' | 'save'>()
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [testUrl, setTestUrl] = useState('')

  useEffect(() => {
    let active = true
    void api.getMediaStorage().then((saved) => {
      if (!active) return
      setSettings(saved)
      setDraft(makeDraft(saved.provider, saved, currentPrefix))
      setAutoUpload(saved.autoUpload)
    }).catch((err: unknown) => {
      if (active) setError(String(err))
    })
    return () => { active = false }
  }, [currentPrefix])

  if (!settings || !draft) {
    return <p className={error ? 'asset-settings-alert' : 'muted'} role={error ? 'alert' : 'status'}>
      {error || '正在读取图床设置…'}
    </p>
  }

  const provider = PROVIDERS.find(item => item.id === draft.provider)!
  const temporary = draft.provider === 'temp6789'
  const cloudinary = draft.provider === 'cloudinary'
  const hasCredentials = Boolean(settings.profiles[draft.provider]?.hasCredentials)
  const editingCredentials = Boolean(draft.accessKey || draft.secretKey)
  const accessKeyLabel = cloudinary ? 'API Key' : 'Access Key ID'
  const secretKeyLabel = cloudinary ? 'API Secret' : 'Secret Access Key'

  function clearFeedback() {
    setError('')
    setNotice('')
    setTestUrl('')
  }

  function selectProvider(next: MediaStorageProvider) {
    if (!settings) return
    clearFeedback()
    setDraft(makeDraft(next, settings, currentPrefix))
    setShowSecret(false)
  }

  function update(field: Exclude<keyof Draft, 'provider'>, value: string) {
    clearFeedback()
    setDraft(current => current ? { ...current, [field]: value } : current)
  }

  async function submit(action: 'save' | 'test') {
    if (!draft || busy) return
    const { accessKey, secretKey, ...config } = draft
    const input: MediaStorageInput = {
      config,
      autoUpload,
      credentials: accessKey || secretKey ? { accessKey, secretKey } : null,
    }
    clearFeedback()
    setBusy(action)
    try {
      if (action === 'test') {
        setTestUrl(await api.testMediaStorage(input))
      } else {
        const saved = await api.saveMediaStorage(input)
        useWorkbench.setState({ mediaStorage: saved })
        setSettings(saved)
        setDraft(makeDraft(saved.provider, saved, currentPrefix))
        setShowSecret(false)
        setNotice(saved.autoUpload ? '已保存，所有生成任务都将上传参考素材' : '已保存，仅视频生成时上传参考素材')
      }
    } catch (err) {
      setError(String(err))
    } finally {
      setBusy(undefined)
    }
  }

  async function copyTestUrl() {
    try {
      await navigator.clipboard.writeText(testUrl)
      setNotice('已复制测试图片地址')
    } catch (err) {
      setError(String(err))
    }
  }

  return (
    <form className="media-storage-form" aria-labelledby="media-storage-heading" onSubmit={(event) => {
      event.preventDefault()
      void submit('save')
    }}>
      <div className="media-storage-scroll">
        <section className="media-storage-section">
          <h2 id="media-storage-heading">图床 / 媒体存储</h2>
          <label className="media-storage-routing">
            <div>
              <strong>全局素材上传 · {autoUpload ? '全部生成' : '仅视频生成'}</strong>
              <small className="muted">开启后，所有生成任务都会将参考素材上传到公网图床。关闭后，仅视频生成时上传。</small>
            </div>
            <input name="autoUpload" type="checkbox" role="switch" checked={autoUpload} disabled={Boolean(busy)}
              onChange={(event) => { clearFeedback(); setAutoUpload(event.target.checked) }} />
          </label>
          <fieldset className="media-storage-providers" disabled={Boolean(busy)}>
            <legend>提供商</legend>
            <div className="media-storage-provider-options">
              {PROVIDERS.map(({ id, label }) => (
                <label key={id}>
                  <input type="radio" name="storageProvider" value={id} checked={draft.provider === id}
                    onChange={() => selectProvider(id)} />
                  <span>{label}</span>
                </label>
              ))}
            </div>
          </fieldset>
        </section>

        <fieldset className="media-storage-fields" disabled={Boolean(busy)}>
          <legend>{provider.label} 配置</legend>
          {temporary ? (
            <div className="field">
              <small className="muted">小美画布已内置应用来源，无需个人域名。首次使用请先测试上传，确认服务方已开通权限。</small>
              <small className="muted">图片（PNG、JPEG、WebP）每张最多 25 MiB，视频（MP4、MOV、WebM）每段最多 250 MiB，音频（MP3、WAV、M4A）每段最多 50 MiB。链接通常有效 72 小时，任何持链接者都能查看素材和可能保留的位置信息。请勿上传隐私素材。</small>
            </div>
          ) : (
          <div className="media-storage-grid">
            {!cloudinary && (
              <label className="field media-storage-wide" htmlFor="media-storage-endpoint">
                <span>{draft.provider === 'r2' ? 'S3 API 地址' : '上传端点'}</span>
                <input id="media-storage-endpoint" name="endpoint" type="url" required
                  value={draft.endpoint} placeholder={provider.endpoint} autoCorrect="off"
                  autoCapitalize="none" spellCheck={false} onChange={(event) => update('endpoint', event.target.value)} />
              </label>
            )}
            <label className={cloudinary ? 'field media-storage-wide' : 'field'} htmlFor="media-storage-bucket">
              <span>{cloudinary ? 'Cloud Name' : '存储桶名称'}</span>
              <input id="media-storage-bucket" name="bucket" required value={draft.bucket} autoCorrect="off"
                autoCapitalize="none" spellCheck={false} onChange={(event) => update('bucket', event.target.value)} />
            </label>
            {!cloudinary && (
              <label className="field" htmlFor="media-storage-public-url">
                <span>公网访问地址</span>
                <input id="media-storage-public-url" name="publicBaseUrl" type="url" required
                  value={draft.publicBaseUrl} placeholder="https://cdn.example.com" autoCorrect="off"
                  autoCapitalize="none" spellCheck={false} onChange={(event) => update('publicBaseUrl', event.target.value)} />
              </label>
            )}
            <label className="field" htmlFor="media-storage-access-key">
              <span>{accessKeyLabel}</span>
              <input id="media-storage-access-key" name="accessKey" required={!hasCredentials || editingCredentials}
                value={draft.accessKey} placeholder={hasCredentials ? '已保存，留空继续使用' : undefined}
                autoCorrect="off" autoCapitalize="none" spellCheck={false}
                onChange={(event) => update('accessKey', event.target.value)} />
            </label>
            <div className="field">
              <label htmlFor="media-storage-secret-key"><span>{secretKeyLabel}</span></label>
              <div className="media-storage-secret-entry">
                <input id="media-storage-secret-key" name="secretKey" type={showSecret ? 'text' : 'password'}
                  required={!hasCredentials || editingCredentials} value={draft.secretKey} autoComplete="new-password"
                  placeholder={hasCredentials ? '已保存，留空继续使用' : undefined} autoCorrect="off"
                  autoCapitalize="none" spellCheck={false} onChange={(event) => update('secretKey', event.target.value)} />
                <button type="button" className="btn small" aria-pressed={showSecret} disabled={!draft.secretKey}
                  onClick={() => setShowSecret(current => !current)}>显示密钥</button>
              </div>
            </div>
            <label className="field" htmlFor="media-storage-api-folder">
              <span>API 文件夹 <small className="muted">可选</small></span>
              <input id="media-storage-api-folder" name="apiFolder" value={draft.apiFolder} placeholder="video-jobs"
                onChange={(event) => update('apiFolder', event.target.value)} />
              <small className="muted">视频参考素材与测试图片的目录。</small>
            </label>
            <label className="field" htmlFor="media-storage-asset-prefix">
              <span>素材前缀 <small className="muted">可选</small></span>
              <input id="media-storage-asset-prefix" name="assetPrefix" value={draft.assetPrefix} placeholder="canvas-materials"
                onChange={(event) => update('assetPrefix', event.target.value)} />
              <small className="muted">全局上传使用的目录，按素材类型分文件夹。</small>
            </label>
          </div>
          )}
        </fieldset>
      </div>

      <div className="media-storage-actions">
        <div className="media-storage-footer">
          <small className="muted">测试会上传一张示例图片，并检查它的公网地址。</small>
          <div className="row">
            <button type="button" className="btn" disabled={Boolean(busy)} onClick={(event) => {
              if (event.currentTarget.form?.reportValidity()) void submit('test')
            }}>
              <IconUpload size={15} /> {busy === 'test' ? '测试中…' : '测试上传'}
            </button>
            <button type="submit" className="btn primary" disabled={Boolean(busy)}>
              {busy === 'save' ? '保存中…' : '保存并使用'}
            </button>
          </div>
        </div>
        {error && <p className="asset-settings-alert" role="alert">{error}</p>}
        <div role="status" className="media-storage-feedback">
          {notice || (testUrl && '上传成功，公网地址可访问。')}
        </div>
        {testUrl && (
          <div className="field">
            <label htmlFor="media-storage-test-url"><span>测试图片地址</span></label>
            <div className="media-storage-secret-entry">
              <input id="media-storage-test-url" value={testUrl} readOnly />
              <button type="button" className="btn small" onClick={() => void copyTestUrl()}>复制地址</button>
            </div>
          </div>
        )}
      </div>
    </form>
  )
}
