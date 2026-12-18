import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { Script } from 'node:vm'
import { transformWithOxc } from 'vite'

// Exercise the actual form against deferred replies without a server or a real clipboard.
const file = new URL('../src/site/ops/member-account.tsx', import.meta.url)
const { code } = await transformWithOxc(readFileSync(file,'utf8'), file.pathname, {jsx:{runtime:'automatic'}})
const imports = {}
const source = code.replace(/^import .*;$/gm, line => {
  for (const binding of line.match(/\{(.*)\}/)?.[1].split(',') ?? []) {
    const name = binding.trim().split(' as ').at(-1)
    imports[name] = name
  }
  return ''
}).replace(/^export /gm, '')
const script = new Script(source+'\n({TemporaryReset,MemberAccount,Security,canReset})')
const member = {
  id:'sample', role:'user', self:false, disabled:false, canIssueTemporary:true, demo:false,
  revision:'old', now:1000, sessions:2, membership:{}, recovery:{delivery:true,expiry:2000},
}
const fields = {reason:'support',identity:'on',impact:'on',currentPassword:'fixture proof'}
const password = 'synthetic-value'
const temporary = {password,expiresAt:901000}
const reply = {...member,revision:'new',sessions:0,temporary}
function fixture(data=member) {
  const slots=[], effects=[], requests=[], updates=[], messages=[], issues=[], copies=[]
  let index=0, now=1000, busy=false, resets=0, timer
  function useState(initial) {
    const i=index++
    slots[i]??={value:initial}
    return [slots[i].value,value=>{slots[i].value=value}]
  }
  function useEffect(setup,deps) {
    const i=index++, prior=slots[i]
    if(prior&&deps.every((value,j)=>value===prior.deps[j]))return
    effects.push(()=>{prior?.cleanup?.();slots[i]={deps,cleanup:setup()}})
  }
  const jsx=(type,props,key)=>({type,props,key})
  const win=Object.assign(new EventTarget(),{
    setTimeout(fn,ms){timer={fn,at:now+ms}},
    clearTimeout(){timer=undefined},
  })
  const controls=script.runInNewContext({
    ...imports,memo:f=>f,_jsx:jsx,_jsxs:jsx,_Fragment:'fragment',useState,useEffect,
    useRef:current=>useState({current})[0], window:win,document:new EventTarget(),
    Date:class extends Date {static now(){return now}},
    FormData:class extends Map {constructor(form){super(Object.entries(form.values))}},
    navigator:{clipboard:{writeText:async text=>copies.push(text)}},
    request(path,body,account){
      const deferred=Promise.withResolvers()
      requests.push({path,body:{...body},account,...deferred})
      return deferred.promise
    },
  })
  const props={
    account:'owner',data,lock:value=>{busy=value},update:row=>updates.push(row),
    done:message=>messages.push(message),issue:message=>issues.push(message),
  }
  function render() {
    index=0
    const view=controls.TemporaryReset({...props,busy})
    for(const run of effects.splice(0))run()
    return view
  }
  function elements(node) {
    if(Array.isArray(node))return node.flatMap(elements)
    return node?.props?[node,...elements(node.props.children)]:[]
  }
  return {
    ...controls,requests,updates,messages,issues,copies,win,render,
    nodes:()=>elements(render()),resets:()=>resets,busy:()=>busy,
    submit:values=>render().props.onSubmit({preventDefault(){},currentTarget:{values,reset(){resets++}}}),
    advance(ms){now+=ms;if(timer?.at<=now)timer.fn()},
    unmount:()=>slots.forEach(slot=>slot?.cleanup?.()),
  }
}

test('重置原因平铺展示，两个选项均需主动确认，不能由界面代选',()=>{
  const form=fixture().nodes()
  const options=form.filter(n=>n.props.name==='reason')
  assert.deepEqual(options.map(n=>n.props.value),['support','compromise'])
  assert.ok(options.every(n=>n.type==='input'&&n.props.type==='radio'&&n.props.required&&
    !n.props.defaultChecked&&!n.props.checked))
  assert.ok(!form.some(n=>n.type==='select'))
})

test('只有服务端明确允许的普通用户才能直接重置，切换站长或成员会重建对话框',()=>{
  const f=fixture()
  assert.equal(f.canReset(member,'owner'),true)
  for(const patch of [{role:'editor'},{role:'owner'},{disabled:true},{self:true},
    {canIssueTemporary:false},{canIssueTemporary:undefined},{id:'owner'}]) {
    assert.equal(f.canReset({...member,...patch},'owner'),false)
  }
  const key=(account,id)=>f.MemberAccount({account,item:{id}}).key
  assert.notEqual(key('a','1'),key('a','2'))
  assert.notEqual(key('a','1'),key('b','1'))
  const view=JSON.stringify(f.Security({data:member,direct:true}))
  for(const label of ['直接重置密码','发送重置验证码','批准恢复码验证'])assert.ok(view.includes(label))
})

test('两项确认、允许的原因和站长当前密码齐全才提交，成功回包只更新无密码的详情',async()=>{
  const f=fixture()
  for(const k of Object.keys(fields)){
    const missing={...fields}
    delete missing[k]
    await f.submit(missing)
  }
  await f.submit({...fields,reason:'other'})
  assert.equal(f.requests.length,0)
  const pending=f.submit({...fields,reason:'compromise'})
  await f.submit(fields)
  assert.equal(f.requests.length,1)
  assert.equal(f.resets(),1)
  assert.equal(f.busy(),true)
  assert.ok(!f.nodes().some(n=>n.type==='code'))
  const request=f.requests[0]
  assert.equal(request.path,'/api/admin/member')
  assert.equal(request.account,'owner')
  assert.deepEqual(request.body,{id:'sample',action:'temporary',revision:'old',reason:'compromise',confirmed:true,currentPassword:fields.currentPassword})
  request.resolve(reply)
  await pending
  assert.equal(f.busy(),false)
  assert.equal(f.updates[0].revision,'new')
  assert.ok(!('temporary' in f.updates[0]))
  assert.equal(f.nodes().find(n=>n.type==='code').props.children,password)
  assert.equal(f.copies.length,0)
  await f.nodes().find(n=>n.props.children?.includes?.('复制临时密码')).props.onClick()
  assert.deepEqual(f.copies,[password])
  f.nodes().find(n=>n.props.children==='已保存，清除显示').props.onClick()
  assert.deepEqual(f.messages,['已从本页清除临时密码。'])
})

test('独立演示省略站长口令，临时密码只来自成功结果，到期自动清除',async()=>{
  const f=fixture({...member,demo:true})
  assert.ok(!f.nodes().some(n=>n.props.name==='currentPassword'))
  assert.ok(!JSON.stringify(f.render()).includes('123456'))
  const pending=f.submit(fields)
  assert.ok(!('currentPassword' in f.requests[0].body))
  f.advance(200)
  f.requests[0].resolve({...reply,demo:true,temporary:{...temporary,password:'123456'}})
  await pending
  assert.equal(f.nodes().find(n=>n.type==='code').props.children,'123456')
  f.advance(899799)
  assert.equal(f.messages.length,0)
  f.advance(1)
  assert.deepEqual(f.messages,['临时密码已过期并清除。'])
})

test('失败、错误成员、无效时效和不完整回包均不显示临时密码或回显异常中的凭据',async()=>{
  for(const patch of [null,{id:'another'},{error:password},{ok:false},{revision:'old'},{canIssueTemporary:false},
    {temporary:null},{temporary:{...temporary,expiresAt:999}},
    {temporary:{...temporary,expiresAt:99999999}},{temporary:{...temporary,password:''}}]) {
    const f=fixture()
    const pending=f.submit(fields)
    if(!patch)f.requests[0].reject(new Error(password))
    else f.requests[0].resolve({...reply,...patch})
    await pending
    assert.equal(f.updates.length,0)
    assert.equal(f.busy(),false)
    assert.ok(f.issues.at(-1)&&!f.issues.at(-1).includes(password))
    assert.ok(!f.nodes().some(n=>n.type==='code'))
  }
})

test('卸载或离开页面时丢弃迟到的成功和错误',async()=>{
  for(const exit of ['unmount','pagehide'])for(const success of [true,false]){
    const f=fixture()
    const pending=f.submit(fields)
    if(exit==='unmount')f.unmount()
    else f.win.dispatchEvent(new Event('pagehide'))
    if(success)f.requests[0].resolve(reply)
    else f.requests[0].reject(new Error(password))
    await pending
    assert.deepEqual(f.updates,[])
    assert.deepEqual(f.issues,[''])
    assert.deepEqual(f.copies,[])
  }
})
