import { Fragment, type ReactNode } from 'react'
import { IconGear, IconImageTool, IconReload } from '../../../components/NavIcons'
import {
  parseTimestampToSeconds,
  type ParsedBreakdownShot,
  type ParsedVideoBreakdown,
} from './videoBreakdownModel'

const COMPACT_OVERVIEW_KEYS = new Set(['视频时长', '画幅比例', '视频分辨率', '视频帧率'])

interface ShotDetailEntry {
  label: string
  value: string
  emphasize?: boolean
}

function buildShotDetails(shot: ParsedBreakdownShot): ShotDetailEntry[] {
  const entries: ShotDetailEntry[] = []
  if (shot.visual) entries.push({ label: '画面', value: shot.visual, emphasize: true })
  if (shot.action) entries.push({ label: '动作', value: shot.action, emphasize: true })
  if (shot.scene) entries.push({ label: '场景', value: shot.scene })
  const subjectText = [shot.subject, shot.appearance].filter(Boolean).join(' · ')
  if (subjectText) entries.push({ label: '主体', value: subjectText })
  if (shot.props && shot.props !== '无') entries.push({ label: '道具', value: shot.props })
  if (shot.lightingAndColor) entries.push({ label: '光色', value: shot.lightingAndColor })
  if (shot.effects && shot.effects !== '无') entries.push({ label: '特效', value: shot.effects })
  if (shot.transition && shot.transition !== '无') entries.push({ label: '转场', value: shot.transition })
  if (shot.audio) entries.push({ label: '音频', value: shot.audio })
  return entries
}

function renderInlineEmphasis(text: string): ReactNode {
  const segments = text.split(/(\*\*[^*]+\*\*)/g)
  if (segments.length === 1) return text
  return segments.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={idx}>{part.slice(2, -2)}</strong>
    }
    return <Fragment key={idx}>{part}</Fragment>
  })
}

function RichMarkdownFallback({ text }: { text: string }) {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  const blocks: ReactNode[] = []
  let listItems: string[] = []
  let keyCounter = 0

  const flushList = () => {
    if (!listItems.length) return
    const items = listItems
    listItems = []
    blocks.push(
      <ul key={`ul-${keyCounter++}`} className="canvas-vb-md-list">
        {items.map((item, idx) => {
          const colonMatch = item.match(/^([^：:]{1,20})[：:]\s*(.+)$/)
          if (colonMatch) {
            return (
              <li key={idx}>
                <span className="canvas-vb-md-key">{colonMatch[1]}</span>
                <span>{renderInlineEmphasis(colonMatch[2])}</span>
              </li>
            )
          }
          return <li key={idx}>{renderInlineEmphasis(item)}</li>
        })}
      </ul>,
    )
  }

  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (!line) {
      flushList()
      continue
    }
    const hMatch = line.match(/^(#{1,4})\s+(.+)$/)
    if (hMatch) {
      flushList()
      const level = hMatch[1].length
      blocks.push(
        <div
          key={`h-${keyCounter++}`}
          className={`canvas-vb-md-heading${level >= 4 ? ' is-sub' : ''}`}
          role="heading"
          aria-level={Math.min(6, level + 2)}
        >
          {renderInlineEmphasis(hMatch[2])}
        </div>,
      )
      continue
    }
    const bulletMatch = line.match(/^(?:[-*•]|\d+[.、])\s+(.+)$/)
    if (bulletMatch) {
      listItems.push(bulletMatch[1])
      continue
    }
    flushList()
    blocks.push(
      <p key={`p-${keyCounter++}`} className="canvas-vb-md-para">
        {renderInlineEmphasis(line)}
      </p>,
    )
  }
  flushList()

  return <div className="canvas-vb-md-doc">{blocks}</div>
}

export function VideoBreakdownResultView({
  outputText,
  parsed,
  running,
  isMissingVideo,
  canSeekVideo,
  onSeekVideo, onExtract, extracting,
  onRerun,
  onOpenSettings,
  onStartEdit,
}: {
  outputText: string
  parsed: ParsedVideoBreakdown | null
  running: boolean
  isMissingVideo: boolean
  canSeekVideo: boolean
  onExtract?: (start: number, end: number, mode: 'frame' | 'clip', title: string) => void
  extracting: boolean
  onSeekVideo: (seconds: number) => void
  onRerun: () => void
  onOpenSettings: () => void
  onStartEdit: () => void
}) {
  if (running && !outputText.trim()) {
    return (
      <div className="canvas-vb-skeleton" aria-label="正在解析视频画面">
        <span className="canvas-vb-skeleton-line is-title" />
        <span className="canvas-vb-skeleton-line" />
        <span className="canvas-vb-skeleton-line is-short" />
        <span className="canvas-vb-skeleton-line is-title" />
        <span className="canvas-vb-skeleton-line" />
        <span className="canvas-vb-skeleton-line is-mid" />
      </div>
    )
  }

  if (!running && isMissingVideo) {
    return (
      <div className="canvas-vb-recovery" role="alert">
        <div className="canvas-vb-recovery-head">
          <span className="canvas-vb-recovery-icon" aria-hidden="true">
            <IconImageTool tool="info" size={16} />
          </span>
          <div className="canvas-vb-recovery-copy">
            <strong>模型未读取到视频画面</strong>
            <p>
              当前回复未识别到视频附件。请点击重新运行，或切换为支持视频直传的 Gemini 模型 / 识图自动抽帧模型。
            </p>
          </div>
        </div>
        <div className="canvas-vb-recovery-actions">
          <button type="button" className="canvas-vb-recovery-primary" onClick={onRerun}>
            <IconReload size={13} />
            重新运行
          </button>
          <button type="button" onClick={onOpenSettings}>
            <IconGear size={13} />
            切换平台
          </button>
          <button type="button" onClick={onStartEdit}>
            编辑原文
          </button>
        </div>
        <details className="canvas-vb-raw-disclosure nowheel">
          <summary>查看模型原始回复（{outputText.trim().length} 字）</summary>
          <div className="canvas-vb-raw-body">
            <RichMarkdownFallback text={outputText} />
          </div>
        </details>
      </div>
    )
  }

  const overviewEntries = parsed
    ? Object.entries(parsed.overview).filter(([, v]) => v.trim().length > 0)
    : []
  const hasStructured = Boolean(
    parsed && (parsed.shots.length > 0 || (overviewEntries.length >= 2 && Boolean(parsed.summary))),
  )

  if (!hasStructured || !parsed) {
    return <RichMarkdownFallback text={outputText} />
  }

  const compactMetrics = overviewEntries.filter(([k]) => COMPACT_OVERVIEW_KEYS.has(k))
  const narrativeMetrics = overviewEntries.filter(([k]) => !COMPACT_OVERVIEW_KEYS.has(k))

  return (
    <div className="canvas-vb-structured">
      {overviewEntries.length > 0 && (
        <section className="canvas-vb-block" aria-label="视频整体内容">
          <header className="canvas-vb-block-head">
            <span>视频概览</span>
            {compactMetrics.length > 0 && (
              <div className="canvas-vb-metric-chips">
                {compactMetrics.map(([k, v]) => (
                  <span key={k} className="canvas-vb-metric-chip" title={`${k}：${v}`}>
                    {v}
                  </span>
                ))}
              </div>
            )}
          </header>
          {narrativeMetrics.length > 0 && (
            <dl className="canvas-vb-kv-list">
              {narrativeMetrics.map(([k, v]) => (
                <div key={k} className="canvas-vb-kv-row">
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
          )}
        </section>
      )}

      {parsed.shots.length > 0 && (
        <section className="canvas-vb-block" aria-label="分镜时间轴">
          <header className="canvas-vb-block-head">
            <span>分镜时间轴</span>
            <span className="canvas-vb-block-meta">{parsed.shots.length} 镜</span>
          </header>
          <ol className="canvas-vb-shot-list">
            {parsed.shots.map((shot) => {
              const startSec = parseTimestampToSeconds(shot.startTime)
              const endSec = parseTimestampToSeconds(shot.endTime)
              const details = buildShotDetails(shot)
              const tags = [shot.shotAndAngle, shot.cameraMove]
                .map((s) => s.trim())
                .filter((s) => s && s !== '无')
              return (
                <li key={`${shot.index}-${shot.timeRange}`} className="canvas-vb-shot-item">
                  <div className="canvas-vb-shot-top">
                    <span className="canvas-vb-shot-title">{shot.title}</span>
                    {canSeekVideo && startSec !== null ? (
                      <button
                        type="button"
                        className="canvas-vb-timecode-btn"
                        title={`跳转到 ${shot.startTime} 播放`}
                        onClick={(event) => {
                          event.stopPropagation()
                          onSeekVideo(startSec)
                        }}
                      >
                        <IconImageTool tool="play" size={10} />
                        <span>{shot.timeRange}</span>
                      </button>
                    ) : (
                      <span className="canvas-vb-timecode">{shot.timeRange}</span>
                    )}
                    <span className="canvas-vb-shot-dur">{shot.durationSeconds}s</span>
                  </div>

                  {onExtract && startSec !== null && endSec !== null && endSec > startSec && (
                    <div className="canvas-vb-shot-actions" onDoubleClick={event => event.stopPropagation()}>
                      <button type="button" disabled={extracting} title="将镜头中间帧添加到画布"
                        onClick={() => onExtract(startSec, endSec, 'frame', shot.title)}>提取关键帧</button>
                      <button type="button" disabled={extracting} title="将这一段视频添加到画布"
                        onClick={() => onExtract(startSec, endSec, 'clip', shot.title)}>提取片段</button>
                    </div>
                  )}
                  {tags.length > 0 && (
                    <div className="canvas-vb-shot-tags">
                      {tags.map((tag, idx) => (
                        <span key={idx} className="canvas-vb-shot-tag">
                          {tag}
                        </span>
                      ))}
                    </div>
                  )}

                  {details.length > 0 && (
                    <dl className="canvas-vb-shot-details">
                      {details.map((entry) => (
                        <div
                          key={entry.label}
                          className={`canvas-vb-shot-row${entry.emphasize ? ' is-primary' : ''}`}
                        >
                          <dt>{entry.label}</dt>
                          <dd>{entry.value}</dd>
                        </div>
                      ))}
                    </dl>
                  )}
                </li>
              )
            })}
          </ol>
        </section>
      )}

      {parsed.summary && (
        <section className="canvas-vb-block" aria-label="完整视频概括">
          <header className="canvas-vb-block-head">
            <span>完整概括</span>
          </header>
          <p className="canvas-vb-summary-copy">{parsed.summary}</p>
        </section>
      )}
    </div>
  )
}
