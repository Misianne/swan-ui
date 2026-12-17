import {
  useEffect, useId, useRef, useState,
  type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent,
} from 'react'
import {
  addStopToValue, buildGradientCss, cloneValue, DEFAULT_GRADIENT, MAX_STOPS, MIN_STOPS,
  normalizeColor, normalizeValue, sameValue,
  type GradientStop, type GradientType, type GradientValue,
} from './color'
import './style.css'

export type { GradientStop, GradientType, GradientValue } from './color'
export { MAX_STOPS, MIN_STOPS } from './color'

export interface GradientBuilderProps {
  /** Controlled gradient value. */
  value?: GradientValue
  /** Initial value when uncontrolled. */
  defaultValue?: GradientValue
  onChange?: (value: GradientValue) => void
  disabled?: boolean
  label?: string
}

type DragState = {
  pointerId: number
  index: number
  startPosition: number
  startX: number
  width: number
}

const clampPercent = (value: number) =>
  Math.min(100, Math.max(0, Math.round(value * 10) / 10))

const clampAngle = (value: number) =>
  Math.min(360, Math.max(0, Math.round(value)))

function StopRow({
  index, stop, disabled, canRemove, onColor, onRemove,
}: {
  index: number
  stop: GradientStop
  disabled: boolean
  canRemove: boolean
  onColor: (color: string) => void
  onRemove: () => void
}) {
  const [draft, setDraft] = useState<string>()
  const [warn, setWarn] = useState('')
  const suppressBlur = useRef(false)
  const warnId = useId()

  useEffect(() => {
    setDraft(undefined)
    setWarn('')
  }, [stop.color, disabled])

  function commit() {
    if (disabled || draft === undefined) return
    const raw = draft
    setDraft(undefined)
    const color = normalizeColor(raw)
    if (!color) {
      setWarn('无效色值，已恢复')
      return
    }
    setWarn('')
    if (color !== stop.color) onColor(color)
  }

  return (
    <div className="sgb-stop-row">
      <span className="sgb-stop-label">色标 {index + 1}</span>
      <input
        type="color"
        className="sgb-color"
        value={stop.color}
        disabled={disabled}
        aria-label={`色标 ${index + 1} 颜色`}
        onChange={event => {
          setWarn('')
          onColor(event.currentTarget.value.toLowerCase())
        }}
      />
      <label className="sgb-hex-wrap">
        <span className="sgb-sr">色标 {index + 1} 十六进制色值</span>
        <input
          type="text"
          className="sgb-hex"
          value={draft ?? stop.color}
          disabled={disabled}
          spellCheck={false}
          autoComplete="off"
          inputMode="text"
          aria-invalid={warn ? true : undefined}
          aria-describedby={warn ? warnId : undefined}
          onFocus={event => event.currentTarget.select()}
          onChange={event => {
            setDraft(event.currentTarget.value)
            setWarn('')
          }}
          onBlur={() => {
            if (suppressBlur.current) {
              suppressBlur.current = false
              return
            }
            commit()
          }}
          onKeyDown={event => {
            if (event.key === 'Enter') {
              event.preventDefault()
              event.currentTarget.blur()
            }
            if (event.key === 'Escape' && draft !== undefined) {
              event.preventDefault()
              event.stopPropagation()
              suppressBlur.current = true
              setDraft(undefined)
              setWarn('')
              event.currentTarget.blur()
            }
          }}
        />
      </label>
      <span className="sgb-pos">{Number(stop.position.toFixed(1))}%</span>
      <button
        type="button"
        className="sgb-del"
        disabled={disabled || !canRemove}
        aria-label={`删除色标 ${index + 1}`}
        title={canRemove ? `删除色标 ${index + 1}` : '至少保留 2 个色标'}
        onClick={onRemove}
      >
        <svg aria-hidden="true" viewBox="0 0 20 20" width="18" height="18">
          <path d="M5 5l10 10M15 5 5 15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      </button>
      <span id={warnId} className="sgb-row-warn" role="status">{warn}</span>
    </div>
  )
}

export function GradientBuilder({
  value,
  defaultValue,
  onChange,
  disabled = false,
  label = '多色标渐变生成器',
}: GradientBuilderProps) {
  const [innerValue, setInnerValue] = useState<GradientValue>(() =>
    cloneValue(normalizeValue(defaultValue ?? DEFAULT_GRADIENT)))
  const v = normalizeValue(value ?? innerValue)

  const [activeStop, setActiveStop] = useState(0)
  const [dragging, setDragging] = useState<number | null>(null)
  const [notice, setNotice] = useState('')
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'manual'>('idle')

  const railRef = useRef<HTMLDivElement>(null)
  const codeRef = useRef<HTMLElement>(null)
  const handleRefs = useRef<Array<HTMLButtonElement | null>>([])
  const dragRef = useRef<DragState | null>(null)
  const pendingFocus = useRef<number | null>(null)
  const noticeTimer = useRef<number | undefined>(undefined)

  const hintId = useId()

  useEffect(() => () => {
    if (noticeTimer.current) window.clearTimeout(noticeTimer.current)
  }, [])

  useEffect(() => {
    if (disabled) finishDrag(dragRef.current?.pointerId ?? -1, false)
  }, [disabled])

  const cssText = buildGradientCss(v)
  const horizontalCss = buildGradientCss(v, true)
  const declaration = `background: ${cssText};`
  const active = Math.min(activeStop, v.stops.length - 1)

  useEffect(() => {
    setCopyState('idle')
  }, [declaration, disabled])

  useEffect(() => {
    const pending = pendingFocus.current
    if (pending === null) return
    pendingFocus.current = null
    const index = Math.min(pending, v.stops.length - 1)
    handleRefs.current[index]?.focus({ preventScroll: true })
  }, [v.stops.length])

  function emit(next: GradientValue) {
    if (disabled || sameValue(v, next)) return
    if (value === undefined) setInnerValue(next)
    onChange?.(cloneValue(next))
  }

  function announce(text: string) {
    setNotice(text)
    if (noticeTimer.current) window.clearTimeout(noticeTimer.current)
    noticeTimer.current = window.setTimeout(() => setNotice(''), 2600)
  }

  function finishDrag(pointerId: number, restore: boolean) {
    const d = dragRef.current
    if (!d || d.pointerId !== pointerId) return
    dragRef.current = null
    setDragging(null)
    const handle = handleRefs.current[d.index]
    if (handle?.hasPointerCapture?.(pointerId)) {
      try { handle.releasePointerCapture(pointerId) } catch { /* already released */ }
    }
    if (restore && !disabled) {
      const stop = v.stops[d.index]
      if (stop && stop.position !== d.startPosition) {
        const next = cloneValue(v)
        next.stops[d.index] = { ...stop, position: d.startPosition }
        emit(next)
      }
    }
  }

  function beginDrag(event: ReactPointerEvent<HTMLButtonElement>, index: number) {
    if (disabled || dragRef.current) return
    if (event.pointerType === 'mouse' && event.button !== 0) return
    const rail = railRef.current
    const stop = v.stops[index]
    if (!rail || !stop) return
    const width = rail.getBoundingClientRect().width
    if (!(width > 0)) return
    event.preventDefault()
    const handle = event.currentTarget
    try { handle.setPointerCapture(event.pointerId) } catch { /* continue without capture */ }
    dragRef.current = {
      pointerId: event.pointerId,
      index,
      startPosition: stop.position,
      startX: event.clientX,
      width,
    }
    setActiveStop(index)
    setDragging(index)
    handle.focus({ preventScroll: true })
  }

  function moveDrag(event: ReactPointerEvent<HTMLButtonElement>) {
    const d = dragRef.current
    if (!d || event.pointerId !== d.pointerId || disabled) return
    const current = v.stops[d.index]
    if (!current) return
    const position = clampPercent(d.startPosition + (event.clientX - d.startX) / d.width * 100)
    if (position === current.position) return
    const next = cloneValue(v)
    next.stops[d.index] = { ...current, position }
    emit(next)
  }

  function endDrag(event: ReactPointerEvent<HTMLButtonElement>) {
    const d = dragRef.current
    if (!d || event.pointerId !== d.pointerId) return
    moveDrag(event)
    finishDrag(d.pointerId, false)
  }

  function cancelDrag(event: ReactPointerEvent<HTMLButtonElement>) {
    const d = dragRef.current
    if (!d || event.pointerId !== d.pointerId) return
    finishDrag(d.pointerId, true)
  }

  function setPosition(index: number, position: number) {
    const current = v.stops[index]
    if (!current) return
    const nextPosition = clampPercent(position)
    if (nextPosition === current.position) return
    const next = cloneValue(v)
    next.stops[index] = { ...current, position: nextPosition }
    emit(next)
  }

  function onHandleKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>, index: number) {
    if (disabled) return
    if (event.key === 'Escape' && dragRef.current) {
      event.preventDefault()
      event.stopPropagation()
      finishDrag(dragRef.current.pointerId, true)
      return
    }
    if (dragRef.current || event.altKey || event.ctrlKey || event.metaKey) return
    const stop = v.stops[index]
    if (!stop) return
    const { key } = event
    if (key === 'ArrowLeft' || key === 'ArrowRight') {
      event.preventDefault()
      const step = event.shiftKey ? 10 : 1
      setPosition(index, stop.position + (key === 'ArrowRight' ? step : -step))
      return
    }
    if (key === 'Home' || key === 'End') {
      event.preventDefault()
      setPosition(index, key === 'Home' ? 0 : 100)
      return
    }
    if (key === 'Delete' || key === 'Backspace') {
      event.preventDefault()
      removeStop(index)
    }
  }

  function addStop() {
    if (disabled) return
    if (v.stops.length >= MAX_STOPS) {
      announce('最多添加 6 个色标')
      return
    }
    const next = addStopToValue(v)
    if (sameValue(v, next)) return
    pendingFocus.current = next.stops.length - 1
    emit(next)
  }

  function removeStop(index: number) {
    if (disabled) return
    if (v.stops.length <= MIN_STOPS) {
      announce('至少保留 2 个色标')
      return
    }
    const next = cloneValue(v)
    next.stops.splice(index, 1)
    pendingFocus.current = Math.min(index, next.stops.length - 1)
    emit(next)
  }

  function changeColor(index: number, color: string) {
    const current = v.stops[index]
    if (!current) return
    const normalized = normalizeColor(color)
    if (!normalized || normalized === current.color) return
    const next = cloneValue(v)
    next.stops[index] = { ...current, color: normalized }
    emit(next)
  }

  function changeType(type: GradientType) {
    if (disabled || v.type === type) return
    const next = cloneValue(v)
    next.type = type
    emit(next)
  }

  function changeAngle(angle: number) {
    if (disabled || v.type === 'radial' || !Number.isFinite(angle)) return
    const nextAngle = clampAngle(angle)
    if (nextAngle === v.angle) return
    const next = cloneValue(v)
    next.angle = nextAngle
    emit(next)
  }

  function copyCss() {
    if (disabled) return
    const el = codeRef.current
    if (!el) {
      setCopyState('manual')
      return
    }
    const range = document.createRange()
    range.selectNodeContents(el)
    const selection = window.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
    let copied = false
    try {
      if (selection?.toString() === declaration && document.execCommand?.('copy')) {
        selection.removeAllRanges()
        copied = true
      }
    } catch {
      copied = false
    }
    if (!copied) {
      el.focus()
      selection?.removeAllRanges()
      selection?.addRange(range)
    }
    setCopyState(copied ? 'copied' : 'manual')
  }

  return (
    <div
      className="swan-gradient-builder"
      role="region"
      aria-label={label}
      aria-describedby={hintId}
      data-disabled={disabled ? 'true' : 'false'}
      data-type={v.type}
    >
      <div className="sgb-panel">
        <div className="sgb-head">
          <div className="sgb-heading">
            <h3 className="sgb-title">{label}</h3>
            <p className="sgb-sub">拖动色标编排渐变，实时预览并复制 CSS background</p>
          </div>
          <div className="sgb-types" role="group" aria-label="渐变类型">
            <button
              type="button"
              className="sgb-type"
              aria-pressed={v.type === 'linear'}
              disabled={disabled}
              onClick={() => changeType('linear')}
            >
              线性
            </button>
            <button
              type="button"
              className="sgb-type"
              aria-pressed={v.type === 'radial'}
              disabled={disabled}
              onClick={() => changeType('radial')}
            >
              径向
            </button>
          </div>
        </div>

        <div
          className="sgb-preview"
          role="img"
          aria-label={`渐变预览，${v.stops.length} 个色标，${v.type === 'linear' ? `${v.angle} 度` : '径向'}`}
          style={{ background: cssText }}
        />

        <div className="sgb-angle">
          <label className="sgb-angle-field" htmlFor={`${hintId}-angle`}>
            <span>角度</span>
            <input
              id={`${hintId}-angle`}
              type="range"
              min={0}
              max={360}
              step={1}
              value={v.angle}
              disabled={disabled || v.type === 'radial'}
              aria-valuetext={`${v.angle} 度`}
              onChange={event => changeAngle(event.currentTarget.valueAsNumber)}
            />
            <output htmlFor={`${hintId}-angle`}>{v.angle}°</output>
          </label>
          <span className="sgb-angle-note">
            {v.type === 'radial' ? '径向渐变忽略角度' : '0° 向右 · 90° 向下'}
          </span>
        </div>

        <section className="sgb-stops" aria-label="色标轨道与列表">
          <div className="sgb-track-area">
            <div
              ref={railRef}
              className="sgb-rail"
              style={{ backgroundImage: horizontalCss }}
              aria-hidden="true"
            >
              {v.stops.map((stop, index) => (
                <button
                  key={index}
                  type="button"
                  role="slider"
                  ref={node => { handleRefs.current[index] = node }}
                  className={`sgb-handle ${active === index ? 'is-active' : ''} ${dragging === index ? 'is-dragging' : ''}`}
                  style={{ left: `${stop.position}%` }}
                  disabled={disabled}
                  aria-label={`色标 ${index + 1} 位置`}
                  aria-orientation="horizontal"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={stop.position}
                  aria-valuetext={`位置 ${Number(stop.position.toFixed(1))}%，颜色 ${stop.color}`}
                  onPointerDown={event => beginDrag(event, index)}
                  onPointerMove={moveDrag}
                  onPointerUp={endDrag}
                  onPointerCancel={cancelDrag}
                  onLostPointerCapture={event => {
                    if (dragRef.current?.pointerId === event.pointerId) finishDrag(event.pointerId, false)
                  }}
                  onKeyDown={event => onHandleKeyDown(event, index)}
                  onFocus={() => setActiveStop(index)}
                  onClick={() => setActiveStop(index)}
                >
                  <span className="sgb-dot" style={{ background: stop.color }} aria-hidden="true" />
                </button>
              ))}
            </div>
          </div>

          <div className="sgb-stops-head">
            <h4 className="sgb-stops-title">色标（{v.stops.length} / {MAX_STOPS}）</h4>
            <button
              type="button"
              className="sgb-add"
              disabled={disabled || v.stops.length >= MAX_STOPS}
              title={v.stops.length >= MAX_STOPS ? '最多添加 6 个色标' : '添加色标'}
              onClick={addStop}
            >
              <svg aria-hidden="true" viewBox="0 0 20 20" width="16" height="16">
                <path d="M10 4v12M4 10h12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
              </svg>
              添加色标
            </button>
          </div>

          <div className="sgb-list">
            {v.stops.map((stop, index) => (
              <StopRow
                key={index}
                index={index}
                stop={stop}
                disabled={disabled}
                canRemove={v.stops.length > MIN_STOPS}
                onColor={color => changeColor(index, color)}
                onRemove={() => removeStop(index)}
              />
            ))}
          </div>

          <p className="sgb-mini-hint">
            拖动手柄或聚焦后用左右方向键移动（Shift 每次 10%），Home / End 到两端，Delete / Backspace 删除色标。
          </p>
          <p className="sgb-notice" role="status">{notice}</p>
        </section>

        <div className="sgb-output">
          <code ref={codeRef} className="sgb-code" tabIndex={0} aria-label="渐变 CSS 声明">{declaration}</code>
          <div className="sgb-output-actions">
            <span className="sgb-copy-status" role="status">
              {copyState === 'copied' ? '已复制 CSS' : copyState === 'manual' ? '无法自动复制，已选中代码，请手动复制' : ''}
            </span>
            <button type="button" className="sgb-copy" disabled={disabled} onClick={copyCss}>
              <svg aria-hidden="true" viewBox="0 0 20 20" width="16" height="16">
                <path d="M7 7h9v9H7zM4 13V4h9" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
              </svg>
              复制 CSS
            </button>
          </div>
        </div>

        <p id={hintId} className="sgb-hint">2–6 个色标，支持颜色与角度编辑，明暗主题与减少动态效果。</p>
      </div>
    </div>
  )
}

const DEMO_PRESETS: { id: string; name: string; value: GradientValue }[] = [
  {
    id: 'dusk',
    name: '暮光',
    value: {
      type: 'linear',
      angle: 135,
      stops: [
        { color: '#5b21b6', position: 0 },
        { color: '#db2777', position: 55 },
        { color: '#f59e0b', position: 100 },
      ],
    },
  },
  {
    id: 'aurora',
    name: '极光',
    value: {
      type: 'linear',
      angle: 160,
      stops: [
        { color: '#065f46', position: 0 },
        { color: '#10b981', position: 35 },
        { color: '#38bdf8', position: 70 },
        { color: '#818cf8', position: 100 },
      ],
    },
  },
  {
    id: 'clear',
    name: '晴空',
    value: {
      type: 'linear',
      angle: 90,
      stops: [
        { color: '#0ea5e9', position: 0 },
        { color: '#e0f2fe', position: 100 },
      ],
    },
  },
  {
    id: 'sun',
    name: '暖阳',
    value: {
      type: 'radial',
      angle: 0,
      stops: [
        { color: '#fde68a', position: 0 },
        { color: '#fb923c', position: 50 },
        { color: '#be123c', position: 100 },
      ],
    },
  },
]

export default function Demo() {
  const [value, setValue] = useState<GradientValue>(() => cloneValue(DEMO_PRESETS[0].value))

  return (
    <main className="swan-gradient-builder sgb-demo">
      <div className="sgb-demo-bar">
        <div className="sgb-presets" role="group" aria-label="渐变预设">
          {DEMO_PRESETS.map(preset => (
            <button
              key={preset.id}
              type="button"
              className="sgb-chip"
              aria-pressed={sameValue(normalizeValue(value), normalizeValue(preset.value))}
              onClick={() => setValue(cloneValue(preset.value))}
            >
              {preset.name}
            </button>
          ))}
        </div>
      </div>
      <GradientBuilder value={value} onChange={setValue} />
    </main>
  )
}
