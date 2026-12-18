export type DateRangeValue = {
  start: string | null
  end: string | null
}

export type DayCell = {
  iso: string
  day: number
  month: string
  inMonth: boolean
}

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const ISO_MONTH_RE = /^(\d{4})-(\d{2})$/

export function daysInMonth(year: number, month: number) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

export function parseIso(raw: string | null | undefined): { year: number; month: number; day: number } | null {
  if (typeof raw !== 'string') return null
  const match = ISO_DATE_RE.exec(raw.trim())
  if (!match) return null
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (year < 1900 || year > 2100 || month < 1 || month > 12) return null
  const maxDay = daysInMonth(year, month)
  if (day < 1 || day > maxDay) return null
  return { year, month, day }
}

export function toIso(year: number, month: number, day: number) {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

export function parseMonth(raw: string | null | undefined): { year: number; month: number } | null {
  if (typeof raw !== 'string') return null
  const match = ISO_MONTH_RE.exec(raw.trim())
  if (!match) return null
  const year = Number(match[1])
  const month = Number(match[2])
  if (year < 1900 || year > 2100 || month < 1 || month > 12) return null
  return { year, month }
}

export function toMonthIso(year: number, month: number) {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`
}

export function addDays(iso: string, delta: number): string {
  const parts = parseIso(iso)
  if (!parts) return iso
  const d = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + delta))
  const next = toIso(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate())
  return parseIso(next) ? next : iso
}

export function addMonths(monthIso: string, delta: number): string {
  const parts = parseMonth(monthIso)
  if (!parts) return monthIso
  const d = new Date(Date.UTC(parts.year, parts.month - 1 + delta, 1))
  const next = toMonthIso(d.getUTCFullYear(), d.getUTCMonth() + 1)
  return parseMonth(next) ? next : monthIso
}

export function clampDayInMonth(year: number, month: number, day: number): string {
  return toIso(year, month, Math.min(day, daysInMonth(year, month)))
}

export function diffDaysInclusive(startIso: string, endIso: string): number {
  const a = parseIso(startIso)
  const b = parseIso(endIso)
  if (!a || !b) return 0
  const utcA = Date.UTC(a.year, a.month - 1, a.day)
  const utcB = Date.UTC(b.year, b.month - 1, b.day)
  return Math.round((utcB - utcA) / 86_400_000) + 1
}

export function normalizeRange(value?: DateRangeValue | null): DateRangeValue {
  const start = parseIso(value?.start) ? value!.start!.trim() : null
  const end = parseIso(value?.end) ? value!.end!.trim() : null
  if (start && end && start > end) return { start: end, end: start }
  if (!start && end) return { start: end, end: null }
  return { start, end }
}

export function buildMonthGrid(monthIso: string, weekStartsOn: 0 | 1): DayCell[][] {
  const parsed = parseMonth(monthIso) ?? { year: 2026, month: 12 }
  const { year, month } = parsed
  const firstDow = new Date(Date.UTC(year, month - 1, 1)).getUTCDay()
  const lead = (firstDow - weekStartsOn + 7) % 7
  const totalDays = daysInMonth(year, month)
  const rowCount = Math.ceil((lead + totalDays) / 7)
  const firstCellDate = new Date(Date.UTC(year, month - 1, 1 - lead))
  const currentMonth = toMonthIso(year, month)

  const rows: DayCell[][] = []
  for (let r = 0; r < rowCount; r++) {
    const row: DayCell[] = []
    for (let c = 0; c < 7; c++) {
      const idx = r * 7 + c
      const d = new Date(Date.UTC(
        firstCellDate.getUTCFullYear(),
        firstCellDate.getUTCMonth(),
        firstCellDate.getUTCDate() + idx,
      ))
      const cy = d.getUTCFullYear()
      const cm = d.getUTCMonth() + 1
      const cd = d.getUTCDate()
      const cellMonth = toMonthIso(cy, cm)
      row.push({
        iso: toIso(cy, cm, cd),
        day: cd,
        month: cellMonth,
        inMonth: cellMonth === currentMonth,
      })
    }
    rows.push(row)
  }
  return rows
}

export function formatMonthTitle(monthIso: string) {
  const parsed = parseMonth(monthIso)
  return parsed ? `${parsed.year} 年 ${parsed.month} 月` : monthIso
}

export function formatShortDate(iso: string) {
  const parsed = parseIso(iso)
  return parsed ? `${parsed.year}/${String(parsed.month).padStart(2, '0')}/${String(parsed.day).padStart(2, '0')}` : ''
}
