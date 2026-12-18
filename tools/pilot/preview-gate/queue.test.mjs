import assert from 'node:assert/strict'
import test from 'node:test'
import { createService } from '../../../backend/services/compiler/main.mjs'

test('a cancelled native build retains its execution slot until it settles', async t => {
  // Hold the two build promises independently of the admission timers.
  // No real delay or resource exhaustion is needed to exercise the deadline.
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 })
  const running = []
  const replies = []
  const accept = createService(
    (frame, result) => replies.push([frame.requestId, result.status]),
    (message, signal) => {
      const build = Promise.withResolvers()
      running.push({ entry: message.entry, signal, ...build })
      return build.promise
    },
  )
  function submit(requestId, budget = 60_000) {
    const entry = requestId + '.tsx'
    const frame = {
      version: 1, kind: 'studio', requestId, revision: 1,
      message: { type: 'compile', entry, deadlineMs: Date.now() + budget,
        files: [{ path: entry, content: 'export default () => <b>Sample</b>' }], dependencies: [] },
    }
    accept(frame)
    return () => accept({ ...frame, message: { type: 'cancel' } })
  }
  async function finish(build) {
    build.resolve({ status: 'ok', artifact: { code: 'sample', styles: '' } })
    await build.promise
  }

  const cancel = submit('first')
  submit('second')
  cancel()
  assert.equal(running[0].signal.aborted, true)
  submit('short', 10)
  submit('overflow')
  assert.deepEqual(replies, [['overflow', 'busy']])
  t.mock.timers.tick(10)
  assert.deepEqual(replies, [['overflow', 'busy'], ['short', 'timeout']])
  submit('retry')
  assert.equal(running.length, 2)
  await finish(running[0])
  assert.deepEqual(running.map(build => build.entry), ['first.tsx', 'second.tsx', 'retry.tsx'])
  await finish(running[2])
  // The service's 30-second ceiling wins over the requested 60 seconds.
  t.mock.timers.tick(29_990)
  assert.equal(running[1].signal.aborted, true)
  await finish(running[1])
  assert.deepEqual(replies, [
    ['overflow', 'busy'], ['short', 'timeout'], ['retry', 'ok'], ['second', 'timeout'],
  ])
})
