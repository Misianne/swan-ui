import assert from 'node:assert/strict'
import test from 'node:test'
import { verifyVisibility } from './site.mjs'

test('the visibility drill requires a live, owned demo before registration or network access', async t => {
  const network = t.mock.method(globalThis, 'fetch', assert.fail)
  const register = t.mock.fn(assert.fail)
  const guest = t.mock.fn(async () => ({ demo: false }))
  const actors = { guest, register }
  for (const site of ['https://example.invalid', 'http://127.0.0.1:4186', 'http://127.0.0.1:4196',
    'http://127.0.0.1:4556', 'http://127.0.0.1:50123/', 'http://127.0.0.1:65536']) {
    await assert.rejects(verifyVisibility(actors, site, () => true), { code: 'VISIBILITY_ORIGIN' })
  }
  const local = 'http://127.0.0.1:50123'
  await assert.rejects(verifyVisibility(actors, local, () => false), { code: 'VISIBILITY_OWNER' })
  assert.equal(guest.mock.callCount(), 0)
  await assert.rejects(verifyVisibility(actors, local, () => true), { code: 'VISIBILITY_OWNER' })
  assert.equal(guest.mock.callCount(), 1)
  assert.equal(register.mock.callCount(), 0)
  assert.equal(network.mock.callCount(), 0)
})
