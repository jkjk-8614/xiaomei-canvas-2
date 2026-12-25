import { useId, useRef, useState, type ReactNode } from 'react'
import {
  changeSettings,
  classicControls,
  currentControls,
  hasCustomTone,
  previewTone,
  toggleNavPref,
  tones,
  uploadTone,
  useNavSettings,
  useSettings,
} from '../../globalSettings'
import { IconCheck, IconUpload } from '../../components/NavIcons'

type ControlKey = keyof typeof currentControls

function matchesPreset(
  current: Record<ControlKey, boolean>,
  preset: Record<ControlKey, boolean>,
) {
  return (Object.keys(preset) as ControlKey[]).every((k) => current[k] === preset[k])
}

export function SettingsSection({
  title,
  meta,
  children,
}: {
  title: string
  meta?: string
  children: ReactNode
}) {
  const headingId = useId()
  return (
    <section className="gs-section" aria-labelledby={headingId}>
      <div className="gs-section-head">
        <h3 id={headingId}>{title}</h3>
        {meta && <span className="gs-section-meta">{meta}</span>}
      </div>
      <div className="gs-group">{children}</div>
    </section>
  )
}

export function SettingsRow({
  title,
  hint,
  htmlFor,
  badge,
  dimmed,
  nested,
  children,
}: {
  title: string
  hint?: string
  htmlFor?: string
  badge?: string
  dimmed?: boolean
  nested?: boolean
  children: ReactNode
}) {
  const titleId = useId()
  const hintId = useId()
  return (
    <div className={`gs-row${dimmed ? ' is-dimmed' : ''}${nested ? ' is-nested' : ''}`}>
      <div className="gs-row-copy">
        <div className="gs-row-title-line">
          {htmlFor ? (
            <label id={titleId} htmlFor={htmlFor} className="gs-row-title">
              {title}
            </label>
          ) : (
            <span id={titleId} className="gs-row-title">
              {title}
            </span>
          )}
          {badge && <span className="gs-row-badge">{badge}</span>}
        </div>
        {hint && (
          <p id={hintId} className="gs-row-hint">
            {hint}
          </p>
        )}
      </div>
      <div className="gs-actions">{children}</div>
    </div>
  )
}

function ToggleRow({
  title,
  hint,
  checked,
  badge,
  dimmed,
  nested,
  leading,
  onChange,
}: {
  title: string
  hint: string
  checked: boolean
  badge?: string
  dimmed?: boolean
  nested?: boolean
  leading?: ReactNode
  onChange: () => void
}) {
  const id = useId()
  const titleId = useId()
  const hintId = useId()
  return (
    <div className={`gs-row${dimmed ? ' is-dimmed' : ''}${nested ? ' is-nested' : ''}`}>
      <div className="gs-row-copy">
        <div className="gs-row-title-line">
          <label id={titleId} htmlFor={id} className="gs-row-title">
            {title}
          </label>
          {badge && <span className="gs-row-badge">{badge}</span>}
        </div>
        <p id={hintId} className="gs-row-hint">
          {hint}
        </p>
      </div>
      <div className="gs-actions">
        {leading}
        <button
          id={id}
          type="button"
          className="gs-switch"
          role="switch"
          aria-checked={checked}
          aria-labelledby={titleId}
          aria-describedby={hintId}
          onClick={onChange}
        >
          <span className="gs-switch-thumb" aria-hidden="true" />
        </button>
      </div>
    </div>
  )
}

export function SegmentedChoices({
  items,
  current,
  ariaLabel,
  onChoose,
}: {
  items: readonly string[]
  current: string
  ariaLabel?: string
  onChoose: (value: string) => void
}) {
  return (
    <div className="gs-segmented" role="group" aria-label={ariaLabel}>
      {items.map((item) => (
        <button
          key={item}
          type="button"
          className="gs-seg-btn"
          aria-pressed={current === item}
          onClick={() => onChoose(item)}
        >
          {item}
        </button>
      ))}
    </div>
  )
}

export function RangeRow({
  title,
  hint,
  value,
  min,
  max,
  step = 1,
  unit = 'px',
  onChange,
  onPreview,
}: {
  title: string
  hint?: string
  value: number
  min: number
  max: number
  step?: number
  unit?: string
  onChange: (n: number) => void
  onPreview?: () => void
}) {
  const id = useId()
  const hintId = useId()
  const displayValue = step < 1 ? value.toFixed(1) : String(value)
  return (
    <div className="gs-row gs-row-range">
      <div className="gs-row-copy">
        <label htmlFor={id} className="gs-row-title">
          {title}
        </label>
        {hint && (
          <p id={hintId} className="gs-row-hint">
            {hint}
          </p>
        )}
      </div>
      <div className="gs-range-control">
        <input
          id={id}
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          aria-describedby={hint ? hintId : undefined}
          onChange={(e) => onChange(e.target.valueAsNumber)}
          onPointerUp={onPreview}
          onKeyUp={onPreview}
        />
        <output htmlFor={id} className="gs-range-value">
          {displayValue}
          {unit}
        </output>
      </div>
    </div>
  )
}

const INTERACTION_PRESETS = [
  {
    id: '当前画布',
    title: '默认方案',
    summary: '左键拖画布 · 滚轮缩放',
    values: currentControls,
  },
  {
    id: '经典',
    title: '经典方案',
    summary: '左键框选 · 滚轮移画布',
    values: classicControls,
  },
  {
    id: '自定义',
    title: '自定义',
    summary: '下方各项自由搭配',
    values: null,
  },
] as const

export function InteractionSettings() {
  const p = useSettings()

  function updateControl(key: ControlKey, value: boolean) {
    const nextControls: Record<ControlKey, boolean> = {
      box: p.box,
      ctrlBox: p.ctrlBox,
      wheelPan: p.wheelPan,
      ctrlZoom: p.ctrlZoom,
      shiftPan: p.shiftPan,
      rightPan: p.rightPan,
      spacePan: p.spacePan,
      [key]: value,
    }
    const scheme = matchesPreset(nextControls, currentControls)
      ? '当前画布'
      : matchesPreset(nextControls, classicControls)
        ? '经典'
        : '自定义'
    changeSettings({ [key]: value, scheme })
  }

  const gestureSummary = [
    { key: '左键拖动', value: p.box ? '框选节点' : '拖动画布' },
    {
      key: p.wheelPan ? '滚轮 / Ctrl+滚轮' : '滚轮',
      value: p.wheelPan
        ? p.ctrlZoom
          ? '移动画布 · 放大缩小'
          : '移动画布'
        : '放大缩小',
    },
    { key: '右键拖动', value: p.rightPan ? '拖动画布' : '打开菜单' },
    { key: '空格', value: p.spacePan ? '按住拖画布' : '播放视频' },
  ]

  return (
    <>
      <SettingsSection title="操作预设">
        <div className="gs-scheme-grid" role="group" aria-label="操作预设">
          {INTERACTION_PRESETS.map((preset) => {
            const active = p.scheme === preset.id
            return (
              <button
                key={preset.id}
                type="button"
                className="gs-scheme-card"
                aria-pressed={active}
                onClick={() =>
                  changeSettings({
                    ...(preset.values ?? {}),
                    scheme: preset.id,
                  })
                }
              >
                <div className="gs-scheme-card-head">
                  <strong>{preset.title}</strong>
                  <span className="gs-scheme-check" aria-hidden="true">
                    {active && <IconCheck size={12} />}
                  </span>
                </div>
                <span className="gs-scheme-summary">{preset.summary}</span>
              </button>
            )
          })}
        </div>
        <div className="gs-gesture-strip" aria-label="当前生效操作">
          {gestureSummary.map((item) => (
            <div key={item.key} className="gs-gesture-chip">
              <kbd>{item.key}</kbd>
              <span>{item.value}</span>
            </div>
          ))}
        </div>
      </SettingsSection>

      <SettingsSection title="鼠标拖动">
        <SettingsRow title="空白处左键拖动" hint="在画布空白处按住左键不放时的操作。">
          <SegmentedChoices
            items={['拖动画布', '框选节点']}
            current={p.box ? '框选节点' : '拖动画布'}
            ariaLabel="空白处左键拖动"
            onChoose={(s) => updateControl('box', s === '框选节点')}
          />
        </SettingsRow>
        <ToggleRow
          title="按住 Ctrl / ⌘ 框选"
          hint="左键拖画布时，按住 Ctrl 或 ⌘ 再拖就能框选。"
          checked={p.ctrlBox}
          badge={p.box ? '左键拖画布时可用' : undefined}
          dimmed={p.box}
          onChange={() => updateControl('ctrlBox', !p.ctrlBox)}
        />
        <SettingsRow
          title="右键拖动"
          hint="选“拖动画布”后，右键按住拖动可移动画布，轻点仍是菜单。"
        >
          <SegmentedChoices
            items={['仅开菜单', '拖动画布']}
            current={p.rightPan ? '拖动画布' : '仅开菜单'}
            ariaLabel="右键拖动"
            onChoose={(s) => updateControl('rightPan', s === '拖动画布')}
          />
        </SettingsRow>
      </SettingsSection>

      <SettingsSection title="滚轮" meta="放大缩小均以鼠标位置为中心">
        <SettingsRow title="直接滚动滚轮" hint="在输入框和列表里仍正常上下滚动。">
          <SegmentedChoices
            items={['放大缩小', '移动画布']}
            current={p.wheelPan ? '移动画布' : '放大缩小'}
            ariaLabel="直接滚动滚轮"
            onChoose={(s) => updateControl('wheelPan', s === '移动画布')}
          />
        </SettingsRow>
        <ToggleRow
          title="Ctrl / ⌘ + 滚轮缩放"
          hint="滚轮移画布时，按住 Ctrl 或 ⌘ 滚动就能放大缩小。"
          checked={p.ctrlZoom}
          badge={!p.wheelPan ? '滚轮移画布时可用' : undefined}
          dimmed={!p.wheelPan}
          onChange={() => updateControl('ctrlZoom', !p.ctrlZoom)}
        />
        <ToggleRow
          title="Shift + 滚轮左右移动"
          hint="滚轮移画布时，按住 Shift 滚动就能左右移动。"
          checked={p.shiftPan}
          badge={!p.wheelPan ? '滚轮移画布时可用' : undefined}
          dimmed={!p.wheelPan}
          onChange={() => updateControl('shiftPan', !p.shiftPan)}
        />
      </SettingsSection>

      <SettingsSection title="键盘">
        <SettingsRow
          title="空格键"
          hint="选“按住拖画布”后可配左键移动，选“播放视频”控制选中视频。"
        >
          <SegmentedChoices
            items={['播放视频', '按住拖画布']}
            current={p.spacePan ? '按住拖画布' : '播放视频'}
            ariaLabel="空格键"
            onChoose={(s) => updateControl('spacePan', s === '按住拖画布')}
          />
        </SettingsRow>
      </SettingsSection>
    </>
  )
}

type NotificationKind = 'all' | 'image' | 'video'

export function CanvasSettings({
  notifications,
  notify,
  kind,
  selectKind,
}: {
  notifications: boolean
  notify: () => void
  kind: NotificationKind
  selectKind: (kind: NotificationKind) => void
}) {
  const p = useSettings()
  const nav = useNavSettings()
  return (
    <>
      <SettingsSection title="通知与历史">
        <ToggleRow
          title="生成完成弹窗通知"
          hint="图片或视频生成好时，在电脑右下角弹窗提醒。"
          checked={notifications}
          onChange={notify}
        />
        {notifications && (
          <SettingsRow title="提醒范围" hint="只对选中的类型弹窗，弹窗会显示模型和耗时。" nested>
            <SegmentedChoices
              items={['全部', '图片', '视频']}
              current={{ all: '全部', image: '图片', video: '视频' }[kind]}
              ariaLabel="提醒范围"
              onChoose={(s) =>
                selectKind(s === '视频' ? 'video' : s === '图片' ? 'image' : 'all')
              }
            />
          </SettingsRow>
        )}
        <SettingsRow
          title="生成历史样式"
          hint="新版按双列缩略图显示，旧版按单列大图显示。"
        >
          <SegmentedChoices
            items={['新版画廊', '旧版卡片']}
            current={p.cards ? '旧版卡片' : '新版画廊'}
            ariaLabel="生成历史样式"
            onChoose={(s) => changeSettings({ cards: s === '旧版卡片' })}
          />
        </SettingsRow>
      </SettingsSection>

      <SettingsSection title="拖动与排版">
        {(
          [
            ['followDownstream', '节点跟随', '拖一个节点，后面连着的节点一起跟着动。'],
            ['alignGuides', '对齐辅助线', '拖动时显示对齐线，靠近其他节点自动贴齐。'],
            ['snapGrid', '网格吸附', '移动节点时自动对齐到背景网格。'],
            ['autoAvoid', '自动避让', '新建节点时自动找空位，不压住已有卡片。'],
          ] as const
        ).map(([key, title, hint]) => (
          <ToggleRow
            key={key}
            title={title}
            hint={hint}
            checked={nav[key]}
            onChange={() => toggleNavPref(key)}
          />
        ))}
      </SettingsSection>

      <SettingsSection title="画面显示">
        <ToggleRow
          title="折叠生成参数"
          hint="把生图和视频参数藏进「…」，需要时再点开。"
          checked={p.compact}
          onChange={() => changeSettings({ compact: !p.compact })}
        />
        <ToggleRow
          title="小地图"
          hint="在角落显示画布缩略图，方便快速跳转。"
          checked={nav.showMap}
          onChange={() => toggleNavPref('showMap')}
        />
      </SettingsSection>
    </>
  )
}

export function GridSettings({ dots }: { dots: boolean }) {
  const { gap, dot } = useSettings()
  return (
    <>
      <RangeRow
        title="网格间距"
        hint="调整背景网格疏密，网格吸附也按这个距离对齐。"
        min={8}
        max={80}
        value={gap}
        onChange={(nextGap) => changeSettings({ gap: nextGap })}
      />
      {dots && (
        <RangeRow
          title="网格点大小"
          hint="调整背景圆点的粗细。"
          min={0.5}
          max={3}
          step={0.1}
          value={dot}
          onChange={(nextDot) => changeSettings({ dot: nextDot })}
        />
      )}
    </>
  )
}

export function SoundSettings() {
  const p = useSettings()
  const input = useRef<HTMLInputElement>(null)
  const [error, setError] = useState('')
  const customReady = hasCustomTone()
  const toneLabels: { id: keyof typeof tones | 'custom'; label: string }[] = [
    ...(Object.keys(tones) as (keyof typeof tones)[]).map((id) => ({
      id,
      label: tones[id],
    })),
    ...(customReady ? [{ id: 'custom' as const, label: '自定义' }] : []),
  ]

  function run(action: Promise<void>) {
    setError('')
    void action.catch((e) =>
      setError(e instanceof Error ? e.message : '播放失败，换个音频试试。'),
    )
  }

  return (
    <>
      {error && (
        <p className="gs-inline-error" role="alert">
          {error}
        </p>
      )}
      <SettingsSection title="完成提示">
        <ToggleRow
          title="完成时播放提示音"
          hint="多个任务同时完成只响一次，打开项目不会误响。"
          checked={p.success}
          onChange={() => changeSettings({ success: !p.success })}
        />
        <SettingsRow title="提示音色" hint="点一下就能试听并选用。">
          <div className="gs-segmented" role="group" aria-label="提示音色">
            {toneLabels.map(({ id, label }) => (
              <button
                key={id}
                type="button"
                className="gs-seg-btn"
                aria-pressed={id === p.tone}
                onClick={() => {
                  changeSettings({ tone: id })
                  run(previewTone(id))
                }}
              >
                {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="gs-secondary-btn"
            onClick={() => run(previewTone())}
          >
            试听
          </button>
        </SettingsRow>
        <SettingsRow
          title="自定义提示音"
          hint="上传 1 MB 以内的 MP3、WAV 或 OGG，传完自动使用。"
          badge={customReady ? '已上传' : undefined}
        >
          <button
            type="button"
            className="gs-secondary-btn"
            onClick={() => input.current?.click()}
          >
            <IconUpload size={14} />
            {customReady ? '重新上传' : '上传音频'}
          </button>
          <input
            hidden
            type="file"
            ref={input}
            accept=".mp3,.wav,.ogg"
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) run(uploadTone(file))
              e.target.value = ''
            }}
          />
        </SettingsRow>
        <RangeRow
          title="音量"
          hint="调完松手会自动试听。"
          min={0}
          max={100}
          unit="%"
          value={p.volume}
          onChange={(volume) => changeSettings({ volume })}
          onPreview={() => run(previewTone())}
        />
      </SettingsSection>

      <SettingsSection title="更多提醒设置">
        <ToggleRow
          title="失败时播放提示音"
          hint="生成失败时响一声，手动取消不响。"
          checked={p.failure}
          leading={
            <button
              type="button"
              className="gs-secondary-btn"
              onClick={() => run(previewTone('fail'))}
            >
              试听
            </button>
          }
          onChange={() => changeSettings({ failure: !p.failure })}
        />
        <ToggleRow
          title="只在切到后台时响"
          hint="正在看当前窗口时不响，切去别的软件才提醒。"
          checked={p.backgroundOnly}
          onChange={() => changeSettings({ backgroundOnly: !p.backgroundOnly })}
        />
      </SettingsSection>
    </>
  )
}
