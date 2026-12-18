export type DiffLineType = 'equal' | 'delete' | 'insert'

export type DiffLine = {
  type: DiffLineType
  text: string
  oldLine?: number
  newLine?: number
}

export type DiffBlock = {
  /** Index of the first changed line in the op list (inclusive). */
  start: number
  /** Index of the last changed line in the op list (inclusive). */
  end: number
  deleteCount: number
  insertCount: number
}

export type DiffGap = {
  key: string
  /** First hidden op index. */
  hideStart: number
  /** One past the last hidden op index. */
  hideEnd: number
  count: number
  expanded: boolean
}

/** Largest LCS table (rows × columns of the changed middle) still computed. */
export const MAX_LCS_CELLS = 1_500_000

export function splitLines(text: string): string[] {
  if (typeof text !== 'string' || text === '') return []
  const normalized = text.replace(/\r\n?/g, '\n')
  if (normalized === '') return []
  const lines = normalized.split('\n')
  if (lines.length > 0 && lines[lines.length - 1] === '' && normalized.endsWith('\n')) {
    lines.pop()
  }
  return lines
}

function pushOps(
  ops: DiffLine[],
  type: DiffLineType,
  a: string[],
  b: string[],
  rangeA: [number, number],
  rangeB: [number, number],
) {
  if (type === 'equal') {
    for (let i = rangeA[0], j = rangeB[0]; i < rangeA[1] && j < rangeB[1]; i++, j++) {
      ops.push({ type: 'equal', text: a[i], oldLine: i + 1, newLine: j + 1 })
    }
    return
  }
  if (type === 'delete') {
    for (let i = rangeA[0]; i < rangeA[1]; i++) {
      ops.push({ type: 'delete', text: a[i], oldLine: i + 1 })
    }
    return
  }
  for (let j = rangeB[0]; j < rangeB[1]; j++) {
    ops.push({ type: 'insert', text: b[j], newLine: j + 1 })
  }
}

/**
 * Line-level diff using longest common subsequence. Common prefix and suffix
 * lines are trimmed first; middles whose table would exceed MAX_LCS_CELLS are
 * replaced wholesale instead of blocking the main thread.
 */
export function computeDiffOps(before: string, after: string): DiffLine[] {
  return computeDiff(before, after).ops
}

/**
 * The same diff, with `approximate` set when the LCS table was skipped. Callers
 * can tell the user the result is a coarse replace-all of the changed middle.
 */
export function computeDiff(before: string, after: string): { ops: DiffLine[]; approximate: boolean } {
  const a = splitLines(before)
  const b = splitLines(after)
  const ops: DiffLine[] = []
  let approximate = false

  let prefix = 0
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix++

  let suffix = 0
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) suffix++

  pushOps(ops, 'equal', a, b, [0, prefix], [0, prefix])

  const midA = a.slice(prefix, a.length - suffix)
  const midB = b.slice(prefix, b.length - suffix)
  const midStartA = prefix
  const midStartB = prefix

  if (midA.length && midB.length && midA.length * midB.length <= MAX_LCS_CELLS) {
    const n = midA.length
    const m = midB.length
    const width = m + 1
    const dp = new Uint32Array((n + 1) * width)
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[i * width + j] = midA[i] === midB[j]
          ? dp[(i + 1) * width + j + 1] + 1
          : Math.max(dp[(i + 1) * width + j], dp[i * width + j + 1])
      }
    }
    let i = 0
    let j = 0
    while (i < n && j < m) {
      if (midA[i] === midB[j]) {
        ops.push({ type: 'equal', text: midA[i], oldLine: midStartA + i + 1, newLine: midStartB + j + 1 })
        i++
        j++
      } else if (dp[(i + 1) * width + j] >= dp[i * width + j + 1]) {
        ops.push({ type: 'delete', text: midA[i], oldLine: midStartA + i + 1 })
        i++
      } else {
        ops.push({ type: 'insert', text: midB[j], newLine: midStartB + j + 1 })
        j++
      }
    }
    while (i < n) {
      ops.push({ type: 'delete', text: midA[i], oldLine: midStartA + i + 1 })
      i++
    }
    while (j < m) {
      ops.push({ type: 'insert', text: midB[j], newLine: midStartB + j + 1 })
      j++
    }
  } else {
    approximate = midA.length > 0 && midB.length > 0
    for (let i = 0; i < midA.length; i++) {
      ops.push({ type: 'delete', text: midA[i], oldLine: midStartA + i + 1 })
    }
    for (let j = 0; j < midB.length; j++) {
      ops.push({ type: 'insert', text: midB[j], newLine: midStartB + j + 1 })
    }
  }

  const suffixAStart = a.length - suffix
  const suffixBStart = b.length - suffix
  for (let k = 0; k < suffix; k++) {
    ops.push({
      type: 'equal',
      text: a[suffixAStart + k],
      oldLine: suffixAStart + k + 1,
      newLine: suffixBStart + k + 1,
    })
  }
  return { ops, approximate }
}

export function computeBlocks(ops: DiffLine[]): DiffBlock[] {
  const blocks: DiffBlock[] = []
  let i = 0
  while (i < ops.length) {
    if (ops[i].type === 'equal') {
      i++
      continue
    }
    const start = i
    let deleteCount = 0
    let insertCount = 0
    while (i < ops.length && ops[i].type !== 'equal') {
      if (ops[i].type === 'delete') deleteCount++
      else insertCount++
      i++
    }
    blocks.push({ start, end: i - 1, deleteCount, insertCount })
  }
  return blocks
}

const clampContext = (n: number) => {
  if (!Number.isFinite(n)) return 3
  return Math.min(20, Math.max(0, Math.round(n)))
}

/**
 * Collapses long unchanged runs: contextLines lines stay around each change,
 * the middle becomes one gap that can be expanded by key.
 */
export function computeGaps(
  ops: DiffLine[],
  blocks: DiffBlock[],
  contextLines: number,
  expanded: ReadonlySet<string>,
): Map<number, DiffGap> {
  const gaps = new Map<number, DiffGap>()
  if (!blocks.length || !ops.length) return gaps
  const c = clampContext(contextLines)
  let i = 0
  while (i < ops.length) {
    if (ops[i].type !== 'equal') {
      i++
      continue
    }
    const start = i
    while (i < ops.length && ops[i].type === 'equal') i++
    const end = i
    const length = end - start
    const hasPrevChange = start > 0
    const hasNextChange = end < ops.length
    const keepHead = hasPrevChange ? c : 0
    const keepTail = hasNextChange ? c : 0
    if (length <= keepHead + keepTail) continue
    const hideStart = start + keepHead
    const hideEnd = end - keepTail
    const count = hideEnd - hideStart
    if (count <= 0) continue
    const key = `gap-${start}-${end}`
    gaps.set(hideStart, { key, hideStart, hideEnd, count, expanded: expanded.has(key) })
  }
  return gaps
}
