import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { Script } from 'node:vm'
import { transformWithOxc } from 'vite'
import { words } from '../src/site/space/words.ts'
import { copyFor } from '../src/site/space/lex.ts'

// Run the actual form handlers against deferred replies. Only the inputs for
// the current step are present. This fixture never contacts an account service.
async function component(file, entry) {
  const source = readFileSync(new URL('../src/site/space/' + file, import.meta.url), 'utf8')
  const { code } = await transformWithOxc(source, file, { jsx: { runtime: 'automatic' } })
  const imports = []
  const body = code.replace(/^import .*;$/gm, line => {
    for (const name of line.match(/\{(.*)\}/)?.[1].split(',') ?? []) {
      imports.push(name.trim().split(' as ').at(-1))
    }
    return ''
  }).replace(/^export /gm, '')
  const script = new Script(body + '\n' + entry)
  return scope => script.runInNewContext({ ...Object.fromEntries(imports.map(i => [i,i])), ...scope })
}

const recoveryWords = (await component('recovery.tsx', 'recoveryWords'))({})
const mount = await component('security.tsx', '({Recover,EmailCode})')

function fixture({ locale='zh', email=true, pending, clockOnly=false }={}) {
  const slots = [], effects = [], requests = []
  let index = 0, returned = false, now = 1000, timer
  function useState(initial) {
    const i = index++
    if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial
    return [slots[i], value => { slots[i] = typeof value === 'function' ? value(slots[i]) : value }]
  }
  function useEffect(setup, deps) {
    const i = index++, previous = slots[i]
    if (previous && deps?.every((value,k) => previous.deps[k] === value)) return
    effects.push(() => {
      previous?.cleanup?.()
      slots[i] = { deps, cleanup: setup() }
    })
  }
  const jsx = (type,props,key) => ({type,props,key})
  const { Recover, EmailCode } = mount({
    words, copyFor, recoveryWords, useState, useEffect, useLayoutEffect:useEffect,
    useRef:value=>useState(()=>({current:value}))[0], useId:()=> 'test-code',
    _jsx:jsx, _jsxs:jsx, _Fragment:'fragment', AbortController,
    Date:class extends Date { static now(){return now} },
    window:{setInterval:fn=>{timer=fn}, clearInterval:()=>{timer=undefined}},
    sessionStorage:{getItem:()=>JSON.stringify(pending),removeItem:()=>{pending=undefined}},
    useData:()=>({data:{ email }}), fields:values=>values,
    ApiIssue:Error,
    api(url,body,account,signal) {
      assert.equal(url,'/api/reset')
      assert.equal(account,undefined)
      const reply = Promise.withResolvers()
      requests.push({ ...reply, body:{...body}, signal })
      return reply.promise
    },
  })
  function render(fn=Recover, props={locale,back:()=>{returned=true}}) {
    index = 0
    const view = fn(props)
    for (const run of effects.splice(0)) run()
    return view
  }
  function elements(node) {
    if (Array.isArray(node)) return node.flatMap(elements)
    return node?.props ? [node,...elements(node.props.children)] : []
  }
  const find = predicate => elements(render()).find(predicate)?.props
  const text = label => find(node=>node.props.children===label)
  const send = values => render().props.onSubmit(values)
  const code = () => find(node=>node.type===EmailCode)
  const advance = ms => { now+=ms; timer?.() }
  if(!clockOnly)render()
  return {
    requests, render, send, text, code, advance, returned:()=>returned,
    names:()=>elements(render()).filter(x=>x.type==='PortalInput').map(x=>x.props.name),
    countdown:props=>elements(render(EmailCode,props)).find(x=>x.type==='button').props,
    unmount:()=>slots.forEach(slot=>slot?.cleanup?.()),
    async reply(value={ok:true,resend:60}) {
      requests.at(-1).resolve(value)
      await new Promise(r=>setImmediate(r))
    },
  }
}

const address='one@example.invalid',password='fixture value'
test('邮箱找回只有请求成功才进入验证码和新密码步骤，重发受冷却时间限制', async()=>{
  const f=fixture()
  assert.deepEqual(f.names(),['address'])
  assert.equal(f.code(),undefined)
  f.send({address})
  f.send({address})
  assert.deepEqual(f.requests.map(r=>r.body),[{action:'request',address}])
  await f.reply({ok:false})
  assert.deepEqual(f.names(),['address'])
  assert.equal(f.code(),undefined)
  f.send({address})
  await f.reply({ok:true,resend:9})
  const code=f.code()
  assert.deepEqual(f.names(),['password'])
  assert.ok(f.text(address))
  code.resend()
  assert.equal(f.requests.length,2)
  const clock=fixture({clockOnly:true})
  assert.equal(clock.countdown({...code,locale:'zh'}).disabled,true)
  clock.advance(9000)
  assert.equal(clock.countdown({...code,locale:'zh'}).disabled,false)
  f.advance(9000)
  code.resend()
  assert.deepEqual(f.requests[2].body,{action:'request',address})
  await f.reply()
  f.send({address:'ignored@example.invalid',code:'012345',password})
  assert.deepEqual(f.requests[3].body,{action:'reset',address,code:'012345',password})
  await f.reply()
  assert.deepEqual(f.names(),[])
  assert.equal(f.code(),undefined)
})

test('改地址、切换方式、返回和卸载均不接受迟到的邮箱响应',async()=>{
  const c=recoveryWords('zh')
  const f=fixture()
  f.send({address})
  f.text(c.offline).onClick()
  assert.equal(f.requests[0].signal.aborted,true)
  await f.reply()
  assert.deepEqual(f.names(),['name','code','password','again'])
  f.text(c.mail).onClick()
  f.send({address})
  await f.reply()
  f.text(c.changeAddress).onClick()
  assert.deepEqual(f.names(),['address'])
  assert.equal(f.text(address),undefined)
  f.send({address})
  f.text(words('zh').back).onClick()
  assert.ok(f.returned()&&f.requests.at(-1).signal.aborted)
  await f.reply()
  assert.equal(f.code(),undefined)
  const closed=fixture()
  closed.send({address})
  closed.unmount()
  await closed.reply()
  assert.ok(closed.requests[0].signal.aborted)
  assert.equal(closed.code(),undefined)
})

test('五种语言的预存恢复码路径不发送邮件，确认密码一致后仅提交账号、恢复码和密码',async()=>{
  for(const locale of ['zh','en','ko','ja','tr']){
    const c=recoveryWords(locale)
    const f=fixture({locale,email:false})
    assert.ok(c.getEmailCode&&c.savedKey&&c.emailCode&&c.offline&&c.resend)
    assert.equal(f.text(c.getEmailCode),undefined)
    f.text(c.offline).onClick()
    assert.equal(f.text(c.mail),undefined)
    const code='A'.repeat(24)
    f.send({name:'Sample',code,password,again:'different'})
    assert.ok(f.text(c.mismatch))
    assert.equal(f.requests.length,0)
    f.send({name:' Sample ',code,password,again:password})
    assert.deepEqual(f.requests[0].body,{action:'recover',name:'Sample',code,password})
    await f.reply()
    assert.ok(f.text(c.changed))
  }
})

test('预约注销仅使用独立撤销凭证或撤销验证码',async()=>{
  const pending={dueAt:900000,cancelToken:'synthetic',name:'Sample'}
  const f=fixture({pending})
  f.text('立即撤销注销').onClick()
  assert.deepEqual(f.requests[0].body,{action:'cancelClose',token:pending.cancelToken})
  const g=fixture({pending})
  g.text('用邮箱验证码撤销').onClick()
  g.send({name:'Sample',address})
  assert.deepEqual(g.requests[0].body,{action:'cancelCloseCode',name:'Sample',address})
  await g.reply()
  g.send({code:'123456'})
  assert.deepEqual(g.requests[1].body,{action:'cancelClose',name:'Sample',address,code:'123456'})
})
