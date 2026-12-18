export type FileNode = {
  id: string
  name: string
  kind: 'file' | 'folder'
  size?: string
  language?: string
  summary?: string
  snippet?: string
  children?: readonly FileNode[]
}

export type FlatNode = {
  node: FileNode
  depth: number
  parentId: string | null
  path: readonly string[]
  posInSet: number
  setSize: number
  hasChildren: boolean
}

export type TreeEntry = {
  node: FileNode
  path: readonly string[]
}

export function isExpandableFolder(node: FileNode): boolean {
  return node.kind === 'folder' && Boolean(node.children?.length)
}

export function collectFolderIds(nodes: readonly FileNode[], out = new Set<string>()): Set<string> {
  for (const node of nodes) {
    if (isExpandableFolder(node)) {
      out.add(node.id)
      if (node.children?.length) collectFolderIds(node.children, out)
    }
  }
  return out
}

export function findNodeById(nodes: readonly FileNode[], id: string | null | undefined): FileNode | null {
  return findEntryById(nodes, id)?.node ?? null
}

export function findEntryById(
  nodes: readonly FileNode[],
  id: string | null | undefined,
  parentPath: readonly string[] = [],
): TreeEntry | null {
  if (!id) return null
  for (const node of nodes) {
    const path = [...parentPath, node.name]
    if (node.id === id) return { node, path }
    if (node.children?.length) {
      const hit = findEntryById(node.children, id, path)
      if (hit) return hit
    }
  }
  return null
}

export function filterTree(
  nodes: readonly FileNode[],
  rawQuery: string,
): { nodes: FileNode[]; autoExpandIds: Set<string>; count: number } {
  const query = rawQuery.trim().toLowerCase()
  const autoExpandIds = new Set<string>()
  let count = 0

  function walk(list: readonly FileNode[]): FileNode[] {
    const result: FileNode[] = []
    for (const node of list) {
      const selfMatches = !query || (
        node.name.toLowerCase().includes(query) ||
        (node.summary?.toLowerCase().includes(query) ?? false) ||
        (node.language?.toLowerCase().includes(query) ?? false)
      )
      const filteredChildren = node.children?.length ? walk(node.children) : []
      if (node.kind === 'folder') {
        if (selfMatches || filteredChildren.length > 0) {
          if (query && filteredChildren.length > 0) autoExpandIds.add(node.id)
          if (selfMatches) count += 1
          result.push({
            ...node,
            children: filteredChildren.length > 0 ? filteredChildren : (selfMatches ? node.children : []),
          })
        }
      } else if (selfMatches) {
        count += 1
        result.push(node)
      }
    }
    return result
  }

  return { nodes: walk(nodes), autoExpandIds, count }
}

export function flattenVisible(
  nodes: readonly FileNode[],
  expandedIds: ReadonlySet<string>,
  depth = 0,
  parentId: string | null = null,
  parentPath: readonly string[] = [],
): FlatNode[] {
  const items: FlatNode[] = []
  const setSize = nodes.length

  nodes.forEach((node, index) => {
    const path = [...parentPath, node.name]
    const hasChildren = isExpandableFolder(node)
    items.push({
      node,
      depth,
      parentId,
      path,
      posInSet: index + 1,
      setSize,
      hasChildren,
    })
    if (hasChildren && expandedIds.has(node.id) && node.children) {
      items.push(...flattenVisible(node.children, expandedIds, depth + 1, node.id, path))
    }
  })

  return items
}

export function siblingFolderIds(nodes: readonly FileNode[], targetId: string): string[] {
  for (const node of nodes) {
    if (node.id === targetId) {
      return nodes.filter(isExpandableFolder).map(item => item.id)
    }
    if (node.children?.length) {
      const hit = siblingFolderIds(node.children, targetId)
      if (hit.length) return hit
    }
  }
  return []
}
