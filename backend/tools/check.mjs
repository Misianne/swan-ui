// Run from a clean checkout after installing locked dependencies. No npm
// installation, database URL, persistent service or deployment is needed here.
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))
const api = fileURLToPath(new URL('../apps/api/', import.meta.url))
const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    /^(path|pathext|systemroot|windir|comspec|home|userprofile|appdata|localappdata|temp|tmp|tmpdir|gopath|gomodcache|gocache|ci|cc|cxx)$/i.test(key))),
  GOENV:'off', GOWORK:'off', GOTOOLCHAIN:'local', GOPROXY:'off',
}

function run(exe, args, cwd = root, verifyEmpty = false) {
  const command = exe === process.execPath ? 'node' : exe
  console.log('> %s %s', command, args.join(' '))
  const result = spawnSync(exe, args, {
    cwd, env, windowsHide:true, encoding:'utf8', stdio:['ignore',verifyEmpty?'pipe':'inherit','inherit'],
  })
  if (result.status !== 0 || (verifyEmpty && result.stdout.trim())) {
    if (verifyEmpty && result.stdout) console.error('Run gofmt on changed Go files.')
    throw Error(command + ' check failed')
  }
}

try {
  const [major, minor] = process.versions.node.split('.').map(Number)
  if (major !== 24 || minor < 16) throw Error('Use Node 24.16 or newer 24.x')
  if (process.argv.length !== 2) throw Error('No arguments expected')
  run(process.execPath, ['tools/pilot/migration-map/check.mjs'])
  run(process.execPath, ['--test', 'tools/pilot/migration-map/check.test.mjs',
    'tools/backend-intake.test.mjs', 'backend/tools/contracts.test.mjs',
    'backend/services/compiler/compiler.test.mjs', 'backend/tools/fixture/publisher.test.mjs',
    'backend/tools/fixture/postgres-files.test.mjs', 'backend/tools/fixture/benchmark.test.mjs'])
  run('gofmt', ['-l', 'cmd', 'internal'], api, true)
  run('go', ['mod', 'verify'], api)
  run('go', ['mod', 'tidy', '-diff'], api)
  run('go', ['vet', '-mod=readonly', './...'], api)
  run('go', ['test', '-mod=readonly', '-race', '-count=1', '-timeout=90s', './...'], api)
  run('go', ['build', '-mod=readonly', './...'], api)
  run(process.execPath, ['backend/tools/fixture/run.mjs'])
  run(process.execPath, ['backend/tools/fixture/run.mjs', '--check-service'])
  console.log('Backend checks passed.')
} catch (err) {
  console.error(err.message)
  process.exitCode = 1
}
