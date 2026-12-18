// Only the disposable --check-site fixture supplies these clients. All credential
// changes and administrative actions target a single newly registered member.
import { randomUUID } from 'node:crypto'

const account = '/api/account'
const reset = '/api/reset'
const admin = '/api/admin/member'
const validCode = value => typeof value === 'string' && /^\d{6}$/.test(value)

export async function accountActions({ author, other, owner, guest, check, register, login, newClient }) {
  const policy = await guest('/api/policy')
  check(policy?.demo === true && policy.email === true && policy.version, 'ACCOUNT_DEMO')
  const existing = [owner.id, author.id, other.id]
  const visitor = newClient()
  check(!guest.id && !visitor.id && existing.every(Boolean) && new Set(existing).size === 3, 'ACCOUNT_ACTORS')
  const address = randomUUID() + '@example.invalid'
  let password = randomUUID()
  let member = await register('联调新用户', password)
  const id = member.id
  check(id && !existing.includes(id), 'ACCOUNT_NEW')
  const { user } = await member('/api/me')
  check(user?.id === id && user.staff === false && user.name, 'ACCOUNT_IDENTITY')
  const { name } = user
  const detail = admin + '?id=' + encodeURIComponent(id)
  const inspect = () => owner(detail)
  const command = (action, revision, fields = {}) => ({ action, id, revision, ...fields })
  const update = (action, fields = {}, status = 200) => member(account, { action, password, ...fields }, status)
  async function signIn() {
    const current = await login(name, password)
    check(current.id === id, 'ACCOUNT_LOGIN')
    return current
  }
  async function revoked(client) {
    check((await client('/api/me')).user === null, 'ACCOUNT_SESSION')
    client.ended = true
  }
  async function changed(result, next) {
    check(result.ok === true && result.signedOut === true, 'ACCOUNT_PASSWORD')
    await revoked(member)
    password = next
    member = await signIn()
  }
  function simulated(result) {
    check(result.ok === true && result.expires === 600 && result.resend === 60 &&
      validCode(result.demoCode), 'ACCOUNT_SIMULATED_DELIVERY')
    return result.demoCode
  }

  const initial = await member(account)
  check(initial.policy?.demo === true && initial.sessions === 1 && !initial.address && !initial.verified &&
    initial.closure?.canClose && !initial.closure.owner && !initial.recovery.issued, 'ACCOUNT_FRESH')
  const before = await inspect()
  check(before.id === id && before.demo === true && !before.self && before.role === 'user' &&
    !before.disabled && !before.recovery.delivery && before.revision, 'ACCOUNT_TARGET')
  await member(detail, undefined, 403)
  await author(detail, undefined, 403)
  for (const action of ['send', 'authorize', 'cancel', 'signOut']) {
    await other(admin, command(action, before.revision, action === 'authorize' ? { confirmed: true } : {}), 403)
  }
  await owner(admin, command('send', before.revision), 409)
  const accepted = await member(account, { action: 'consent' })
  check(accepted.consent?.version === policy.version && accepted.consent.agreed > 0, 'ACCOUNT_CONSENT')
  await update('export', { password: randomUUID() }, 403)
  const code = simulated(await update('bindCode', { address }))
  const bound = await update('bind', { address, code })
  check(bound.address === address && bound.verified > 0, 'ACCOUNT_BOUND')
  await update('bind', { address, code }, 400)

  // A support-initiated reset must reach only this member. Ending all sessions
  // also invalidates that request before the member starts a new reset.
  const another = await signIn()
  const active = await inspect()
  check(active.sessions === 2 && active.verified === bound.verified && active.recovery.delivery, 'ACCOUNT_DELIVERY')
  await owner(admin, command('signOut', before.revision), 409)
  const receipt = await owner(admin, command('send', active.revision))
  const assisted = (await member(account)).demoResetCode
  check(validCode(assisted) && receipt.id === id && !receipt.code && !receipt.demoCode &&
    !receipt.demoResetCode && !JSON.stringify(receipt).includes(address), 'ACCOUNT_RECIPIENT')
  const exported = await update('export')
  check(exported.name === name && exported.address === address && exported.verified === bound.verified &&
    exported.consent?.agreed === accepted.consent.agreed && Array.isArray(exported.projectBoards) &&
    !exported.demoResetCode && !exported.password_hash && !exported.salt, 'ACCOUNT_EXPORT')
  const ended = await owner(admin, command('signOut', receipt.revision))
  check(ended.id === id && ended.sessions === 0, 'ACCOUNT_SIGN_OUT')
  await revoked(member)
  await revoked(another)
  await visitor(reset, { action: 'reset', address, code: assisted, password: randomUUID() }, 400)

  member = await signIn()
  const requested = simulated(await visitor(reset, { action: 'request', address }))
  const replacement = { action: 'reset', address, code: requested, password: randomUUID() }
  await changed(await visitor(reset, replacement), replacement.password)
  await visitor(reset, replacement, 400)
  const next = randomUUID()
  await changed(await update('password', { next }), next)

  const first = await update('recoveryKey')
  check(first.key && (await update('revokeKey')).ok && (await member(account)).recovery.issued === null,
    'ACCOUNT_REVOKE')
  const issued = await update('recoveryKey')
  const masked = await inspect()
  check(/^(?:[A-Z2-9]{4}-){5}[A-Z2-9]{4}$/.test(issued.key) && issued.key !== first.key &&
    masked.recovery.expiry === issued.expiry && issued.expiry > masked.now &&
    !JSON.stringify([masked, await member(account)]).includes(issued.key), 'ACCOUNT_KEY')
  const recover = { action: 'recover', name, code: issued.key, password: randomUUID() }
  const approve = revision => command('authorize', revision, { confirmed: true })
  await owner(admin, command('authorize', masked.revision, { confirmed: false }), 400)
  const grant = await owner(admin, approve(masked.revision))
  check(grant.recovery.authorized > grant.now, 'ACCOUNT_AUTHORIZE')
  const cancelled = await owner(admin, command('cancel', grant.revision))
  check(cancelled.recovery.authorized === null, 'ACCOUNT_CANCEL')
  await visitor(reset, recover, 400)
  await owner(admin, approve(cancelled.revision))
  await visitor(reset, { ...recover, code: first.key }, 400)
  await changed(await visitor(reset, recover), recover.password)
  await visitor(reset, recover, 400)
  const restored = await member(account)
  check(!restored.recovery.issued && !restored.recovery.authorized &&
    restored.closure.canClose && restored.address === address, 'ACCOUNT_RECOVER')

  const closeCode = simulated(await update('closeCode'))
  await update('close', { confirm: name, code: closeCode, understood: false }, 400)
  const closed = await update('close', { confirm: name, code: closeCode, understood: true })
  const token = closed.pending?.cancelToken
  let cancelledClose = false
  try {
    check(closed.ok && closed.signedOut && closed.pending?.graceHours === 24 &&
      closed.pending.dueAt > Date.now() && typeof token === 'string' && token.length >= 32, 'ACCOUNT_CLOSE')
    await revoked(member)
    const pending = await inspect()
    check(pending.disabled && pending.sessions === 0, 'ACCOUNT_PENDING')
    const cancel = simulated(await visitor(reset, { action: 'cancelCloseCode', name, address }))
    const result = await visitor(reset, { action: 'cancelClose', name, address, code: cancel })
    cancelledClose = true
    check(result.ok && result.restored && result.name === name, 'ACCOUNT_CANCEL_CLOSE')
  } finally {
    // Undo a pending request even if its simulated delivery failed a check.
    if (!cancelledClose && token) await visitor(reset, { action: 'cancelClose', token })
  }
  await visitor(reset, { action: 'cancelClose', token }, 400)
  member = await signIn()
  const final = await member(account)
  check(final.address === address && final.closure.canClose && final.sessions === 1 &&
    !final.demoResetCode && !(await inspect()).disabled, 'ACCOUNT_RESTORED')

  // Only the new fixture member is eligible. No account password or grant
  // may be written to the diagnostic output, even on a failed check.
  const ready = await inspect()
  check(ready.canIssueTemporary === true && !ready.temporary, 'ACCOUNT_TEMP_ELIGIBLE')
  const issue = command('temporary', ready.revision, { confirmed: true, reason: 'support' })
  await other(admin, issue, 403)
  await owner(admin, { ...issue, confirmed: false }, 400)
  const receiptOnce = await owner(admin, issue)
  check(receiptOnce.temporary?.password === '123456' &&
    receiptOnce.temporary.expiresAt > Date.now() && !(await inspect()).temporary, 'ACCOUNT_TEMP_RECEIPT')
  await revoked(member)
  const challenge = await visitor('/api/login', { name, password: receiptOnce.temporary.password }, 200, true)
  check(challenge?.passwordChangeRequired === true && typeof challenge.grant === 'string' &&
    challenge.grant.length >= 32 && challenge.expiresAt > Date.now() &&
    Object.keys(challenge).length === 3 && (await visitor('/api/me')).user === null, 'ACCOUNT_TEMP_LIMITED')
  password = randomUUID()
  const finish = { action: 'temporary', grant: challenge.grant, password }
  check((await visitor(reset, finish)).ok === true && (await visitor('/api/me')).user === null, 'ACCOUNT_TEMP_RELOGIN')
  await visitor(reset, finish, 410)
  member = await signIn()
  check((await member(account)).sessions === 1, 'ACCOUNT_TEMP_FINAL')
}
