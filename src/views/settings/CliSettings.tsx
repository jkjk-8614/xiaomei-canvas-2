import { useEffect, useState } from 'react'
import { api } from '../../api'
import { type CliStatus, type CliTransport } from '../../types'
import { cliMeta } from './providerPresets'
import { useCliUpdates, updateKinds, type UpdateKind } from './useCliUpdates'

function CliUpdates({ kind, updates }: { kind: UpdateKind; updates: ReturnType<typeof useCliUpdates> }) {
  const { rows, check, busy } = updates
  return (
    <section className="api-cli-status api-cli-updates" aria-label="CLI 版本更新">
      <div className="row between">
        <strong>版本更新</strong>
        <div className="row">
          <button type="button" className="api-button" disabled={busy}
            onClick={() => void check(kind)}>检查更新</button>
          <button type="button" className="api-button" disabled={busy}
            onClick={() => updateKinds.forEach(item => void check(item))}>检查全部 CLI</button>
        </div>
      </div>
      <div aria-live="polite">
        {updateKinds.map(item => {
          const row = rows[item]
          if (!row) return null
          const { info, error, installed } = row
          return (
            <div key={item} className="row between api-cli-release">
              <div>
                <strong>{cliMeta[item].shortName}</strong>
                {info && <span> · {info.environment}</span>}
                {info && <p>当前版本 {info.current} · 最新版本 {info.latest}</p>}
                {error && <p role="alert">{error}</p>}
              </div>
              {row.busy ? <span>{row.busy === 'installing' ? '正在更新并复查…' : '正在检查更新…'}</span>
                : info?.available ? (
                  <button type="button" className="api-button api-button-primary" disabled={busy}
                    aria-label={`立即更新 ${cliMeta[item].shortName}`}
                    onClick={() => void check(item, info)}>立即更新</button>
                ) : error ? (
                  <button type="button" className="api-button" disabled={busy}
                    onClick={() => void check(item)}>重新检查</button>
                ) : <span>{installed ? '更新完成' : '已是最新版本'}</span>}
            </div>
          )
        })}
      </div>
    </section>
  )
}

export function CliSettings({
  updates,
  kind,
  active = false,
  enabling = false,
  embedded = false,
  onEnable,
}: {
  updates: ReturnType<typeof useCliUpdates>
  kind: CliTransport
  active?: boolean
  enabling?: boolean
  embedded?: boolean
  onEnable?: () => void
}) {
  const flow = kind === 'flow'
  const profile = cliMeta[kind]
  const [status, setStatus] = useState<CliStatus>()
  const [check, setCheck] = useState(0)
  const [completeCheck, setCompleteCheck] = useState(-1)
  const [error, setError] = useState('')
  const installing = kind === updates.installingKind
  const [actionError, setActionError] = useState('')
  function openGuide(url: string) {
    setActionError('')
    void api.openExternalUrl(url, true).catch(() => setActionError(`浏览器打开失败，请复制网址访问 ${url}`))
  }

  useEffect(() => {
    if (installing) return
    let mounted = true
    void api
      .detectCli(kind)
      .then(
        (result) => {
          if (mounted) {
            setStatus(result)
            setError('')
          }
        },
        (err) => {
          if (mounted) {
            setStatus(undefined)
            setError(String(err))
          }
        },
      )
      .finally(() => {
        if (mounted) setCompleteCheck(check)
      })
    return () => {
      mounted = false
    }
  }, [kind, check, installing])

  const checking = completeCheck !== check
  const login =
    status?.environment === 'Ubuntu WSL'
      ? `wsl -d Ubuntu --exec sh -c 'PATH=$HOME/.local/bin:$HOME/bin:$PATH exec ${profile.login}'`
      : profile.login

  return (
    <div className={`api-cli-panel${embedded ? ' is-embedded' : ''}`}>
      {!embedded && (
        <header className="api-panel-heading">
          <div>
            <h2>{profile.name}</h2>
            <p>{profile.type} · {flow ? '使用小美画布内置窗口' : '使用本机 CLI 登录'}</p>
          </div>
          {!active && onEnable && (
            <button
              type="button"
              className="api-button api-button-primary"
              disabled={enabling}
              onClick={onEnable}
            >
              {enabling ? '添加中…' : '添加到平台列表'}
            </button>
          )}
        </header>
      )}
      {kind === 'dreamina_canvas' && (
        <div className="api-cli-note">
          <p>单独登录后点击「拉取模型」或「刷新目录」，勾选账号可用的图片模型并保存。每个任务会在即梦新建云端画布，上传提示词和参考图。分辨率默认跟随模型。</p>
          <p>生成前会自动查询本次任务的积分上限，确认后才会生成。取消不会提交生成，已上传的草稿和参考图仍保留在即梦画布。</p>
        </div>
      )}
      {kind === 'doubao_cli' && (
        <div className="api-cli-note">
          <p>
            安装后打开登录窗口，用手机豆包扫码，再点「重新检测」。生成会使用账号额度，视频仅请求免费额度。CLI 可执行本机命令，请只提交可信内容。
          </p>
        </div>
      )}
      <section className="api-cli-status">
        <div className="row between">
          <strong aria-live="polite">
            {installing ? `正在下载安装${profile.shortName}…` : checking ? '正在检测…' : status ? (flow ? '内置窗口可用' : '已安装') : flow ? '检测失败' : '未检测到可用的 CLI'}
          </strong>
          <button
            type="button"
            className="api-button"
            disabled={checking || (!flow && updates.busy)}
            onClick={() => {
              setActionError('')
              setCheck(check + 1)
              if (kind !== 'flow' && kind !== 'doubao_cli' && kind !== 'dreamina_canvas' && updates.rows[kind]) void updates.check(kind)
            }}
          >
            重新检测
          </button>
        </div>
        {status && (
          <p>
            {(kind === 'flow' || kind === 'doubao_cli' || kind === 'dreamina_canvas' || !updates.rows[kind]?.info) && <>{!flow && '当前版本 '}{status.version} · {status.environment} · </>}
            {flow ? '登录状态请在 Flow 窗口查看' : status.loggedIn === true
              ? '已登录'
              : status.loggedIn === false
                ? '未登录'
                : '登录状态由 CLI 确认'}
          </p>
        )}
        {actionError ? <p role="alert">{actionError}</p> : !installing && !checking && error && <p role="alert">{error}</p>}
        <div className="row" style={{ flexWrap: 'wrap' }}>
          {!status && kind !== 'flow' && !checking && !installing && (
            <button type="button" className="api-button api-button-primary" disabled={updates.busy || checking}
              onClick={() => {
                setActionError('')
                setCompleteCheck(-1)
                void updates.install(kind).catch(err => setActionError(String(err)))
              }}>一键安装{profile.shortName}</button>
          )}
          {(status || flow) && (
            <button
              type="button"
              className="api-button"
              disabled={!status || checking}
              onClick={() => {
                setActionError('')
                void api.openCliLogin(kind).catch((err) => setActionError(String(err)))
              }}
            >
              {flow ? '打开内置窗口' : '打开登录窗口'}
            </button>
          )}
          <button type="button" className="api-button"
            onClick={() => openGuide(profile.docs)}>
            {flow ? 'Flow 帮助' : '安装与更新说明'} ↗
          </button>
        </div>
        {flow ? <p>画布生成会在内置 Flow 新建项目，上传提示词和参考图，按所选参数生成并回传结果。提交会使用当前账号额度，遇到登录或验证请在内置窗口完成。</p> : status ? <p>点击「打开登录窗口」完成授权。已配置系统路径时也可在终端运行 <code>{login}</code></p> : !checking && !installing && <p>从官方源下载并校验，仅安装到当前用户的小美画布目录（Windows x64）。</p>}
      </section>
      {kind !== 'flow' && kind !== 'doubao_cli' && kind !== 'dreamina_canvas' && <CliUpdates kind={kind} updates={updates} />}
    </div>
  )
}
