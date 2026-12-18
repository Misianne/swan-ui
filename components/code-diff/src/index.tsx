import {
  useEffect, useId, useMemo, useRef, useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react'
import {
  computeBlocks, computeDiff, computeGaps,
  type DiffBlock, type DiffGap, type DiffLine,
} from './diff'
import './style.css'

export type { DiffBlock, DiffLine } from './diff'
export { MAX_LCS_CELLS } from './diff'

export type CodeDiffMode = 'split' | 'unified'

/** Viewports narrower than this default to the unified view when no mode is given. */
const NARROW_QUERY = '(max-width: 640px)'

function narrowViewport() {
  try {
    return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(NARROW_QUERY).matches
  } catch {
    return false
  }
}

export interface CodeDiffProps {
  /** Original text shown on the left (or as deletions in unified view). */
  before?: string
  /** Updated text shown on the right (or as additions in unified view). */
  after?: string
  beforeLabel?: string
  afterLabel?: string
  /** Controlled view mode. */
  mode?: CodeDiffMode
  /** Initial view mode when uncontrolled; defaults to 'split', or 'unified' on narrow viewports. */
  defaultMode?: CodeDiffMode
  /** Collapse long unchanged runs to contextLines around each change. Defaults to true. */
  collapseUnchanged?: boolean
  /** Unchanged lines kept around each change when collapsed, 0–20. Defaults to 3. */
  contextLines?: number
  onModeChange?: (mode: CodeDiffMode) => void
  label?: string
}

type UnifiedRow =
  | { kind: 'equal'; opIndex: number; op: DiffLine }
  | { kind: 'change'; opIndex: number; op: DiffLine; blockIndex: number }

type SplitRow =
  | { kind: 'equal'; opIndex: number; left: DiffLine; right: DiffLine }
  | { kind: 'change'; left?: DiffLine; right?: DiffLine; blockIndex: number }

type UnifiedSection =
  | { kind: 'rows'; key: string; rows: UnifiedRow[] }
  | { kind: 'block'; key: string; block: number; rows: UnifiedRow[] }
  | { kind: 'gap'; key: string; count: number; expanded: boolean; rows: UnifiedRow[] }

type SplitSection =
  | { kind: 'rows'; key: string; rows: SplitRow[] }
  | { kind: 'block'; key: string; block: number; rows: SplitRow[] }
  | { kind: 'gap'; key: string; count: number; expanded: boolean; rows: SplitRow[] }

type AnySection = UnifiedSection | SplitSection

function blockIndexMap(blocks: DiffBlock[]) {
  const map = new Map<number, number>()
  blocks.forEach((block, index) => map.set(block.start, index))
  return map
}

function buildUnified(ops: DiffLine[], blocks: DiffBlock[], gaps: Map<number, DiffGap>): UnifiedSection[] {
  const sections: UnifiedSection[] = []
  const blockAt = blockIndexMap(blocks)
  let equalRows: UnifiedRow[] = []
  const flushEqual = () => {
    if (!equalRows.length) return
    sections.push({ kind: 'rows', key: `eq-${equalRows[0].opIndex}`, rows: equalRows })
    equalRows = []
  }
  let i = 0
  while (i < ops.length) {
    const gap = gaps.get(i)
    if (gap) {
      flushEqual()
      const rows: UnifiedRow[] = []
      if (gap.expanded) {
        for (let k = i; k < gap.hideEnd; k++) rows.push({ kind: 'equal', opIndex: k, op: ops[k] })
      }
      sections.push({ kind: 'gap', key: gap.key, count: gap.count, expanded: gap.expanded, rows })
      i = gap.hideEnd
      continue
    }
    const b = blockAt.get(i)
    if (b !== undefined) {
      flushEqual()
      const block = blocks[b]
      const rows: UnifiedRow[] = []
      for (let k = block.start; k <= block.end; k++) {
        rows.push({ kind: 'change', opIndex: k, op: ops[k], blockIndex: b })
      }
      sections.push({ kind: 'block', key: `bl-${b}`, block: b, rows })
      i = block.end + 1
      continue
    }
    if (ops[i].type === 'equal') equalRows.push({ kind: 'equal', opIndex: i, op: ops[i] })
    i++
  }
  flushEqual()
  return sections
}

function buildSplit(ops: DiffLine[], blocks: DiffBlock[], gaps: Map<number, DiffGap>): SplitSection[] {
  const sections: SplitSection[] = []
  const blockAt = blockIndexMap(blocks)
  let equalRows: SplitRow[] = []
  let equalStart = 0
  const flushEqual = () => {
    if (!equalRows.length) return
    sections.push({ kind: 'rows', key: `eq-${equalStart}`, rows: equalRows })
    equalRows = []
  }
  let i = 0
  while (i < ops.length) {
    const gap = gaps.get(i)
    if (gap) {
      flushEqual()
      const rows: SplitRow[] = []
      if (gap.expanded) {
        for (let k = i; k < gap.hideEnd; k++) {
          rows.push({ kind: 'equal', opIndex: k, left: ops[k], right: ops[k] })
        }
      }
      sections.push({ kind: 'gap', key: gap.key, count: gap.count, expanded: gap.expanded, rows })
      i = gap.hideEnd
      continue
    }
    const b = blockAt.get(i)
    if (b !== undefined) {
      flushEqual()
      const block = blocks[b]
      const deletes: DiffLine[] = []
      const inserts: DiffLine[] = []
      for (let k = block.start; k <= block.end; k++) {
        if (ops[k].type === 'delete') deletes.push(ops[k])
        else if (ops[k].type === 'insert') inserts.push(ops[k])
      }
      const pairs = Math.max(deletes.length, inserts.length)
      const rows: SplitRow[] = []
      for (let k = 0; k < pairs; k++) {
        rows.push({ kind: 'change', left: deletes[k], right: inserts[k], blockIndex: b })
      }
      sections.push({ kind: 'block', key: `bl-${b}`, block: b, rows })
      i = block.end + 1
      continue
    }
    if (ops[i].type === 'equal') {
      if (!equalRows.length) equalStart = i
      equalRows.push({ kind: 'equal', opIndex: i, left: ops[i], right: ops[i] })
    }
    i++
  }
  flushEqual()
  return sections
}

function copyTextToClipboard(text: string): boolean {
  const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
  let area: HTMLTextAreaElement | null = null
  try {
    area = document.createElement('textarea')
    area.value = text
    area.setAttribute('readonly', '')
    area.setAttribute('aria-hidden', 'true')
    area.tabIndex = -1
    area.style.position = 'fixed'
    area.style.top = '-9999px'
    area.style.left = '-9999px'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.select()
    area.setSelectionRange(0, text.length)
    const ok = typeof document.execCommand === 'function' && document.execCommand('copy')
    return ok === true
  } catch {
    return false
  } finally {
    if (area && area.parentElement) area.parentElement.removeChild(area)
    if (previous && previous.isConnected) previous.focus({ preventScroll: true })
  }
}

function signCell(type: DiffLine['type']) {
  if (type === 'delete') {
    return <td className="swcd-sign is-del"><span aria-hidden="true">-</span><span className="swcd-sr">删除 </span></td>
  }
  if (type === 'insert') {
    return <td className="swcd-sign is-add"><span aria-hidden="true">+</span><span className="swcd-sr">新增 </span></td>
  }
  return <td className="swcd-sign" aria-hidden="true">{'\u00A0'}</td>
}

function renderUnifiedRow(row: UnifiedRow, key: string) {
  const op = row.op
  const cell = row.kind === 'change' ? `is-${op.type === 'delete' ? 'del' : 'add'}` : 'is-equal'
  return (
    <tr key={key} className={`swcd-row ${cell}`}>
      <td className="swcd-num">{op.oldLine ?? ''}</td>
      <td className="swcd-num">{op.newLine ?? ''}</td>
      {row.kind === 'change' ? signCell(op.type) : <td className="swcd-sign" aria-hidden="true">{'\u00A0'}</td>}
      <td className={`swcd-code ${row.kind === 'change' ? cell : ''}`}>
        <pre><code>{op.text}</code></pre>
      </td>
    </tr>
  )
}

function splitSide(op: DiffLine | undefined, side: 'old' | 'new') {
  if (!op) {
    return (
      <>
        <td className="swcd-num swcd-pad" aria-hidden="true" />
        <td className="swcd-sign swcd-pad" aria-hidden="true" />
        <td className="swcd-code swcd-pad" aria-hidden="true" />
      </>
    )
  }
  const kind = op.type === 'delete' ? 'delete' : op.type === 'insert' ? 'insert' : 'equal'
  const lineNo = side === 'old' ? op.oldLine : op.newLine
  return (
    <>
      <td className="swcd-num">{lineNo ?? ''}</td>
      {kind === 'equal'
        ? <td className="swcd-sign" aria-hidden="true">{'\u00A0'}</td>
        : signCell(kind)}
      <td className={`swcd-code ${kind === 'equal' ? '' : kind === 'delete' ? 'is-del' : 'is-add'}`}>
        <pre><code>{op.text}</code></pre>
      </td>
    </>
  )
}

function renderSplitRow(row: SplitRow, key: string) {
  const cls = row.kind === 'change' ? 'is-change' : 'is-equal'
  return (
    <tr key={key} className={`swcd-row ${cls}`}>
      {splitSide(row.left, 'old')}
      {splitSide(row.right, 'new')}
    </tr>
  )
}

const DEMO_BEFORE = `export const siteConfig = {
  name: 'Swan UI',
  version: '1.0.0',
  locales: ['zh', 'en', 'ja', 'ko', 'tr'],
  radius: {
    sm: 8,
    md: 12,
    lg: 18,
    xl: 24,
  },
  motion: {
    duration: 180,
    easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
    reduced: 'opacity',
  },
  features: {
    search: true,
    preview: true,
    offline: false,
  },
  build: {
    target: 'es2022',
    minify: 'esbuild',
    sourcemap: false,
  },
  owners: ['lin', 'mei', 'kai'],
}`

const DEMO_AFTER = `export const siteConfig = {
  name: 'Swan UI',
  version: '1.1.0',
  locales: ['zh', 'en', 'ja', 'ko', 'tr'],
  radius: {
    sm: 8,
    md: 12,
    lg: 18,
    xl: 24,
  },
  motion: {
    duration: 160,
    easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
    reduced: 'opacity',
  },
  features: {
    search: true,
    preview: true,
    offline: true,
    diff: true,
  },
  build: {
    target: 'es2022',
    minify: 'esbuild',
    sourcemap: 'hidden',
  },
  owners: ['lin', 'mei', 'kai', 'ru'],
}`

export function CodeDiff({
  before = '',
  after = '',
  beforeLabel = '修改前',
  afterLabel = '修改后',
  mode,
  defaultMode,
  collapseUnchanged = true,
  contextLines = 3,
  onModeChange,
  label = '代码差异对比',
}: CodeDiffProps) {
  // Without an explicit default, narrow viewports start unified; a controlled
  // `mode` is never overridden and an explicit `defaultMode` always wins.
  const [innerMode, setInnerMode] = useState<CodeDiffMode>(() => {
    if (defaultMode === 'split' || defaultMode === 'unified') return defaultMode
    return narrowViewport() ? 'unified' : 'split'
  })
  const currentMode: CodeDiffMode = mode === 'split' || mode === 'unified'
    ? mode
    : innerMode
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set())
  const [position, setPosition] = useState<number | null>(null)
  const [copied, setCopied] = useState<'idle' | 'ok' | 'manual'>('idle')

  const scrollRef = useRef<HTMLDivElement>(null)
  const blockRefs = useRef<Array<HTMLTableSectionElement | null>>([])
  const hintId = useId()

  const { ops, approximate } = useMemo(() => computeDiff(before, after), [before, after])
  const blocks = useMemo(() => computeBlocks(ops), [ops])
  const gaps = useMemo(
    () => collapseUnchanged ? computeGaps(ops, blocks, contextLines, expanded) : new Map<number, DiffGap>(),
    [collapseUnchanged, ops, blocks, contextLines, expanded],
  )
  const unifiedSections = useMemo(
    () => currentMode === 'unified' ? buildUnified(ops, blocks, gaps) : [],
    [currentMode, ops, blocks, gaps],
  )
  const splitSections = useMemo(
    () => currentMode === 'split' ? buildSplit(ops, blocks, gaps) : [],
    [currentMode, ops, blocks, gaps],
  )
  const sections: AnySection[] = currentMode === 'unified' ? unifiedSections : splitSections

  const deleteTotal = useMemo(() => blocks.reduce((sum, block) => sum + block.deleteCount, 0), [blocks])
  const insertTotal = useMemo(() => blocks.reduce((sum, block) => sum + block.insertCount, 0), [blocks])

  useEffect(() => {
    setExpanded(new Set())
    setPosition(null)
    setCopied('idle')
  }, [before, after])

  useEffect(() => {
    setExpanded(new Set())
    setPosition(null)
  }, [collapseUnchanged, contextLines])

  useEffect(() => {
    if (!blocks.length) setPosition(null)
    else setPosition(prev => prev === null ? null : Math.min(prev, blocks.length - 1))
  }, [blocks.length])

  const columns = currentMode === 'split' ? 6 : 4

  const positionText = blocks.length === 0
    ? (ops.length === 0 ? '没有可对比的内容' : '没有差异')
    : position === null
      ? `共 ${blocks.length} 处差异`
      : `第 ${position + 1} / ${blocks.length} 处差异`

  const copyStatusText = copied === 'ok'
    ? '已复制修改后代码'
    : copied === 'manual'
      ? '无法自动复制，请手动选择修改后代码'
      : ''

  function changeMode(next: CodeDiffMode) {
    if (next === currentMode) return
    if (mode === undefined) setInnerMode(next)
    onModeChange?.(next)
  }

  function toggleGap(key: string) {
    setExpanded(previous => {
      const next = new Set(previous)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  function scrollToBlock(index: number) {
    const el = blockRefs.current[index]
    if (!el) return
    let behavior: ScrollBehavior = 'auto'
    try {
      if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
        behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
      }
    } catch {
      behavior = 'auto'
    }
    // The scroller is the positioning context, so nothing here moves the page
    // sideways. Vertical reveal goes through scrollIntoView; horizontally the
    // block is as wide as the table, so the line number cell is brought back
    // explicitly after a sideways scroll to a long line.
    const scroller = scrollRef.current
    try {
      el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior })
      if (scroller && scroller.scrollWidth > scroller.clientWidth) {
        const first = el.querySelector('td')
        if (first) {
          const box = scroller.getBoundingClientRect()
          const line = first.getBoundingClientRect()
          const offset = line.left - box.left
          if (offset < -1 || offset > box.width - Math.min(line.width, box.width)) {
            scroller.scrollLeft = Math.max(0, scroller.scrollLeft + offset)
          }
        }
      }
    } catch {
      el.scrollIntoView()
    }
  }

  function jump(direction: 1 | -1) {
    if (!blocks.length) return
    let next: number
    if (position === null) next = direction > 0 ? 0 : blocks.length - 1
    else next = (position + direction + blocks.length) % blocks.length
    setPosition(next)
    // Reveal now, and again once the current block has been painted. A hidden
    // tab throttles animation frames, so a timer keeps the reveal reliable.
    scrollToBlock(next)
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => scrollToBlock(next))
    if (typeof window !== 'undefined') window.setTimeout(() => scrollToBlock(next), 60)
  }

  function copyAfter() {
    if (!after) return
    const ok = copyTextToClipboard(after)
    setCopied(ok ? 'ok' : 'manual')
  }

  function onKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.repeat) return
    const target = event.target as HTMLElement | null
    if (target && typeof target.closest === 'function' &&
        target.closest('input, textarea, select, [contenteditable="true"]')) return
    const key = event.key.toLowerCase()
    if (key === 'n') {
      event.preventDefault()
      jump(1)
    } else if (key === 'p') {
      event.preventDefault()
      jump(-1)
    }
  }

  function renderBody() {
    if (!ops.length) {
      return (
        <tbody>
          <tr>
            <td colSpan={columns} className="swcd-empty">
              没有可对比的内容：请至少提供修改前或修改后文本。
            </td>
          </tr>
        </tbody>
      )
    }
    if (currentMode === 'unified') {
      return (sections as UnifiedSection[]).map(section => {
        const rows = section.rows as UnifiedRow[]
        if (section.kind === 'gap') {
          return (
            <tbody key={section.key} className="swcd-gap-section">
              <tr className="swcd-gap-row">
                <td colSpan={columns}>
                  <button
                    type="button"
                    className="swcd-gap-btn"
                    aria-expanded={section.expanded}
                    onClick={() => toggleGap(section.key)}
                  >
                    {section.expanded ? `收起 ${section.count} 行未修改内容` : `展开 ${section.count} 行未修改内容`}
                  </button>
                </td>
              </tr>
              {rows.map((row, index) => renderUnifiedRow(row, `g-${section.key}-${index}`))}
            </tbody>
          )
        }
        if (section.kind === 'block') {
          const block = blocks[section.block]
          const active = position === section.block
          return (
            <tbody
              key={section.key}
              ref={el => { blockRefs.current[section.block] = el }}
              tabIndex={0}
              className={`swcd-block${active ? ' is-current' : ''}`}
              data-swd-block={section.block + 1}
              aria-label={`第 ${section.block + 1} 处差异：删除 ${block.deleteCount} 行，新增 ${block.insertCount} 行`}
            >
              {rows.map((row, index) => renderUnifiedRow(row, `${section.key}-${index}`))}
            </tbody>
          )
        }
        return (
          <tbody key={section.key}>
            {rows.map((row, index) => renderUnifiedRow(row, `${section.key}-${index}`))}
          </tbody>
        )
      })
    }
    return (sections as SplitSection[]).map(section => {
      const rows = section.rows as SplitRow[]
      if (section.kind === 'gap') {
        return (
          <tbody key={section.key} className="swcd-gap-section">
            <tr className="swcd-gap-row">
              <td colSpan={columns}>
                <button
                  type="button"
                  className="swcd-gap-btn"
                  aria-expanded={section.expanded}
                  onClick={() => toggleGap(section.key)}
                >
                  {section.expanded ? `收起 ${section.count} 行未修改内容` : `展开 ${section.count} 行未修改内容`}
                </button>
              </td>
            </tr>
            {rows.map((row, index) => renderSplitRow(row, `g-${section.key}-${index}`))}
          </tbody>
        )
      }
      if (section.kind === 'block') {
        const block = blocks[section.block]
        const active = position === section.block
        return (
          <tbody
            key={section.key}
            ref={el => { blockRefs.current[section.block] = el }}
            tabIndex={0}
            className={`swcd-block${active ? ' is-current' : ''}`}
            data-swd-block={section.block + 1}
            aria-label={`第 ${section.block + 1} 处差异：删除 ${block.deleteCount} 行，新增 ${block.insertCount} 行`}
          >
            {rows.map((row, index) => renderSplitRow(row, `${section.key}-${index}`))}
          </tbody>
        )
      }
      return (
        <tbody key={section.key}>
          {rows.map((row, index) => renderSplitRow(row, `${section.key}-${index}`))}
        </tbody>
      )
    })
  }

  return (
    <div
      className="swan-code-diff"
      role="region"
      aria-label={label}
      aria-describedby={hintId}
      tabIndex={0}
      data-mode={currentMode}
      onKeyDown={onKeyDown}
    >
      <div className="swcd-panel">
        <div className="swcd-head">
          <div className="swcd-heading">
            <h3 className="swcd-title">{label}</h3>
            <p className="swcd-sub">逐行对比修改前后内容，跳转差异块或折叠未修改上下文</p>
          </div>
          <div className="swcd-modes" role="group" aria-label="视图模式">
            <button
              type="button"
              className="swcd-mode"
              aria-pressed={currentMode === 'split'}
              onClick={() => changeMode('split')}
            >
              并排
            </button>
            <button
              type="button"
              className="swcd-mode"
              aria-pressed={currentMode === 'unified'}
              onClick={() => changeMode('unified')}
            >
              统一
            </button>
          </div>
        </div>

        <div className="swcd-toolbar">
          <div className="swcd-nav" role="group" aria-label="差异跳转">
            <button
              type="button"
              className="swcd-btn"
              aria-label="上一处差异"
              aria-keyshortcuts="P"
              disabled={!blocks.length}
              onClick={() => jump(-1)}
            >
              上一处
            </button>
            <button
              type="button"
              className="swcd-btn"
              aria-label="下一处差异"
              aria-keyshortcuts="N"
              disabled={!blocks.length}
              onClick={() => jump(1)}
            >
              下一处
            </button>
          </div>
          <div className="swcd-meta">
            <span role="status" aria-live="polite" aria-atomic="true" className="swcd-position">{positionText}</span>
            <span className="swcd-stats" aria-label={`新增 ${insertTotal} 行，删除 ${deleteTotal} 行`}>
              <span className="swcd-plus" aria-hidden="true">+{insertTotal}</span>
              <span className="swcd-minus" aria-hidden="true">−{deleteTotal}</span>
            </span>
          </div>
          {approximate && (
            <p className="swcd-approx" role="status">
              内容过长，已跳过精确比对：改动部分按整段删除与整段新增显示，结果为近似。
            </p>
          )}
          <div className="swcd-copy-wrap">
            <button
              type="button"
              className="swcd-btn swcd-copy"
              disabled={!after}
              title={after ? '复制修改后的完整文本' : '没有可复制的内容'}
              onClick={copyAfter}
            >
              复制改后代码
            </button>
            <span role="status" className="swcd-copy-status">{copyStatusText}</span>
          </div>
        </div>

        <div ref={scrollRef} className="swcd-scroll">
          <table className={`swcd-table swcd-${currentMode}`}>
            <caption className="swcd-sr">
              {`${beforeLabel} 与 ${afterLabel} 的代码差异，共 ${blocks.length} 处`}
            </caption>
            <thead>
              {currentMode === 'split' ? (
                <>
                  <tr className="swcd-side-heads">
                    <th colSpan={3} scope="colgroup" className="swcd-side old">{beforeLabel}</th>
                    <th colSpan={3} scope="colgroup" className="swcd-side new">{afterLabel}</th>
                  </tr>
                  <tr className="swcd-col-head">
                    <th scope="col">旧行号</th>
                    <th scope="col" aria-label="旧标记" />
                    <th scope="col">修改前</th>
                    <th scope="col">新行号</th>
                    <th scope="col" aria-label="新标记" />
                    <th scope="col">修改后</th>
                  </tr>
                </>
              ) : (
                <tr className="swcd-col-head">
                  <th scope="col">旧行号</th>
                  <th scope="col">新行号</th>
                  <th scope="col" aria-label="标记" />
                  <th scope="col">{`内容（${afterLabel}）`}</th>
                </tr>
              )}
            </thead>
            {renderBody()}
          </table>
        </div>

        <p id={hintId} className="swcd-hint">
          聚焦本区域后按 N 跳到下一处、P 跳到上一处；Tab 可逐个聚焦差异块与展开按钮，长行在代码区内横向滚动。
        </p>
      </div>
    </div>
  )
}

export default function Demo() {
  const [collapse, setCollapse] = useState(true)
  return (
    <main className="swan-code-diff swcd-demo">
      <div className="swcd-demo-bar">
        <span className="swcd-demo-title">示例 · 站点配置变更</span>
        <button
          type="button"
          className="swcd-chip"
          aria-pressed={collapse}
          onClick={() => setCollapse(value => !value)}
        >
          折叠未修改内容
        </button>
      </div>
      <div className="swcd-demo-stage">
        <CodeDiff
          before={DEMO_BEFORE}
          after={DEMO_AFTER}
          beforeLabel="修改前 · site.config.ts"
          afterLabel="修改后 · site.config.ts"
          collapseUnchanged={collapse}
        />
      </div>
    </main>
  )
}
