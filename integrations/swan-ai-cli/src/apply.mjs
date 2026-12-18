import { randomUUID } from 'node:crypto'
import {
  chmod, lstat, mkdir, open, realpath, rename, rm,
} from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { CliError, CLI_VERSION, cleanText } from './core.mjs'
import { attributionFor } from './prompt.mjs'

export const APPLY_LIMITS = Object.freeze({
  files: 64,
  fileBytes: 512 * 1024,
  totalSourceBytes: 2 * 1024 * 1024,
})

const MANIFEST_PATH = 'swan-ui.attribution.json'
const RESERVED = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i

export function validateRelativePath(raw) {
  if (typeof raw !== 'string' || !raw || raw.length > 1024) {
    throw new CliError('UNSAFE_PATH', 'A source file path is empty or exceeds 1024 characters.', 5)
  }
  if (/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(raw) || raw.includes('\\')) {
    throw new CliError('UNSAFE_PATH', `Unsafe source path: ${cleanText(raw, 120)}`, 5)
  }
  if (raw.startsWith('/') || /^[A-Za-z]:/.test(raw)) {
    throw new CliError('UNSAFE_PATH', `Absolute source path is not allowed: ${cleanText(raw, 120)}`, 5)
  }
  const segments = raw.split('/')
  for (const segment of segments) {
    if (!segment || segment === '.' || segment === '..' || /[<>:"|?*]/.test(segment)
      || /[. ]$/.test(segment) || RESERVED.test(segment) || /^\s|\s$/.test(segment)) {
      throw new CliError('UNSAFE_PATH', `Unsafe source path segment in: ${cleanText(raw, 120)}`, 5)
    }
    if (segment.toLowerCase() === '.git') {
      throw new CliError('UNSAFE_PATH', 'Writing inside .git is not allowed.', 5)
    }
  }
  return segments.join('/')
}

function within(root, candidate) {
  const rel = relative(root, candidate)
  return rel === '' || (!rel.startsWith('..' + sep) && rel !== '..' && !isAbsolute(rel))
}

async function resolveTargetRoot(input) {
  const abs = resolve(input)
  try {
    const info = await lstat(abs)
    if (info.isSymbolicLink()) throw new CliError('UNSAFE_PATH', 'Target directory must not be a symbolic link.', 5)
    if (!info.isDirectory()) throw new CliError('INVALID_TARGET', 'Target path is not a directory.', 2)
    return { abs, real: await realpath(abs), exists: true }
  } catch (error) {
    if (error instanceof CliError) throw error
    if (error.code !== 'ENOENT') throw new CliError('INVALID_TARGET', 'Target directory could not be inspected.', 2)
  }
  let current = dirname(abs)
  while (true) {
    try {
      const info = await lstat(current)
      if (!info.isDirectory()) throw new CliError('INVALID_TARGET', 'A parent of the target is not a directory.', 2)
      if (info.isSymbolicLink()) throw new CliError('UNSAFE_PATH', 'Target parent chain must not be a symbolic link.', 5)
      const realParent = await realpath(current)
      const tail = relative(current, abs).split(sep)
      if (tail.some(part => !part || part === '..')) throw new CliError('INVALID_TARGET', 'Invalid target path.', 2)
      return { abs, real: join(realParent, ...tail), exists: false }
    } catch (error) {
      if (error instanceof CliError) throw error
      if (error.code === 'ENOENT') {
        const next = dirname(current)
        if (next === current) throw new CliError('INVALID_TARGET', 'Target parent does not exist.', 2)
        current = next
        continue
      }
      throw new CliError('INVALID_TARGET', 'Target directory could not be inspected.', 2)
    }
  }
}

async function inspectParentChain(rootReal, segments) {
  let cursor = rootReal
  for (const part of segments.slice(0, -1)) {
    cursor = join(cursor, part)
    try {
      const info = await lstat(cursor)
      if (info.isSymbolicLink()) throw new CliError('UNSAFE_PATH', 'A destination directory is a symbolic link.', 5)
      if (!info.isDirectory()) throw new CliError('UNSAFE_PATH', 'A destination parent is not a directory.', 5)
    } catch (error) {
      if (error instanceof CliError) throw error
      if (error.code === 'ENOENT') break
      throw new CliError('WRITE_FAILED', 'Destination parent could not be inspected.', 5)
    }
  }
}

async function existsFileOrConflict(rootReal, segments, force) {
  const dest = join(rootReal, ...segments)
  if (!within(rootReal, dest)) throw new CliError('UNSAFE_PATH', 'Destination escapes the target directory.', 5)
  await inspectParentChain(rootReal, segments)
  try {
    const info = await lstat(dest)
    if (info.isSymbolicLink()) throw new CliError('UNSAFE_PATH', 'Destination file is a symbolic link.', 5)
    if (info.isDirectory()) throw new CliError('WRITE_CONFLICT', `Destination is a directory: ${segments.join('/')}`, 5)
    if (!force) {
      throw new CliError('WRITE_CONFLICT', `Destination exists: ${segments.join('/')} (use --force to replace it).`, 5)
    }
    return { dest, exists: true, action: 'replace' }
  } catch (error) {
    if (error instanceof CliError) throw error
    if (error.code === 'ENOENT') return { dest, exists: false, action: 'create' }
    throw new CliError('WRITE_FAILED', 'Destination could not be inspected.', 5)
  }
}

function manifestText(item) {
  const attribution = attributionFor(item)
  return JSON.stringify({
    schema: 'swan-ai-source-manifest/1',
    generatedBy: `swan-ai-cli/${CLI_VERSION}`,
    catalogue: 'Swan UI',
    resource: {
      ...attribution.resource,
      source: item.source,
      path: cleanText(item.path, 1000) || undefined,
      project: cleanText(item.project, 240) || undefined,
      originalAuthor: cleanText(item.originalAuthor, 400) || undefined,
      changes: cleanText(item.changes, 2000) || undefined,
    },
    upstream: attribution.upstream || null,
    upstreamNotice: attribution.upstream
      ? undefined
      : 'If these files include Liquid Glass UI code, retain Liquid Glass UI · Bilal Abdullah Gürşen · MIT · https://github.com/bilalgursen/liquid-glass.',
    files: [...item.files],
  }, null, 2) + '\n'
}

export async function fetchApplyFiles(client, item, locale) {
  if (client.settings?.offline) {
    throw new CliError('SOURCE_OFFLINE', 'Source files are not cached. Run once online before applying offline.', 4)
  }
  const contents = new Map()
  let total = 0
  let cursor = 0
  async function worker() {
    while (cursor < item.files.length) {
      const index = cursor++
      const name = item.files[index]
      const content = await client.file(item.id, locale, name, item.fileSha256?.[index])
      const bytes = Buffer.byteLength(content, 'utf8')
      if (bytes > APPLY_LIMITS.fileBytes) {
        throw new CliError('LIMIT_EXCEEDED', `Source file exceeds ${APPLY_LIMITS.fileBytes} bytes: ${name}`, 5)
      }
      total += bytes
      if (total > APPLY_LIMITS.totalSourceBytes) {
        throw new CliError('LIMIT_EXCEEDED', `Source export exceeds ${APPLY_LIMITS.totalSourceBytes} bytes.`, 5)
      }
      contents.set(name, content)
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, item.files.length) }, () => worker()))
  return { contents, total }
}

async function ensureDirectories(rootReal, segments) {
  let cursor = rootReal
  for (const part of segments.slice(0, -1)) {
    cursor = join(cursor, part)
    try {
      const info = await lstat(cursor)
      if (info.isSymbolicLink()) throw new CliError('UNSAFE_PATH', 'A destination directory is a symbolic link.', 5)
      if (!info.isDirectory()) throw new CliError('UNSAFE_PATH', 'A destination parent is not a directory.', 5)
    } catch (error) {
      if (error instanceof CliError) throw error
      if (error.code !== 'ENOENT') throw new CliError('WRITE_FAILED', 'Destination directory could not be created.', 5)
      await mkdir(cursor)
      const created = await lstat(cursor)
      if (created.isSymbolicLink() || !created.isDirectory()) {
        throw new CliError('UNSAFE_PATH', 'Destination directory changed unexpectedly.', 5)
      }
    }
  }
}

async function commitFiles(root, entries, force) {
  const created = []
  const temps = []
  try {
    for (const entry of entries) {
      if (!within(root.real, entry.dest)) throw new CliError('UNSAFE_PATH', 'Destination escapes target root.', 5)
      const checked = await existsFileOrConflict(root.real, entry.segments, force)
      const temp = join(dirname(entry.dest), `.swan-ai-${process.pid}-${randomUUID()}.tmp`)
      const handle = await open(temp, 'wx', 0o666)
      temps.push(temp)
      try {
        await handle.writeFile(entry.content, 'utf8')
        await handle.sync()
      } finally {
        await handle.close()
      }
      let backup
      if (checked.exists) {
        backup = join(dirname(entry.dest), `.swan-ai-${process.pid}-${randomUUID()}.bak`)
        await rename(entry.dest, backup)
      }
      try {
        await rename(temp, entry.dest)
        temps.splice(temps.indexOf(temp), 1)
      } catch (error) {
        if (backup) await rename(backup, entry.dest).catch(() => {})
        throw error
      }
      created.push({ dest: entry.dest, backup })
    }
  } catch (error) {
    for (const item of created.reverse()) {
      await rm(item.dest, { force: true }).catch(() => {})
      if (item.backup) await rename(item.backup, item.dest).catch(() => {})
    }
    for (const temp of temps) await rm(temp, { force: true }).catch(() => {})
    if (error instanceof CliError) throw error
    throw new CliError('WRITE_FAILED', 'Source export failed and committed files were rolled back.', 5)
  }
  for (const item of created) {
    if (item.backup) await rm(item.backup, { force: true }).catch(() => {})
  }
  for (const entry of entries) await chmod(entry.dest, 0o644).catch(() => {})
}

export async function applyResource({
  client, item, locale = 'zh', targetDir, write = false, force = false, onPlan,
}) {
  if (!targetDir) throw new CliError('MISSING_TARGET', 'apply requires --to <directory>.', 2)
  if (item.sourceAvailable === false) {
    throw new CliError('NO_SOURCE', 'This resource has no exportable source. Use prompt instead.', 3)
  }
  if (item.files.length > APPLY_LIMITS.files) {
    throw new CliError('LIMIT_EXCEEDED', `Resource has more than ${APPLY_LIMITS.files} files.`, 5)
  }
  const root = await resolveTargetRoot(targetDir)
  const seen = new Set()
  const fileEntries = item.files.map(file => {
    const path = validateRelativePath(file)
    const collision = path.toLowerCase()
    if (seen.has(collision)) throw new CliError('UNSAFE_PATH', `Duplicate destination path: ${path}`, 5)
    seen.add(collision)
    return path
  })
  if (seen.has(MANIFEST_PATH.toLowerCase())) {
    throw new CliError('UNSAFE_PATH', `Source path collides with ${MANIFEST_PATH}.`, 5)
  }
  const allPaths = [...fileEntries, MANIFEST_PATH]
  const planned = []
  for (const path of allPaths) {
    const segments = path.split('/')
    const dest = join(root.real, ...segments)
    if (!within(root.real, dest)) throw new CliError('UNSAFE_PATH', 'Destination escapes target root.', 5)
    const state = await existsFileOrConflict(root.real, segments, force)
    planned.push({ path, segments, dest: state.dest, action: state.action, exists: state.exists })
  }
  const fetched = await fetchApplyFiles(client, item, locale)
  // A grant, edition or attribution can change even if every file still has
  // identical bytes. Recheck the live item before planning any local writes.
  if (item.manifestSha256) {
    const latest = await client.item(item.id, locale, { manifest: true })
    if (!isDeepStrictEqual(latest, item)) {
      throw new CliError('SOURCE_CHANGED', 'Source changed during export. Refresh the item and retry.', 3)
    }
  }
  const manifest = manifestText(item)
  const entries = planned.map(entry => ({
    ...entry,
    content: entry.path === MANIFEST_PATH ? manifest : fetched.contents.get(entry.path),
  }))
  const plan = {
    id: item.id,
    title: item.title,
    author: item.author || 'unknown',
    license: item.license || 'not specified',
    target: root.abs,
    mode: write ? 'write' : 'dry-run',
    force,
    files: entries.map(entry => ({
      path: entry.path,
      action: entry.action,
      bytes: Buffer.byteLength(entry.content, 'utf8'),
      attribution: entry.path === MANIFEST_PATH,
    })),
    totals: {
      files: entries.length,
      sourceBytes: fetched.total,
      bytes: entries.reduce((sum, entry) => sum + Buffer.byteLength(entry.content, 'utf8'), 0),
    },
    upstream: attributionFor(item).upstream || null,
    note: force ? 'Existing files may be replaced.' : 'Existing files are never overwritten without --force.',
  }
  await onPlan?.(plan)
  if (write) {
    await mkdir(root.abs, { recursive: true })
    const real = await realpath(root.abs)
    if (root.real !== real) {
      throw new CliError('UNSAFE_PATH', 'Target directory changed after planning.', 5)
    }
    for (const entry of entries) {
      await ensureDirectories(real, entry.segments)
      const adjusted = join(real, ...entry.segments)
      if (!within(real, adjusted)) throw new CliError('UNSAFE_PATH', 'Destination escapes target root.', 5)
      entry.dest = adjusted
    }
    await commitFiles({ ...root, real }, entries, force)
  }
  return { plan, written: write }
}
