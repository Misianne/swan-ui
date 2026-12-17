export type GradientType = 'linear' | 'radial'

export type GradientStop = {
  color: string
  /** Position along the gradient in percent, 0–100. */
  position: number
}

export type GradientValue = {
  type: GradientType
  /** Angle in degrees, 0–360. Used by linear gradients. */
  angle: number
  /** Two to six color stops. */
  stops: GradientStop[]
}

export const MIN_STOPS = 2
export const MAX_STOPS = 6

export const DEFAULT_GRADIENT: GradientValue = {
  type: 'linear',
  angle: 135,
  stops: [
    { color: '#5b21b6', position:0 },
    { color: '#db2777', position: 55 },
    { color: '#f59e0b', position: 100 },
  ],
}

const clamp = (value: number, low: number, high: number) =>
  Math.min(high, Math.max(low, value))

export function normalizeColor(input: unknown): string | null {
  if (typeof input !== 'string') return null
  const value = input.trim().toLowerCase()
  if (/^#[0-9a-f]{6}$/.test(value)) return value
  if (/^#[0-9a-f]{3}$/.test(value)) {
    return '#' + value.slice(1).split('').map(ch => ch + ch).join('')
  }
  return null
}

const toRgb = (hex: string) => [
  parseInt(hex.slice(1, 3), 16),
  parseInt(hex.slice(3, 5), 16),
  parseInt(hex.slice(5, 7), 16),
]

const toHex = (value: number) =>
  Math.round(clamp(value, 0, 255)).toString(16).padStart(2, '0')

export function mixColors(from: string, to: string, ratio: number): string {
  const a = normalizeColor(from) ?? '#808080'
  const b = normalizeColor(to) ?? '#808080'
  const t = clamp(ratio, 0, 1)
  const [r1, g1, b1] = toRgb(a)
  const [r2, g2, b2] = toRgb(b)
  return '#' + toHex(r1 + (r2 - r1) * t) + toHex(g1 + (g2 - g1) * t) + toHex(b1 + (b2 - b1) * t)
}

const roundPosition = (value: number) => Math.round(clamp(value, 0, 100) * 10) / 10

export function cloneValue(value: GradientValue): GradientValue {
  return {
    type: value.type,
    angle: value.angle,
    stops: value.stops.map(stop => ({ color: stop.color, position: stop.position })),
  }
}

export function normalizeValue(input: unknown): GradientValue {
  const source = input && typeof input === 'object' ? input as Partial<GradientValue> : {}
  const type: GradientType = source.type === 'radial' ? 'radial' : 'linear'
  const rawAngle = Number(source.angle)
  const angle = Number.isFinite(rawAngle) ? Math.round(clamp(rawAngle, 0, 360)) : 0
  const rawStops = Array.isArray(source.stops) ? source.stops : []
  const stops: GradientStop[] = []
  for (const entry of rawStops) {
    if (stops.length >= MAX_STOPS) break
    if (!entry || typeof entry !== 'object') continue
    const stop = entry as Partial<GradientStop>
    const rawPosition = Number(stop.position)
    stops.push({
      color: normalizeColor(stop.color) ?? '#808080',
      position: Number.isFinite(rawPosition) ? roundPosition(rawPosition) : 100,
    })
  }
  if (stops.length === 0) {
    stops.push({ color: '#5b21b6', position: 0 }, { color: '#db2777', position: 100 })
  } else if (stops.length === 1) {
    stops.push(stops[0].position === 100
      ? { color: stops[0].color, position: 0 }
      : { color: stops[0].color, position: 100 })
  }
  return { type, angle, stops }
}

export const sameValue = (a: GradientValue, b: GradientValue) =>
  a.type === b.type && a.angle === b.angle && a.stops.length === b.stops.length &&
  a.stops.every((stop, i) =>
    stop.color === b.stops[i].color && stop.position === b.stops[i].position)

export const sortedStops = (stops: GradientStop[]) =>
  stops.map((stop, index) => ({ ...stop, index }))
    .sort((a, b) => a.position - b.position || a.index - b.index)

const formatStop = (stop: GradientStop) => {
  const position = Number(stop.position.toFixed(1))
  return `${stop.color} ${position}%`
}

export function buildGradientCss(value: GradientValue, horizontal = false): string {
  const stops = sortedStops(value.stops).map(formatStop).join(', ')
  if (horizontal) return `linear-gradient(to right, ${stops})`
  if (value.type === 'radial') return `radial-gradient(circle at 50% 50%, ${stops})`
  return `linear-gradient(${value.angle}deg, ${stops})`
}

export function addStopToValue(value: GradientValue): GradientValue {
  if (value.stops.length >= MAX_STOPS) return cloneValue(value)
  const ordered = sortedStops(value.stops)
  let best: { from: GradientStop; to: GradientStop; gap: number } | null = null
  for (let i = 0; i < ordered.length - 1; i++) {
    const from = ordered[i]
    const to = ordered[i + 1]
    const gap = to.position - from.position
    if (!best || gap > best.gap) best = { from, to, gap }
  }
  let position = 50
  let color = '#5b21b6'
  if (best && best.gap > 0.5) {
    position = roundPosition(best.from.position + best.gap / 2)
    color = mixColors(best.from.color, best.to.color, 0.5)
  } else if (best) {
    // Clustered stops leave room on at least one side. Extend that edge's solid color.
    const first = ordered[0]
    const last = ordered[ordered.length - 1]
    const useLeft = first.position > 100 - last.position
    position = roundPosition(useLeft ? first.position / 2 : (last.position + 100) / 2)
    color = useLeft ? first.color : last.color
  }
  const next = cloneValue(value)
  next.stops.push({ color, position })
  return next
}
