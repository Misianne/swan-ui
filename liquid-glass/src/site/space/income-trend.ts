import type { Flow } from './income-model'

export type TrendRow = { day: string; sale: number; cost: number; payout: number }
export type TrendLabels = { sale: string; cost: string; paidOut: string; empty: string }
export type TouchGesture = { id: number; startX: number; startY: number; mode: 'pending' | 'scrub' | 'scroll' }

export const TOUCH_SLOP = 6
const trendFlows: readonly Flow[] = ['sale', 'cost', 'payout']

export const shortDay = (day: string) => day.slice(5).replace('-', '/')

export function trendIndexAt(clientX: number, rect: { left: number; width: number }, count: number): number | null {
  if (count <= 0 || rect.width <= 0 || !Number.isFinite(clientX)) return null
  const raw = Math.floor(((clientX - rect.left) / rect.width) * count)
  return Math.max(0, Math.min(count - 1, raw))
}

export function stepTrendKey(key: string, current: number | null, count: number): number | null | undefined {
  if (count <= 0) return undefined
  if (key === 'Home') return 0
  if (key === 'End') return count - 1
  if (key === 'Escape') return null
  if (key === 'ArrowRight' || key === 'ArrowUp') {
    return current === null ? 0 : Math.min(count - 1, current + 1)
  }
  if (key === 'ArrowLeft' || key === 'ArrowDown') {
    return current === null ? count - 1 : Math.max(0, current - 1)
  }
  return undefined
}

export function resolveTouchMode(gesture: TouchGesture, clientX: number, clientY: number): TouchGesture['mode'] {
  if (gesture.mode !== 'pending') return gesture.mode
  const dx = Math.abs(clientX - gesture.startX)
  const dy = Math.abs(clientY - gesture.startY)
  if (Math.max(dx, dy) < TOUCH_SLOP) return 'pending'
  return dy > dx ? 'scroll' : 'scrub'
}

export function trendMetricLabel(key: Flow, labels: Pick<TrendLabels, 'sale' | 'cost' | 'paidOut'>) {
  return key === 'payout' ? labels.paidOut : labels[key]
}

export function trendSnapshot(
  rows: TrendRow[],
  totals: readonly [number, number, number],
  activeIndex: number | null,
  max: number,
  labels: TrendLabels,
  formatAmount: (cents: number) => string,
) {
  const validIndex = max > 0 && activeIndex !== null && activeIndex >= 0 && activeIndex < rows.length ? activeIndex : null
  const active = validIndex === null ? undefined : rows[validIndex]
  const range = rows.length ? shortDay(rows[0].day) + ' – ' + shortDay(rows[rows.length - 1].day) : ''
  const dateLabel = active ? active.day : range
  const amounts = [
    active ? active.sale : totals[0],
    active ? active.cost : totals[1],
    active ? active.payout : totals[2],
  ] as const
  const breakdown = trendFlows.map((key, i) => trendMetricLabel(key, labels) + ' ' + formatAmount(amounts[i])).join(', ')
  const valueText = dateLabel ? dateLabel + ' ' + breakdown : breakdown
  const liveText = max === 0 ? (dateLabel ? dateLabel + ' ' + labels.empty : labels.empty) : valueText
  return { validIndex, active, dateLabel, amounts, valueText, liveText }
}
