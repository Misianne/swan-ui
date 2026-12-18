import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, posix } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const repoRoot = fileURLToPath(new URL('..', import.meta.url))

// Inline Markdown links and images, reference definitions, and HTML link/image attributes.
const inlineLink = /\]\(\s*(?:<([^<>\n]+)>|((?:\\.|[^\\\s()]|\((?:\\.|[^\\()])*\))+))(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)/g
const refDefinition = /^ {0,3}\[[^\]\n]+\]:\s*(?:<([^<>\n]+)>|(\S+))/
const htmlTag = /<(a|img|source)(?=\s|\/?>)(?:[^<>"']|"[^"]*"|'[^']*')*>/gi
const htmlAttribute = /\s([^\s"'<>/=]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+))/g
const linkAttribute = { a: 'href', img: 'src', source: 'srcset' }

const privateSegment = /^(?:\.git|node_modules|\.data|\.tmp(?:[.-].*)?|__pycache__|\.ssh|\.aws|\.gnupg|\.azure|\.kube|\.docker)$/i
const privateFileSuffix = /\.(?:zip|sha256|db|sqlite3?|pem|key|crt|cer|der|p12|pfx|jks|keystore|kdbx|ovpn|ppk|asc|gpg|hmac|snapshot)$/i
const allowedEnvironmentFile = 'deploy/.env.example'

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

function isSafePublicPath(relativePath) {
  if (!relativePath || relativePath.startsWith('/') || relativePath.includes('\\')) return false
  const parts = relativePath.split('/')
  if (parts.some(part => !part || part === '.' || part === '..' || part.includes(':'))) return false
  if (parts.some(part => privateSegment.test(part))) return false
  const normalized = relativePath.toLowerCase()
  const baseName = parts[parts.length - 1].toLowerCase()
  if (normalized !== allowedEnvironmentFile && baseName.startsWith('.env')) return false
  if (privateFileSuffix.test(baseName)) return false
  return true
}

function runGit(args, cwd) {
  const result = spawnSync('git', args, {
    cwd,
    env: {
      ...process.env,
      GIT_OPTIONAL_LOCKS: '0',
      GIT_NO_LAZY_FETCH: '1',
      GIT_NO_REPLACE_OBJECTS: '1',
    },
    maxBuffer: 32 * 1024 * 1024,
    windowsHide: true,
  })
  assert.equal(result.status, 0, result.stderr?.toString('utf8') || `git ${args.join(' ')} failed`)
  return result.stdout.toString('utf8')
}

// Read only Git-tracked public files so untracked secrets, .env, .data, node_modules,
// and developer-owned swan-ui-deploy.zip / .sha256 files are never copied or touched.
function listTrackedPublicFiles(cwd) {
  const tracked = runGit(['ls-files', '-z'], cwd).split('\0').filter(Boolean)
  const ignored = new Set(
    runGit(['ls-files', '-z', '--cached', '--ignored', '--exclude-standard'], cwd).split('\0').filter(Boolean),
  )
  return tracked.filter(rel => !ignored.has(rel) && isSafePublicPath(rel))
}

function stagePublicSources(sourceRoot, candidateFiles) {
  const stageDir = mkdtempSync(join(tmpdir(), 'swan-pack-links-'))
  const createdDirs = new Set([stageDir])
  try {
    for (const rel of candidateFiles) {
      if (!isSafePublicPath(rel)) continue
      const src = join(sourceRoot, rel)
      if (!existsSync(src)) continue
      const stats = lstatSync(src)
      if (!stats.isFile() || stats.isSymbolicLink()) continue
      const dst = join(stageDir, rel)
      const dir = dirname(dst)
      if (!createdDirs.has(dir)) {
        mkdirSync(dir, { recursive: true })
        createdDirs.add(dir)
      }
      copyFileSync(src, dst)
    }
    return stageDir
  } catch (error) {
    rmSync(stageDir, { recursive: true, force: true })
    throw error
  }
}

function runPackInStage(python, stageDir) {
  const result = spawnSync(python, ['-B', '-X', 'utf8', 'deploy/pack.py'], {
    cwd: stageDir,
    encoding: 'utf8',
    windowsHide: true,
  })
  return {
    result,
    zipPath: join(stageDir, 'swan-ui-deploy.zip'),
    shaPath: join(stageDir, 'swan-ui-deploy.zip.sha256'),
  }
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

function inspectArchiveLinks(python, zipPath, stageDir) {
  const { names, docs } = readArchiveMarkdown(python, zipPath, join(stageDir, '.archive-md.json'))
  const archiveIndex = buildArchiveIndex(names)
  const mdFiles = Object.keys(docs).sort()
  const broken = []
  for (const file of mdFiles) {
    broken.push(...findBrokenRelativeLinks(file, docs[file], archiveIndex))
  }
  return { names, docs, mdFiles, broken }
}

function snapshotFile(path) {
  if (!existsSync(path)) return { exists: false, content: null }
  return { exists: true, content: readFileSync(path) }
}

function assertSnapshotUnchanged(path, before, label) {
  const after = snapshotFile(path)
  assert.equal(after.exists, before.exists, `${label} existence must remain unchanged`)
  if (before.exists) {
    assert.deepEqual(after.content, before.content, `${label} bytes must remain unchanged`)
  }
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

test('packed deployment archive from isolated clean copy has zero broken relative Markdown links and clean bilingual offline creator handbook', () => {
  const python = findPython()
  const rootZipPath = join(repoRoot, 'swan-ui-deploy.zip')
  const rootShaPath = join(repoRoot, 'swan-ui-deploy.zip.sha256')
  const zipBefore = snapshotFile(rootZipPath)
  const shaBefore = snapshotFile(rootShaPath)

  const trackedFiles = listTrackedPublicFiles(repoRoot)
  assert.ok(trackedFiles.includes('deploy/pack.py'), 'tracked public source list must include deploy/pack.py')
  assert.ok(trackedFiles.includes('deploy/创作编辑器.md'), 'tracked public source list must include deploy/创作编辑器.md')

  const stageDir = stagePublicSources(repoRoot, trackedFiles)
  try {
    assert.equal(existsSync(join(stageDir, 'swan-ui-deploy.zip')), false, 'clean stage must not pre-contain release ZIP')
    assert.equal(existsSync(join(stageDir, 'swan-ui-deploy.zip.sha256')), false, 'clean stage must not pre-contain release SHA-256')

    const { result: packed, zipPath, shaPath } = runPackInStage(python, stageDir)
    assert.equal(packed.status, 0, packed.stderr || packed.stdout)
    assert.ok(existsSync(zipPath), 'deploy/pack.py should produce swan-ui-deploy.zip inside stageDir')
    assert.ok(existsSync(shaPath), 'deploy/pack.py should produce swan-ui-deploy.zip.sha256 inside stageDir')

    const { docs, mdFiles, broken } = inspectArchiveLinks(python, zipPath, stageDir)
    assert.ok(mdFiles.length >= 31, `expected at least 31 Markdown files in archive, got ${mdFiles.length}`)
    assert.ok(mdFiles.includes('deploy/创作编辑器.md'), 'archive must contain deploy/创作编辑器.md')
    assert.deepEqual(broken, [], `broken relative links inside deployment archive:\n${JSON.stringify(broken, null, 2)}`)

    const handbook = docs['deploy/创作编辑器.md']
    assert.ok(!handbook.includes('../docs/images/editor-import-'), 'creator handbook must not reference unpacked screenshots')
    assert.ok(!handbook.includes('../components/step-scrubber/src'), 'creator handbook must not link to unpacked root components')
    assert.ok(handbook.includes('https://<SWAN_DOMAIN>/dashboard#new'), 'creator handbook must document the deployed public URL')
    assert.ok(handbook.includes('node tools/dev.mjs'), 'creator handbook must scope local demo workflow to the full repository')
    assert.ok(handbook.includes('index.tsx') && handbook.includes('style.css'), 'creator handbook must include an offline multi-file example')
    assert.ok(handbook.includes('English Offline Walkthrough & Expected Results'), 'creator handbook must include an English offline walkthrough')
    assert.ok(handbook.includes('Expected Results (Import & Live Preview)'), 'creator handbook must document expected preview results in English')
    assert.ok(handbook.includes('Expected Results (Error Diagnosis & Recovery)'), 'creator handbook must document expected compile-error results in English')
    assert.ok(handbook.includes('Tide Notes') && handbook.includes('const broken = ;'), 'creator handbook must include self-contained English example and error trigger')
  } finally {
    rmSync(stageDir, { recursive: true, force: true })
  }

  assert.equal(existsSync(stageDir), false, 'test must delete its isolated temporary stage directory')
  assertSnapshotUnchanged(rootZipPath, zipBefore, 'workspace swan-ui-deploy.zip')
  assertSnapshotUnchanged(rootShaPath, shaBefore, 'workspace swan-ui-deploy.zip.sha256')
})

test('synthetic broken link inside isolated staged copy is detected with exact file and line without touching workspace', () => {
  const python = findPython()
  const handbookRel = 'deploy/创作编辑器.md'
  const originalHandbook = readFileSync(join(repoRoot, handbookRel), 'utf8')
  const trackedFiles = listTrackedPublicFiles(repoRoot)
  const stageDir = stagePublicSources(repoRoot, trackedFiles)

  try {
    const stagedHandbookPath = join(stageDir, handbookRel)
    const stagedOriginal = readFileSync(stagedHandbookPath, 'utf8')
    const baseLines = stagedOriginal.split(/\r?\n/)
    const brokenLine = baseLines.length + 1
    const brokenTarget = '../docs/images/editor-import-html.png'
    writeFileSync(
      stagedHandbookPath,
      `${stagedOriginal}\nSynthetic broken link: [missing-screenshot](${brokenTarget})\n`,
      'utf8',
    )

    const { result: packed, zipPath } = runPackInStage(python, stageDir)
    assert.equal(packed.status, 0, packed.stderr || packed.stdout)

    const { broken } = inspectArchiveLinks(python, zipPath, stageDir)
    assert.deepEqual(broken, [
      {
        file: handbookRel,
        line: brokenLine,
        kind: 'Markdown',
        target: brokenTarget,
        resolved: 'docs/images/editor-import-html.png',
        reason: 'missing archive target',
      },
    ])
  } finally {
    rmSync(stageDir, { recursive: true, force: true })
  }

  assert.equal(existsSync(stageDir), false, 'synthetic broken-link stage directory must be removed')
  assert.equal(
    readFileSync(join(repoRoot, handbookRel), 'utf8'),
    originalHandbook,
    'real workspace creator handbook must remain completely untouched',
  )
})

test('isolated pack preserves pre-existing source ZIP, SHA256 and private files on both success and pack failure', () => {
  const python = findPython()
  const trackedFiles = listTrackedPublicFiles(repoRoot)
  const syntheticWorkspace = stagePublicSources(repoRoot, trackedFiles)

  const workspaceZipPath = join(syntheticWorkspace, 'swan-ui-deploy.zip')
  const workspaceShaPath = join(syntheticWorkspace, 'swan-ui-deploy.zip.sha256')
  const workspaceEnvPath = join(syntheticWorkspace, '.env')
  const workspaceDbPath = join(syntheticWorkspace, '.data', 'private.sqlite')

  const originalZipBytes = Buffer.from('developer-existing-release-zip-sentinel-v1')
  const originalShaBytes = Buffer.from('0123456789abcdef  swan-ui-deploy.zip\n')
  const originalEnvBytes = Buffer.from('SECRET_API_TOKEN=do-not-copy\n')
  const originalDbBytes = Buffer.from('private-local-sqlite-sentinel')

  try {
    writeFileSync(workspaceZipPath, originalZipBytes)
    writeFileSync(workspaceShaPath, originalShaBytes)
    writeFileSync(workspaceEnvPath, originalEnvBytes)
    mkdirSync(dirname(workspaceDbPath), { recursive: true })
    writeFileSync(workspaceDbPath, originalDbBytes)

    // Even if private/release paths appear in a candidate list, stagePublicSources must exclude them.
    const dirtyCandidates = [
      ...trackedFiles,
      'swan-ui-deploy.zip',
      'swan-ui-deploy.zip.sha256',
      '.env',
      '.data/private.sqlite',
    ]

    // 1. Success path: staging runs in its own temp copy and leaves source workspace artifacts untouched.
    const successStage = stagePublicSources(syntheticWorkspace, dirtyCandidates)
    try {
      assert.equal(existsSync(join(successStage, 'swan-ui-deploy.zip')), false)
      assert.equal(existsSync(join(successStage, 'swan-ui-deploy.zip.sha256')), false)
      assert.equal(existsSync(join(successStage, '.env')), false)
      assert.equal(existsSync(join(successStage, '.data', 'private.sqlite')), false)

      const { result: packed, zipPath, shaPath } = runPackInStage(python, successStage)
      assert.equal(packed.status, 0, packed.stderr || packed.stdout)
      assert.ok(existsSync(zipPath), 'isolated success pack must emit ZIP inside stageDir')
      assert.ok(existsSync(shaPath), 'isolated success pack must emit SHA-256 inside stageDir')

      const { names, broken } = inspectArchiveLinks(python, zipPath, successStage)
      assert.deepEqual(broken, [])
      assert.equal(names.includes('.env'), false, 'packed archive must never include .env')
      assert.equal(names.includes('.data/private.sqlite'), false, 'packed archive must never include .data/private.sqlite')
    } finally {
      rmSync(successStage, { recursive: true, force: true })
    }

    assert.equal(existsSync(successStage), false, 'success stage directory must be removed')
    assert.deepEqual(readFileSync(workspaceZipPath), originalZipBytes, 'source ZIP must remain intact after isolated pack success')
    assert.deepEqual(readFileSync(workspaceShaPath), originalShaBytes, 'source SHA-256 must remain intact after isolated pack success')
    assert.deepEqual(readFileSync(workspaceEnvPath), originalEnvBytes, 'source .env must remain intact after isolated pack success')
    assert.deepEqual(readFileSync(workspaceDbPath), originalDbBytes, 'source .data DB must remain intact after isolated pack success')

    // 2. Failure path: pack.py exits non-zero inside the staged copy; source ZIP/SHA must remain untouched.
    const failureStage = stagePublicSources(syntheticWorkspace, dirtyCandidates)
    try {
      rmSync(join(failureStage, 'Dockerfile'), { force: true })
      const { result: failed, zipPath, shaPath } = runPackInStage(python, failureStage)
      assert.notEqual(failed.status, 0, 'removing required Dockerfile in stageDir must make deploy/pack.py fail')
      assert.match(failed.stderr + failed.stdout, /Dockerfile/, 'pack.py failure output should identify missing Dockerfile')
      assert.equal(existsSync(zipPath), false, 'failed pack.py run must not emit a release ZIP')
      assert.equal(existsSync(shaPath), false, 'failed pack.py run must not emit a release SHA-256')
    } finally {
      rmSync(failureStage, { recursive: true, force: true })
    }

    assert.equal(existsSync(failureStage), false, 'failure stage directory must be removed')
    assert.deepEqual(readFileSync(workspaceZipPath), originalZipBytes, 'source ZIP must remain intact after isolated pack failure')
    assert.deepEqual(readFileSync(workspaceShaPath), originalShaBytes, 'source SHA-256 must remain intact after isolated pack failure')
    assert.deepEqual(readFileSync(workspaceEnvPath), originalEnvBytes, 'source .env must remain intact after isolated pack failure')
    assert.deepEqual(readFileSync(workspaceDbPath), originalDbBytes, 'source .data DB must remain intact after isolated pack failure')
  } finally {
    rmSync(syntheticWorkspace, { recursive: true, force: true })
  }

  assert.equal(existsSync(syntheticWorkspace), false, 'synthetic workspace fixture must be removed')
})
