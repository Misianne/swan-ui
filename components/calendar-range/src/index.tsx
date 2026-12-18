import {
  useId, useLayoutEffect, useMemo, useRef, useState,
  type KeyboardEvent,
} from 'react'
import {
  addDays, addMonths, buildMonthGrid, clampDayInMonth, diffDaysInclusive,
  formatMonthTitle, formatShortDate, normalizeRange, parseIso, parseMonth, toMonthIso,
  type DateRangeValue,
} from './date'
import './style.css'

export type { DateRangeValue } from './date'

export type CalendarRangeProps = {
  value?: DateRangeValue
  defaultValue?: DateRangeValue
  onChange?: (value: DateRangeValue) => void
  month?: string
  defaultMonth?: string
  onMonthChange?: (month: string) => void
  minDate?: string
  maxDate?: string
  disabledDates?: readonly string[]
  minDays?: number
  maxDays?: number
  weekStartsOn?: 0 | 1
  disabled?: boolean
  label?: string
}

const WEEKDAYS_MON = ['一', '二', '三', '四', '五', '六', '日'] as const
const WEEKDAYS_SUN = ['日', '一', '二', '三', '四', '五', '六'] as const
const DEFAULT_MONTH = '2026-12'

function cleanPositiveInt(raw: number | undefined): number | undefined {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return undefined
  const n = Math.floor(raw)
  return n >= 1 ? n : undefined
}

export function CalendarRange({
  value,
  defaultValue,
  onChange,
  month,
  defaultMonth,
  onMonthChange,
  minDate,
  maxDate,
  disabledDates = [],
  minDays,
  maxDays,
  weekStartsOn = 1,
  disabled = false,
  label = '日期区间日历',
}: CalendarRangeProps) {
  const titleId = useId()
  const statusId = useId()

  const controlledValue = value !== undefined
  const [innerValue, setInnerValue] = useState<DateRangeValue>(() => normalizeRange(defaultValue))
  const currentRange = normalizeRange(controlledValue ? value : innerValue)

  const initialMonth = useMemo(() => {
    if (parseMonth(defaultMonth)) return defaultMonth!.trim()
    if (currentRange.start) return currentRange.start.slice(0, 7)
    if (parseIso(minDate)) return minDate!.trim().slice(0, 7)
    return DEFAULT_MONTH
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const controlledMonth = month !== undefined
  const [innerMonth, setInnerMonth] = useState(initialMonth)
  const activeMonth = parseMonth(controlledMonth ? month : innerMonth)
    ? (controlledMonth ? month! : innerMonth).trim()
    : DEFAULT_MONTH

  const previousMonth = addMonths(activeMonth, -1)
  const nextMonth = addMonths(activeMonth, 1)
  // Whichever input moved last owns the preview, independently of the tab stop.
  const [previewAnchor, setPreviewAnchor] = useState<string | null>(null)
  const [focusedIso, setFocusedIso] = useState<string | null>(null)
  const [attemptError, setNotice] = useState('')

  const buttonMap = useRef(new Map<string, HTMLButtonElement>())
  const pendingFocusIso = useRef<string | null>(null)

  const minIso = parseIso(minDate) ? minDate!.trim() : undefined
  const maxIso = parseIso(maxDate) ? maxDate!.trim() : undefined
  const safeMinDays = cleanPositiveInt(minDays)
  const safeMaxDays = cleanPositiveInt(maxDays)

  const blockedSet = useMemo(() => {
    const set = new Set<string>()
    for (const item of disabledDates) {
      if (parseIso(item)) set.add(item.trim())
    }
    return set
  }, [disabledDates])

  function isDateBlocked(iso: string) {
    if (!parseIso(iso)) return true
    if (minIso && iso < minIso) return true
    if (maxIso && iso > maxIso) return true
    return blockedSet.has(iso)
  }

  function hasBlockedInRange(start: string, end: string) {
    for (const blocked of blockedSet) {
      if (blocked >= start && blocked <= end) return true
    }
    if (minIso && start < minIso) return true
    if (maxIso && end > maxIso) return true
    return false
  }

  function validateSpan(start: string, end: string): string | null {
    if (hasBlockedInRange(start, end)) {
      return '所选区间包含不可选日期，请重新选择'
    }
    const span = diffDaysInclusive(start, end)
    if (safeMinDays !== undefined && span < safeMinDays) {
      return `至少需选择 ${safeMinDays} 天（当前 ${span} 天）`
    }
    if (safeMaxDays !== undefined && span > safeMaxDays) {
      return `最多可选择 ${safeMaxDays} 天（当前 ${span} 天）`
    }
    return null
  }

  function setMonthValue(nextMonth: string) {
    if (disabled || nextMonth === activeMonth || !parseMonth(nextMonth)) return
    if (!controlledMonth) setInnerMonth(nextMonth)
    onMonthChange?.(nextMonth)
  }

  function commitRange(next: DateRangeValue) {
    if (disabled) return
    setNotice('')
    setPreviewAnchor(null)
    const normalized = normalizeRange(next)
    if (!controlledValue) setInnerValue(normalized)
    onChange?.(normalized)
  }

  const rows = useMemo(
    () => buildMonthGrid(activeMonth, weekStartsOn),
    [activeMonth, weekStartsOn],
  )

  // Determine the single roving tabIndex={0} day inside the visible grid.
  const tabTargetIso = useMemo(() => {
    const allCells = rows.flat()
    if (focusedIso && allCells.some(c => c.iso === focusedIso)) return focusedIso
    if (currentRange.start && allCells.some(c => c.iso === currentRange.start && c.inMonth)) {
      return currentRange.start
    }
    const firstEnabled = allCells.find(c => c.inMonth && !isDateBlocked(c.iso))
    return firstEnabled?.iso ?? allCells.find(c => c.inMonth)?.iso ?? allCells[0]?.iso ?? ''
  }, [rows, focusedIso, currentRange.start, minIso, maxIso, blockedSet])

  // Compare the actual dates because hosts can pass a new array on every render.
  const blockedKey = useMemo(() => [...blockedSet].sort().join(','), [blockedSet])
  useLayoutEffect(() => {
    setNotice('')
    setPreviewAnchor(null)
  }, [activeMonth, currentRange.start, currentRange.end, disabled, minIso, maxIso, safeMinDays, safeMaxDays, blockedKey])

  useLayoutEffect(() => {
    const target = pendingFocusIso.current
    if (!target) return
    pendingFocusIso.current = null
    if (!disabled && target.slice(0, 7) === activeMonth) buttonMap.current.get(target)?.focus()
  }, [activeMonth, disabled])

  function previewDay(iso: string, blocked: boolean) {
    if (!currentRange.start || currentRange.end) return
    if (!blocked && previewAnchor !== iso) setNotice('')
    setPreviewAnchor(blocked ? null : iso)
  }

  function selectDay(iso: string) {
    if (disabled || isDateBlocked(iso)) return

    // Pending state: start is picked, waiting for end.
    if (currentRange.start && !currentRange.end) {
      const a = iso < currentRange.start ? iso : currentRange.start
      const b = iso < currentRange.start ? currentRange.start : iso
      const issue = validateSpan(a, b)
      if (issue) {
        setNotice(issue)
        return
      }
      commitRange({ start: a, end: b })
      return
    }

    // Starting a new selection.
    commitRange({ start: iso, end: safeMaxDays === 1 ? iso : null })
  }

  function moveFocusTo(targetIso: string) {
    const parsed = parseIso(targetIso)
    if (!parsed) return
    const targetMonth = toMonthIso(parsed.year, parsed.month)
    // Keep the current tab stop until a controlled month change is accepted.
    if (targetMonth !== activeMonth) {
      pendingFocusIso.current = targetIso
      setMonthValue(targetMonth)
    } else {
      buttonMap.current.get(targetIso)?.focus()
    }
  }

  function onCellKeyDown(event: KeyboardEvent<HTMLButtonElement>, iso: string, colIdx: number) {
    if (event.altKey || event.metaKey || event.ctrlKey || event.nativeEvent.isComposing) return

    let nextIso: string | null = null
    if (event.key === 'ArrowLeft') nextIso = addDays(iso, -1)
    else if (event.key === 'ArrowRight') nextIso = addDays(iso, 1)
    else if (event.key === 'ArrowUp') nextIso = addDays(iso, -7)
    else if (event.key === 'ArrowDown') nextIso = addDays(iso, 7)
    else if (event.key === 'Home') nextIso = addDays(iso, -colIdx)
    else if (event.key === 'End') nextIso = addDays(iso, 6 - colIdx)
    else if (event.key === 'PageUp') {
      const targetMonth = addMonths(iso.slice(0, 7), event.shiftKey ? -12 : -1)
      const pm = parseMonth(targetMonth)
      const pd = parseIso(iso)
      if (pm && pd) nextIso = clampDayInMonth(pm.year, pm.month, pd.day)
    } else if (event.key === 'PageDown') {
      const targetMonth = addMonths(iso.slice(0, 7), event.shiftKey ? 12 : 1)
      const pm = parseMonth(targetMonth)
      const pd = parseIso(iso)
      if (pm && pd) nextIso = clampDayInMonth(pm.year, pm.month, pd.day)
    } else if (event.key === 'Escape' && currentRange.start && !currentRange.end && !disabled) {
      event.preventDefault()
      commitRange({ start: null, end: null })
      return
    }

    if (!nextIso) return
    event.preventDefault()
    moveFocusTo(nextIso)
  }

  // Preview band when only start is chosen and user hovers or focuses another cell.
  const previewRange = useMemo(() => {
    if (disabled || !currentRange.start || currentRange.end || !previewAnchor) return null
    if (isDateBlocked(previewAnchor)) return null
    const a = previewAnchor < currentRange.start ? previewAnchor : currentRange.start
    const b = previewAnchor < currentRange.start ? currentRange.start : previewAnchor
    const invalid = validateSpan(a, b) !== null
    return { start: a, end: b, invalid, days: diffDaysInclusive(a, b) }
  }, [disabled, currentRange.start, currentRange.end, previewAnchor, safeMinDays, safeMaxDays, minIso, maxIso, blockedSet])

  const spanDays = currentRange.start && currentRange.end
    ? diffDaysInclusive(currentRange.start, currentRange.end)
    : 0

  const weekdays = weekStartsOn === 0 ? WEEKDAYS_SUN : WEEKDAYS_MON
  const hasSelection = Boolean(currentRange.start || currentRange.end)

  const notice = disabled || !currentRange.start ? null : currentRange.end
    ? validateSpan(currentRange.start, currentRange.end)
    : attemptError

  const summaryText = disabled
    ? '日历当前已禁用'
    : notice
      ? notice
      : currentRange.start && currentRange.end
        ? `已选 ${formatShortDate(currentRange.start)} 至 ${formatShortDate(currentRange.end)}，共 ${spanDays} 天`
        : currentRange.start
          ? previewRange
            ? `预览 ${formatShortDate(previewRange.start)} 至 ${formatShortDate(previewRange.end)}，共 ${previewRange.days} 天${previewRange.invalid ? '，不可选' : ''}`
            : `已选开始日期 ${formatShortDate(currentRange.start)}，请选择结束日期`
          : '请点选或用方向键选择开始日期'

  return (
    <section
      className="swan-calendar-range"
      data-disabled={disabled ? 'true' : undefined}
      aria-labelledby={titleId}
      dir="ltr"
    >
      <header className="cr-head">
        <div className="cr-title-wrap">
          <strong id={titleId}>{label}</strong>
          <div className="cr-pills" aria-hidden="true">
            <span className={currentRange.start ? 'cr-pill is-filled' : 'cr-pill'}>
              {currentRange.start ? formatShortDate(currentRange.start) : '开始日期'}
            </span>
            <span className="cr-arrow">→</span>
            <span className={currentRange.end ? 'cr-pill is-filled' : 'cr-pill'}>
              {currentRange.end ? formatShortDate(currentRange.end) : '结束日期'}
            </span>
            {spanDays > 0 && <span className="cr-days-badge">{spanDays} 天</span>}
          </div>
        </div>

        <button
          type="button"
          className="cr-clear"
          disabled={disabled || !hasSelection}
          onClick={() => commitRange({ start: null, end: null })}
        >
          清空
        </button>
      </header>

      <div className="cr-nav">
        <button
          type="button"
          className="cr-nav-btn"
          aria-label="上个月"
          disabled={disabled || previousMonth === activeMonth}
          onClick={() => setMonthValue(previousMonth)}
        >
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M15 6l-6 6 6 6" />
          </svg>
        </button>

        <h3 className="cr-month-label" aria-live="polite">
          {formatMonthTitle(activeMonth)}
        </h3>

        <button
          type="button"
          className="cr-nav-btn"
          aria-label="下个月"
          disabled={disabled || nextMonth === activeMonth}
          onClick={() => setMonthValue(nextMonth)}
        >
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M9 6l6 6-6 6" />
          </svg>
        </button>
      </div>

      <div className="cr-grid-scroll">
        <div
          className="cr-grid"
          role="grid"
          aria-labelledby={titleId}
          aria-describedby={statusId}
          aria-multiselectable="true"
          onMouseLeave={() => setPreviewAnchor(null)}
          onBlur={event => {
            if (event.currentTarget.contains(event.relatedTarget)) return
            pendingFocusIso.current = null
            setFocusedIso(null)
            setPreviewAnchor(null)
          }}
        >
          <div className="cr-weekdays" role="row">
            {weekdays.map(day => (
              <div key={day} className="cr-weekday" role="columnheader" aria-label={`周${day}`}>
                {day}
              </div>
            ))}
          </div>

          {rows.map((row, rowIdx) => (
            <div key={row[0]?.iso ?? rowIdx} className="cr-week" role="row">
              {row.map((cell, colIdx) => {
                const blocked = disabled || isDateBlocked(cell.iso)
                const isStart = currentRange.start === cell.iso
                const isEnd = currentRange.end === cell.iso
                const inCommittedRange = Boolean(
                  currentRange.start &&
                  currentRange.end &&
                  cell.iso >= currentRange.start &&
                  cell.iso <= currentRange.end,
                )
                const inPreview = Boolean(
                  previewRange &&
                  cell.iso >= previewRange.start &&
                  cell.iso <= previewRange.end,
                )
                const selected = isStart || isEnd || inCommittedRange
                const previewStart = previewRange?.start === cell.iso
                const previewEnd = previewRange?.end === cell.iso

                const classes = [
                  'cr-day',
                  !cell.inMonth && 'is-outside',
                  blocked && 'is-blocked',
                  inCommittedRange && 'is-in-range',
                  isStart && 'is-start',
                  isEnd && 'is-end',
                  isStart && (!currentRange.end || currentRange.start === currentRange.end) && 'is-single',
                  inPreview && 'is-preview',
                  inPreview && previewRange?.invalid && 'is-preview-invalid',
                  previewStart && 'is-preview-start',
                  previewEnd && 'is-preview-end',
                ].filter(Boolean).join(' ')

                const ariaLabelParts = [formatShortDate(cell.iso) || cell.iso.replaceAll('-', '/')]
                if (isStart) ariaLabelParts.push('开始日期')
                if (isEnd) ariaLabelParts.push('结束日期')
                if (!isStart && !isEnd && inCommittedRange) ariaLabelParts.push('区间内')
                if (blocked && !disabled) ariaLabelParts.push('不可选')

                return (
                  <div
                    key={cell.iso}
                    className="cr-cell"
                    role="gridcell"
                    aria-selected={selected}
                    onMouseEnter={() => previewDay(cell.iso, blocked)}
                  >
                    <button
                      ref={node => {
                        if (node) buttonMap.current.set(cell.iso, node)
                        else buttonMap.current.delete(cell.iso)
                      }}
                      type="button"
                      className={classes}
                      tabIndex={disabled ? -1 : cell.iso === tabTargetIso ? 0 : -1}
                      disabled={disabled || !parseIso(cell.iso)}
                      aria-disabled={blocked || undefined}
                      aria-label={ariaLabelParts.join('，')}
                      aria-pressed={selected}
                      onFocus={() => {
                        pendingFocusIso.current = null
                        setFocusedIso(cell.iso)
                        previewDay(cell.iso, blocked)
                      }}
                      onClick={() => selectDay(cell.iso)}
                      onKeyDown={event => onCellKeyDown(event, cell.iso, colIdx)}
                    >
                      <span>{cell.day}</span>
                    </button>
                  </div>
                )
              })}
            </div>
          ))}
        </div>
      </div>

      <footer className="cr-foot">
        <p
          id={statusId}
          className={notice ? 'cr-status is-warn' : 'cr-status'}
          role={notice ? 'alert' : 'status'}
          aria-live="polite"
        >
          {summaryText}
        </p>
      </footer>
    </section>
  )
}

const DEMO_BLOCKED = ['2026-12-08', '2026-12-15', '2026-12-24'] as const
const REFERENCE_DAY = '2027-01-07'

const DEMO_PRESETS: readonly { id: string; label: string; range: DateRangeValue; month: string }[] = [
  { id: 'week', label: '近 7 天', range: { start: addDays(REFERENCE_DAY, -6), end: REFERENCE_DAY }, month: '2027-01' },
  { id: 'fortnight', label: '近 14 天', range: { start: addDays(REFERENCE_DAY, -13), end: REFERENCE_DAY }, month: '2026-12' },
  { id: 'weekend', label: '周末短途', range: { start: '2026-12-19', end: '2026-12-20' }, month: '2026-12' },
  { id: 'cross', label: '跨月跨年', range: { start: '2026-12-29', end: '2027-01-03' }, month: '2026-12' },
]

export default function Demo() {
  const [range, setRange] = useState<DateRangeValue>({ start: '2026-12-16', end: '2026-12-22' })
  const [month, setMonth] = useState('2026-12')
  const [limitSpan, setLimitSpan] = useState(false)
  const [weekStartsOn, setWeekStartsOn] = useState<0 | 1>(1)
  const [disabled, setDisabled] = useState(false)

  return (
    <div className="swan-calendar-range-demo">
      <div className="cr-demo-shell">
        <CalendarRange
          value={range}
          onChange={setRange}
          month={month}
          onMonthChange={setMonth}
          minDate="2026-12-01"
          maxDate="2027-02-28"
          disabledDates={DEMO_BLOCKED}
          minDays={limitSpan ? 2 : undefined}
          maxDays={limitSpan ? 10 : undefined}
          weekStartsOn={weekStartsOn}
          disabled={disabled}
          label="行程日期区间选择"
        />

        <div className="cr-demo-controls" aria-label="示例控制台">
          <span className="cr-reference">示例参考日 {formatShortDate(REFERENCE_DAY)} · 含起止当天</span>
          <div className="cr-demo-group" role="group" aria-label="快捷区间">
            {DEMO_PRESETS.map(item => {
              const active = range.start === item.range.start && range.end === item.range.end
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={active}
                  disabled={disabled || (limitSpan && item.id === 'fortnight')}
                  onClick={() => {
                    setRange(item.range)
                    setMonth(item.month)
                  }}
                >
                  {item.label}
                </button>
              )
            })}
          </div>

          <div className="cr-demo-group" role="group" aria-label="规则切换">
            <button
              type="button"
              aria-pressed={limitSpan}
              disabled={disabled}
              onClick={() => setLimitSpan(v => !v)}
            >
              {limitSpan ? '已限 2–10 天' : '不限天数'}
            </button>
            <button
              type="button"
              aria-pressed={weekStartsOn === 0}
              disabled={disabled}
              onClick={() => setWeekStartsOn(v => (v === 1 ? 0 : 1))}
            >
              {weekStartsOn === 1 ? '周一起始' : '周日起始'}
            </button>
            <button
              type="button"
              aria-pressed={disabled}
              onClick={() => setDisabled(v => !v)}
            >
              {disabled ? '恢复交互' : '禁用日历'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
