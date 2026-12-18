import {
  useEffect, useId, useLayoutEffect, useMemo, useRef, useState,
  type KeyboardEvent,
} from 'react'
import {
  collectFolderIds, filterTree, findEntryById, findNodeById, flattenVisible, siblingFolderIds,
  type FileNode, type FlatNode,
} from './tree'
import './style.css'

export type { FileNode } from './tree'

export type FileTreeProps = {
  nodes: readonly FileNode[]
  selectedId?: string | null
  defaultSelectedId?: string | null
  onSelect?: (id: string, node: FileNode) => void
  expandedIds?: readonly string[]
  defaultExpandedIds?: readonly string[]
  onExpandedChange?: (ids: string[]) => void
  query?: string
  onQueryChange?: (query: string) => void
  showSearch?: boolean
  showPreview?: boolean
  disabled?: boolean
  label?: string
}

function FolderIcon({ open }: { open: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {open ? (
        <path d="M3 7a2 2 0 0 1 2-2h4.2l2 2H19a2 2 0 0 1 2 2v1H5.5L3 18V7Zm0 11 2.4-7h16.1l-2.1 7H3Z" />
      ) : (
        <path d="M3 7a2 2 0 0 1 2-2h4.2l2 2H19a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" />
      )}
    </svg>
  )
}

function FileIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Z" />
      <path d="M14 3v5h5" />
    </svg>
  )
}

function ChevronIcon({ open }: { open: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={open ? 'ft-chev is-open' : 'ft-chev'}>
      <path d="m9 6 6 6-6 6" />
    </svg>
  )
}

export function FileTree({
  nodes,
  selectedId,
  defaultSelectedId = null,
  onSelect,
  expandedIds,
  defaultExpandedIds = [],
  onExpandedChange,
  query,
  onQueryChange,
  showSearch = true,
  showPreview = true,
  disabled = false,
  label = '交互式文件树',
}: FileTreeProps) {
  const titleId = useId()
  const searchId = useId()
  const statusId = useId()

  const controlledSelected = selectedId !== undefined
  const [innerSelected, setInnerSelected] = useState<string | null>(defaultSelectedId)
  const activeSelectedId = controlledSelected ? selectedId : innerSelected

  const controlledExpanded = expandedIds !== undefined
  const [innerExpanded, setInnerExpanded] = useState<readonly string[]>(defaultExpandedIds)
  const currentExpanded = controlledExpanded ? expandedIds : innerExpanded

  const controlledQuery = query !== undefined
  const [innerQuery, setInnerQuery] = useState('')
  const activeQuery = controlledQuery ? query : innerQuery

  const [focusedId, setFocusedId] = useState<string | null>(defaultSelectedId)
  const [filterCollapsed, setFilterCollapsed] = useState<ReadonlySet<string>>(() => new Set())
  const itemRefs = useRef(new Map<string, HTMLButtonElement>())
  const searchInputRef = useRef<HTMLInputElement>(null)
  const expandAllBtnRef = useRef<HTMLButtonElement>(null)
  const treePaneRef = useRef<HTMLDivElement>(null)
  const pendingFocus = useRef<'first' | { rows: readonly FlatNode[]; index: number } | null>(null)

  const allFolders = useMemo(() => collectFolderIds(nodes), [nodes])
  const filtered = useMemo(() => filterTree(nodes, activeQuery), [nodes, activeQuery])

  useEffect(() => {
    setFilterCollapsed(new Set())
  }, [activeQuery])

  const effectiveExpandedSet = useMemo(() => {
    const set = new Set<string>()
    for (const id of currentExpanded) {
      if (allFolders.has(id)) set.add(id)
    }
    if (activeQuery.trim()) {
      for (const id of filtered.autoExpandIds) {
        if (allFolders.has(id) && !filterCollapsed.has(id)) set.add(id)
      }
    }
    return set
  }, [currentExpanded, activeQuery, filtered.autoExpandIds, filterCollapsed, allFolders])

  const visibleItems = useMemo(
    () => flattenVisible(filtered.nodes, effectiveExpandedSet),
    [filtered.nodes, effectiveExpandedSet],
  )

  const tabStopId = useMemo(() => {
    if (focusedId && visibleItems.some(item => item.node.id === focusedId)) return focusedId
    if (activeSelectedId && visibleItems.some(item => item.node.id === activeSelectedId)) return activeSelectedId
    return visibleItems[0]?.node.id ?? null
  }, [focusedId, activeSelectedId, visibleItems])

  useLayoutEffect(() => {
    const pending = pendingFocus.current
    pendingFocus.current = null
    const pane = treePaneRef.current
    if (!pending || disabled || !pane) return
    const { activeElement, body } = pane.ownerDocument
    if (activeElement && activeElement !== body) return

    if (pending !== 'first') {
      // Inline refs also detach on ordinary renders. Only replace a row that disappeared.
      const { rows, index } = pending
      if (itemRefs.current.has(rows[index].node.id)) return
      let parent = rows[index].parentId
      for (let i = index - 1; parent && i >= 0; i--) {
        if (rows[i].node.id !== parent) continue
        if (itemRefs.current.has(parent)) return focusItem(parent)
        parent = rows[i].parentId
      }
    }
    const target = pending === 'first' ? visibleItems[0]?.node.id : tabStopId
    if (target) focusItem(target)
    else {
      const fallback = searchInputRef.current ?? pane.querySelector('button') ?? pane.querySelector<HTMLElement>('.ft-empty')
      fallback?.focus()
    }
  })

  // Always resolve path and metadata from the original tree so filtering or collapsing never loses context.
  const selectedEntry = useMemo(
    () => findEntryById(nodes, activeSelectedId),
    [nodes, activeSelectedId],
  )

  function updateExpanded(nextSet: ReadonlySet<string>) {
    if (disabled) return
    const list = [...nextSet].filter(id => allFolders.has(id))
    if (!controlledExpanded) setInnerExpanded(list)
    onExpandedChange?.(list)
  }

  function expandIds(ids: Iterable<string>) {
    if (disabled) return
    const next = new Set(effectiveExpandedSet)
    const collapsed = new Set(filterCollapsed)
    for (const id of ids) {
      if (!allFolders.has(id)) continue
      next.add(id)
      collapsed.delete(id)
    }
    if (activeQuery.trim()) setFilterCollapsed(collapsed)
    updateExpanded(next)
  }

  function collapseIds(ids: Iterable<string>) {
    if (disabled) return
    const next = new Set(effectiveExpandedSet)
    const collapsed = new Set(filterCollapsed)
    for (const id of ids) {
      next.delete(id)
      if (activeQuery.trim()) collapsed.add(id)
    }
    if (activeQuery.trim()) setFilterCollapsed(collapsed)
    updateExpanded(next)
  }

  function updateQuery(next: string) {
    if (disabled) return
    if (!controlledQuery) setInnerQuery(next)
    onQueryChange?.(next)
  }

  function clearSearchAndFocus() {
    if (disabled) return
    if (!searchInputRef.current) pendingFocus.current = 'first'
    updateQuery('')
    searchInputRef.current?.focus()
  }

  function chooseNode(item: FlatNode, toggleFolder = true) {
    if (disabled) return
    setFocusedId(item.node.id)
    if (!controlledSelected) setInnerSelected(item.node.id)
    const originalNode = findNodeById(nodes, item.node.id) ?? item.node
    onSelect?.(item.node.id, originalNode)
    if (toggleFolder && item.hasChildren) {
      if (effectiveExpandedSet.has(item.node.id)) collapseIds([item.node.id])
      else expandIds([item.node.id])
    }
  }

  // A wide tree row can intersect the viewport even when its label is entirely off screen.
  function revealItem(button: HTMLButtonElement) {
    const pane = treePaneRef.current
    if (!pane || pane.scrollWidth <= pane.clientWidth) return
    const caret = button.querySelector<HTMLElement>('.ft-caret')
    const name = button.querySelector<HTMLElement>('.ft-name')
    if (!caret || !name) return

    // Keep the disclosure and name together. For an oversized name, show its beginning.
    const start = caret.offsetLeft
    const end = name.offsetLeft + name.offsetWidth
    if (pane.scrollLeft > start || end > pane.scrollLeft + pane.clientWidth) {
      pane.scrollLeft = Math.max(0, Math.min(start, end - pane.clientWidth))
    }
  }

  function focusItem(id: string | null) {
    const button = id ? itemRefs.current.get(id) : undefined
    if (!button) return
    if (button.ownerDocument.activeElement === button) revealItem(button)
    else button.focus()
  }

  function onItemKeyDown(event: KeyboardEvent<HTMLButtonElement>, item: FlatNode, index: number) {
    if (disabled || event.altKey || event.metaKey || event.ctrlKey || event.nativeEvent.isComposing) return

    if (event.key === 'ArrowDown') {
      event.preventDefault()
      const next = visibleItems[index + 1]
      if (next) focusItem(next.node.id)
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      const prev = visibleItems[index - 1]
      if (prev) focusItem(prev.node.id)
      return
    }
    if (event.key === 'Home') {
      event.preventDefault()
      focusItem(visibleItems[0]?.node.id ?? null)
      if (treePaneRef.current) treePaneRef.current.scrollLeft = 0
      return
    }
    if (event.key === 'End') {
      event.preventDefault()
      focusItem(visibleItems[visibleItems.length - 1]?.node.id ?? null)
      return
    }
    if (event.key === 'ArrowRight') {
      event.preventDefault()
      if (!item.hasChildren) return
      if (!effectiveExpandedSet.has(item.node.id)) {
        expandIds([item.node.id])
      } else {
        const firstChild = visibleItems[index + 1]
        if (firstChild && firstChild.parentId === item.node.id) focusItem(firstChild.node.id)
      }
      return
    }
    if (event.key === 'ArrowLeft') {
      event.preventDefault()
      if (item.hasChildren && effectiveExpandedSet.has(item.node.id)) {
        collapseIds([item.node.id])
      } else if (item.parentId) {
        focusItem(item.parentId)
      }
      return
    }
    if (event.key === '*') {
      event.preventDefault()
      const siblings = siblingFolderIds(filtered.nodes, item.node.id)
      if (siblings.length) expandIds(siblings)
    }
  }

  const expandedFolderCount = [...allFolders].filter(id => effectiveExpandedSet.has(id)).length
  const statusSummary = disabled
    ? '文件树当前已禁用'
    : activeQuery.trim()
      ? `匹配 ${filtered.count} 项，当前显示 ${visibleItems.length} 个可见节点`
      : `共显示 ${visibleItems.length} 项，已展开 ${expandedFolderCount} 个目录`

  return (
    <section
      className="swan-file-tree"
      data-disabled={disabled ? 'true' : undefined}
      aria-labelledby={titleId}
      dir="ltr"
    >
      <header className="ft-head">
        <div className="ft-head-title">
          <strong id={titleId}>{label}</strong>
          <span id={statusId} className="ft-status" aria-live="polite">
            {statusSummary}
          </span>
        </div>

        <div className="ft-toolbar">
          <button
            ref={expandAllBtnRef}
            type="button"
            className="ft-tool-btn"
            disabled={disabled || allFolders.size === 0}
            onClick={() => expandIds(allFolders)}
          >
            全部展开
          </button>
          <button
            type="button"
            className="ft-tool-btn"
            disabled={disabled || effectiveExpandedSet.size === 0}
            onClick={() => {
              collapseIds(effectiveExpandedSet)
              if (expandAllBtnRef.current && !expandAllBtnRef.current.disabled) {
                expandAllBtnRef.current.focus()
              }
            }}
          >
            全部折叠
          </button>
        </div>
      </header>

      {showSearch && (
        <div className="ft-search-row">
          <label className="ft-sr" htmlFor={searchId}>
            筛选文件或目录
          </label>
          <input
            ref={searchInputRef}
            id={searchId}
            type="search"
            className="ft-search"
            value={activeQuery}
            disabled={disabled}
            placeholder="按文件名、语言或说明筛选..."
            onChange={event => updateQuery(event.currentTarget.value)}
          />
          {activeQuery && (
            <button
              type="button"
              className="ft-clear-search"
              aria-label="清空筛选"
              disabled={disabled}
              onClick={clearSearchAndFocus}
            >
              清空
            </button>
          )}
        </div>
      )}

      <div className={showPreview ? 'ft-body has-preview' : 'ft-body'}>
        <div ref={treePaneRef} className="ft-tree-pane">
          {visibleItems.length === 0 ? (
            <div className="ft-empty" role="status" tabIndex={-1}>
              <p>{nodes.length === 0 ? '暂无目录内容' : '未找到匹配的文件或目录'}</p>
              {activeQuery && (
                <button
                  type="button"
                  className="ft-tool-btn"
                  disabled={disabled}
                  onClick={clearSearchAndFocus}
                >
                  重置筛选
                </button>
              )}
            </div>
          ) : (
            <div
              className="ft-tree"
              role="tree"
              aria-labelledby={titleId}
              aria-describedby={statusId}
              aria-disabled={disabled || undefined}
            >
              {visibleItems.map((item, idx) => {
                const { node } = item
                const expanded = item.hasChildren ? effectiveExpandedSet.has(node.id) : false
                const selected = activeSelectedId === node.id
                const tabIndex = !disabled && node.id === tabStopId ? 0 : -1
                return (
                  <button
                    key={node.id}
                    ref={el => {
                      if (el) {
                        itemRefs.current.set(node.id, el)
                      } else {
                        const row = itemRefs.current.get(node.id)
                        if (row && row.ownerDocument.activeElement === row) {
                          pendingFocus.current = { rows: visibleItems, index: idx }
                        }
                        itemRefs.current.delete(node.id)
                      }
                    }}
                    type="button"
                    role="treeitem"
                    className={selected ? 'ft-item is-selected' : 'ft-item'}
                    style={{ paddingInlineStart: `${10 + Math.min(item.depth, 6) * 12 + Math.max(0, item.depth - 6) * 6}px` }}
                    tabIndex={tabIndex}
                    disabled={disabled}
                    aria-level={item.depth + 1}
                    aria-setsize={item.setSize}
                    aria-posinset={item.posInSet}
                    aria-selected={selected}
                    aria-expanded={item.hasChildren ? expanded : undefined}
                    onFocus={event => {
                      setFocusedId(node.id)
                      if (event.currentTarget.matches(':focus-visible')) revealItem(event.currentTarget)
                    }}
                    onClick={() => chooseNode(item, true)}
                    onKeyDown={event => onItemKeyDown(event, item, idx)}
                  >
                    <span className="ft-caret">
                      {item.hasChildren ? <ChevronIcon open={expanded} /> : <span className="ft-dot" aria-hidden="true" />}
                    </span>
                    <span className="ft-icon">
                      {node.kind === 'folder' ? <FolderIcon open={expanded} /> : <FileIcon />}
                    </span>
                    <span className="ft-name">{node.name}</span>
                    {node.language && <span className="ft-lang">{node.language}</span>}
                  </button>
                )
              })}
            </div>
          )}
        </div>

        {showPreview && (
          <aside className="ft-preview" aria-label="文件摘要预览">
            {selectedEntry ? (
              <>
                <div className="ft-preview-head">
                  <div className="ft-crumbs" title={selectedEntry.path.join(' / ')}>
                    {selectedEntry.path.join(' / ')}
                  </div>
                  <div className="ft-meta-row">
                    <span className="ft-meta-chip">
                      {selectedEntry.node.kind === 'folder' ? '目录' : (selectedEntry.node.language ?? '文件')}
                    </span>
                    {selectedEntry.node.size && <span className="ft-meta-size">{selectedEntry.node.size}</span>}
                  </div>
                </div>
                {selectedEntry.node.summary && <p className="ft-preview-summary">{selectedEntry.node.summary}</p>}
                {selectedEntry.node.snippet ? (
                  <pre className="ft-snippet">
                    <code>{selectedEntry.node.snippet}</code>
                  </pre>
                ) : (
                  <div className="ft-preview-note">
                    {selectedEntry.node.kind === 'folder'
                      ? selectedEntry.node.children?.length
                        ? `包含 ${selectedEntry.node.children.length} 个子项，按右方向键或点击可展开。`
                        : '该目录当前为空，暂无子项。'
                      : '该文件暂无代码片段预览。'}
                  </div>
                )}
              </>
            ) : (
              <div className="ft-preview-note">选择一个文件或目录即可查看说明与代码片段。</div>
            )}
          </aside>
        )}
      </div>
    </section>
  )
}

const DEMO_NODES: readonly FileNode[] = [
  {
    id: 'src',
    name: 'src',
    kind: 'folder',
    summary: '组件源码与样式目录',
    children: [
      {
        id: 'src-index',
        name: 'index.tsx',
        kind: 'file',
        language: 'TSX',
        size: '4.2 KB',
        summary: '导出核心组件、Props 类型以及无参 Demo 示例。',
        snippet: `export function FileTree({ nodes, onSelect }: FileTreeProps) {\n  return <div role="tree">{/* WAI-ARIA TreeView */}</div>\n}`,
      },
      {
        id: 'src-tree',
        name: 'tree.ts',
        kind: 'file',
        language: 'TS',
        size: '2.6 KB',
        summary: '纯函数处理树形过滤、扁平可见队列和兄弟目录查找。',
        snippet: `export function flattenVisible(nodes: readonly FileNode[], expanded: ReadonlySet<string>) {\n  // 按可见顺序生成键盘导航队列\n}`,
      },
      {
        id: 'src-style',
        name: 'style.css',
        kind: 'file',
        language: 'CSS',
        size: '3.1 KB',
        summary: '组件级隔离样式，适配 320px 窄屏、深色模式及 44px 触控热区。',
        snippet: `.swan-file-tree .ft-item {\n  min-height: 44px;\n  display: flex;\n  align-items: center;\n}`,
      },
    ],
  },
  {
    id: 'docs',
    name: 'docs',
    kind: 'folder',
    summary: '设计与验收文档',
    children: [
      {
        id: 'docs-a11y',
        name: 'accessibility.md',
        kind: 'file',
        language: 'MD',
        size: '1.8 KB',
        summary: '记录树形控件漫游焦点、方向键与高对比度核对项。',
        snippet: `# 无障碍清单\n\n- ArrowRight：展开目录或进入首子节点\n- ArrowLeft：折叠目录或返回父节点`,
      },
      {
        id: 'docs-tokens',
        name: 'theme-tokens.json',
        kind: 'file',
        language: 'JSON',
        size: '640 B',
        summary: '浅色与深色两套对比度验证色值。',
        snippet: `{\n  "accent": "#0d6e5b",\n  "darkHover": "#203344"\n}`,
      },
    ],
  },
  {
    id: 'assets',
    name: 'assets',
    kind: 'folder',
    summary: '静态资源占位目录（空目录）',
    children: [],
  },
  {
    id: 'pkg',
    name: 'component.json',
    kind: 'file',
    language: 'JSON',
    size: '412 B',
    summary: '声明组件 slug、分类、标签与 MIT 许可信息。',
    snippet: `{\n  "slug": "file-tree",\n  "name": "FileTree",\n  "license": "MIT"\n}`,
  },
  {
    id: 'readme',
    name: 'README.md',
    kind: 'file',
    language: 'MD',
    size: '1.9 KB',
    summary: '组件用法、Props 表及键盘操作复验步骤。',
    snippet: `# File Tree · 交互式文件树\n\n支持键盘树形导航与目录搜索。`,
  },
]

export default function Demo() {
  const [selectedId, setSelectedId] = useState<string | null>('src-index')
  const [expandedIds, setExpandedIds] = useState<readonly string[]>(['src'])
  const [query, setQuery] = useState('')
  const [disabled, setDisabled] = useState(false)

  function resetDemo() {
    setSelectedId('src-index')
    setExpandedIds(['src'])
    setQuery('')
    setDisabled(false)
  }

  return (
    <div className="swan-file-tree-demo">
      <div className="ft-demo-shell">
        <FileTree
          nodes={DEMO_NODES}
          selectedId={selectedId}
          onSelect={id => setSelectedId(id)}
          expandedIds={expandedIds}
          onExpandedChange={setExpandedIds}
          query={query}
          onQueryChange={setQuery}
          disabled={disabled}
          label="工程目录浏览器"
        />

        <div className="ft-demo-bar" role="group" aria-label="示例操作">
          <button type="button" aria-pressed={disabled} onClick={() => setDisabled(v => !v)}>
            {disabled ? '恢复交互' : '禁用文件树'}
          </button>
          <button type="button" onClick={resetDemo}>
            重置示例状态
          </button>
        </div>
      </div>
    </div>
  )
}
