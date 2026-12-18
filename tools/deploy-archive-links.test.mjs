import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, posix } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const repoRoot = fileURLToPath(new URL('..', import.meta.url))

// Inline Markdown links and images, reference definitions, and HTML link/image attributes.
const inlineLink = /\]\(\s*(?:<([^<>\n]+)>|((?:\\.|[^\\\s()]|\((?:\\.|[^\\()])*\))+))(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)/g
const refDefinition = /^ {0,3}\[[^\]\n]+\]:\s*(?:<([^<>\n]+)>|(\S+))/
const htmlTag = /<(a|img|source)(?=\s|\/?>)(?:[^<>"']|"[^"]*"|'[^']*')*>/gi
const htmlAttribute = /\s([^\s"'<>/=]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+))/g
const linkAttribute = { a: 'href', img: 'src', source: 'srcset' }

function proseLines(text) {
  let fence
  const mask = match => match.replace(/[^\n]/g, ' ')
  const lines = text
    .replace(/<!--[\s\S]*?-->/g, mask)
    .replace(/<(pre|code)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, mask)
    .split(/\r?\n/)
  return lines.map(line => {
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1]
    if (fence) {
      if (marker?.startsWith(fence) && line.trim() === marker) fence = undefined
      return ''
    }
    if (marker) {
      fence = marker
      return ''
    }
    return line.replace(/(`+).*?\1/g, ' ')
  })
}

function buildArchiveIndex(memberNames) {
  const index = new Set(['.'])
  for (const raw of memberNames) {
    const normalized = raw.replace(/\\/g, '/').replace(/\/$/, '')
    if (!normalized) continue
    index.add(normalized)
    for (let dir = posix.dirname(normalized); dir !== '.'; dir = posix.dirname(dir)) {
      index.add(dir)
    }
  }
  return index
}

function findBrokenRelativeLinks(memberPath, text, archiveIndex) {
  const issues = []

  function check(line, url, kind) {
    const target = url.trim().split(/[?#]/, 1)[0]
    if (!target || /^(?:[a-z][\w+.-]*:|\/)/i.test(target)) return
    let relative
    try {
      relative = decodeURIComponent(target)
    } catch {
      issues.push({ file: memberPath, line, kind, target, reason: 'invalid URL encoding' })
      return
    }
    const resolved = posix.join(posix.dirname(memberPath), relative).replace(/\/$/, '')
    if (resolved === '..' || resolved.startsWith('../') || !archiveIndex.has(resolved)) {
      issues.push({ file: memberPath, line, kind, target, resolved, reason: 'missing archive target' })
    }
  }

  const lines = proseLines(text)
  for (const [i, prose] of lines.entries()) {
    for (const [, angle, plain] of prose.matchAll(inlineLink)) {
      check(i + 1, (angle ?? plain).replace(/\\(.)/g, '$1'), 'Markdown')
    }
    const def = refDefinition.exec(prose)
    if (def) {
      check(i + 1, (def[1] ?? def[2]).replace(/\\(.)/g, '$1'), 'Markdown reference')
    }
  }

  const prose = lines.join('\n')
  let offset = 0
  let line = 1
  for (const tag of prose.matchAll(htmlTag)) {
    const name = linkAttribute[tag[1].toLowerCase()]
    for (const attr of tag[0].matchAll(htmlAttribute)) {
      if (attr[1].toLowerCase() !== name) continue
      let url = (attr[2] ?? attr[3] ?? attr[4]).trim().replaceAll('&amp;', '&')
      if (name === 'srcset') {
        if (url.includes(',')) continue
        url = url.replace(/\s+(?:\d+w|\d+(?:\.\d+)?x)$/i, '')
      }
      const position = tag.index + attr.index + 1
      line += prose.slice(offset, position).split('\n').length - 1
      offset = position
      check(line, url, 'HTML ' + name)
    }
  }

  return issues.sort((a, b) => a.line - b.line)
}

function findPython() {
  const candidates = process.env.PYTHON
    ? [process.env.PYTHON]
    : process.platform === 'win32'
      ? ['python', 'python3']
      : ['python3', 'python']
  for (const candidate of candidates) {
    const probe = spawnSync(
      candidate,
      ['-B', '-X', 'utf8', '-c', 'import sys; assert sys.version_info >= (3, 9)'],
      { encoding: 'utf8', windowsHide: true },
    )
    if (!probe.error && probe.status === 0) return candidate
  }
  throw new Error('Python 3.9+ is required to run deploy/pack.py and inspect the release ZIP')
}

function readArchiveMarkdown(python, zipPath, outPath) {
  const inspector = [
    'import json, pathlib, sys, zipfile',
    'with zipfile.ZipFile(sys.argv[1]) as zf:',
    '    names = zf.namelist()',
    '    docs = {n: zf.read(n).decode("utf-8") for n in names if n.lower().endswith(".md")}',
    'pathlib.Path(sys.argv[2]).write_text(json.dumps({"names": names, "docs": docs}, ensure_ascii=False), encoding="utf-8")',
  ].join('\n')
  const result = spawnSync(python, ['-B', '-X', 'utf8', '-c', inspector, zipPath, outPath], {
    encoding: 'utf8',
    windowsHide: true,
  })
  assert.equal(result.status, 0, result.stderr || result.stdout)
  return JSON.parse(readFileSync(outPath, 'utf8'))
}

test('link checker flags missing, escaping, HTML, reference and malformed relative links', () => {
  const index = buildArchiveIndex([
    'LICENSE',
    'deploy/README.md',
    'deploy/创作编辑器.md',
    'deploy/发布包检查.md',
    'integrations/README.md',
  ])
  const sample = [
    'Valid: [guide](README.md#top) [pack](发布包检查.md?v=1) [root](../LICENSE) [dir](../integrations/)',
    'Valid external: [ext](https://example.invalid/a) [abs](/dashboard#new) [hash](#section) [mail](mailto:a@example.invalid)',
    'Ignored: `[broken](../docs/images/editor-import-html.png)` <!-- ![x](../docs/images/editor-import-error.png) -->',
    '```md',
    '![fenced](../docs/images/editor-import-folder.png)',
    '```',
    'Broken link: [src](../components/step-scrubber/src)',
    'Broken image: ![img](../docs/images/editor-import-preview.png)',
    'Broken HTML: <img src="../docs/images/editor-import-html.png">',
    'Broken escape: [out](../../outside.md)',
    'Broken encoding: [bad](bad%zz.md)',
    '[broken-ref]: ../docs/images/editor-import-error.png',
  ].join('\n')

  const issues = findBrokenRelativeLinks('deploy/创作编辑器.md', sample, index)
  assert.equal(issues.length, 6)
  assert.deepEqual(
    issues.map(item => [item.line, item.kind, item.reason]),
    [
      [7, 'Markdown', 'missing archive target'],
      [8, 'Markdown', 'missing archive target'],
      [9, 'HTML src', 'missing archive target'],
      [10, 'Markdown', 'missing archive target'],
      [11, 'Markdown', 'invalid URL encoding'],
      [12, 'Markdown reference', 'missing archive target'],
    ],
  )
})

test('packed deployment archive has zero broken relative Markdown links and clean offline creator handbook', () => {
  const python = findPython()
  const zipPath = join(repoRoot, 'swan-ui-deploy.zip')
  const shaPath = join(repoRoot, 'swan-ui-deploy.zip.sha256')
  const backupDir = mkdtempSync(join(tmpdir(), 'swan-deploy-archive-links-'))
  const hadZip = existsSync(zipPath)
  const hadSha = existsSync(shaPath)

  try {
    if (hadZip) renameSync(zipPath, join(backupDir, 'swan-ui-deploy.zip'))
    if (hadSha) renameSync(shaPath, join(backupDir, 'swan-ui-deploy.zip.sha256'))

    const packed = spawnSync(python, ['-B', '-X', 'utf8', 'deploy/pack.py'], {
      cwd: repoRoot,
      encoding: 'utf8',
      windowsHide: true,
    })
    assert.equal(packed.status, 0, packed.stderr || packed.stdout)
    assert.ok(existsSync(zipPath), 'deploy/pack.py should produce swan-ui-deploy.zip')
    assert.ok(existsSync(shaPath), 'deploy/pack.py should produce swan-ui-deploy.zip.sha256')

    const { names, docs } = readArchiveMarkdown(python, zipPath, join(backupDir, 'archive-md.json'))
    const archiveIndex = buildArchiveIndex(names)
    const mdFiles = Object.keys(docs).sort()
    assert.ok(mdFiles.length >= 30, `expected at least 30 Markdown files in archive, got ${mdFiles.length}`)
    assert.ok(mdFiles.includes('deploy/创作编辑器.md'), 'archive must contain deploy/创作编辑器.md')

    const broken = []
    for (const file of mdFiles) {
      broken.push(...findBrokenRelativeLinks(file, docs[file], archiveIndex))
    }
    assert.deepEqual(broken, [], `broken relative links inside deployment archive:\n${JSON.stringify(broken, null, 2)}`)

    const handbook = docs['deploy/创作编辑器.md']
    assert.ok(!handbook.includes('../docs/images/editor-import-'), 'creator handbook must not reference unpacked screenshots')
    assert.ok(!handbook.includes('../components/step-scrubber/src'), 'creator handbook must not link to unpacked root components')
    assert.ok(handbook.includes('https://<SWAN_DOMAIN>/dashboard#new'), 'creator handbook must document the deployed public URL')
    assert.ok(handbook.includes('node tools/dev.mjs'), 'creator handbook must scope local demo workflow to the full repository')
    assert.ok(handbook.includes('index.tsx') && handbook.includes('style.css'), 'creator handbook must include an offline multi-file example')
  } finally {
    rmSync(zipPath, { force: true })
    rmSync(shaPath, { force: true })
    if (hadZip) renameSync(join(backupDir, 'swan-ui-deploy.zip'), zipPath)
    if (hadSha) renameSync(join(backupDir, 'swan-ui-deploy.zip.sha256'), shaPath)
    rmSync(backupDir, { recursive: true, force: true })
  }

  if (!hadZip) assert.equal(existsSync(zipPath), false, 'test must clean up generated swan-ui-deploy.zip')
  if (!hadSha) assert.equal(existsSync(shaPath), false, 'test must clean up generated swan-ui-deploy.zip.sha256')
})
