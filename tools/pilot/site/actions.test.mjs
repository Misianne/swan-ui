import assert from 'node:assert/strict'
import { test } from 'node:test'
import { check } from '../migration-map/check.mjs'
import { actionPlan, coverage, verifyActions } from './actions.mjs'

const ledger=check()
const site='http://127.0.0.1:50346'

test('only the owning fixture can start the action exercise', async t=>{
  const request=t.mock.method(globalThis,'fetch',assert.fail)
  for(const origin of ['http://localhost:49000','https://example.invalid',site+'/',site+'?t=1',
    'http://127.0.0.1:4186','http://127.0.0.1:4196','http://127.0.0.1:65536']) {
    await assert.rejects(verifyActions({site:origin,owns:()=>true}),{code:'ACTION_ORIGIN'})
  }
  await assert.rejects(verifyActions({site}),{code:'ACTION_OWNERSHIP'})
  await assert.rejects(verifyActions({site,owns:()=>false}),{code:'ACTION_OWNERSHIP'})
  assert.equal(request.mock.callCount(),0)
})

test('the demo and owner are rechecked before dispatching exercises', async t=>{
  const request=t.mock.method(globalThis,'fetch', async ()=>Response.json({demo:false},
    {headers:{'x-swan-handler':'node'}}))
  await assert.rejects(verifyActions({site,owns:()=>true}),{code:'ACTION_ENVIRONMENT'})
  request.mock.mockImplementation(async ()=>Response.json({demo:true},{headers:{'x-swan-handler':'node'}}))
  let calls=0
  await assert.rejects(verifyActions({site,owns:()=>++calls<=2}),{code:'ACTION_STOPPED'})
  assert.equal(request.mock.callCount(),2)
  for (const {arguments:[url,opts]} of request.mock.calls) {
    assert.equal(url,site+'/api/policy')
    assert.equal(opts.method,'GET')
    assert.equal(opts.redirect,'error')
  }
})

test('all 148 (method, route, action) results need a denial and a separate success',()=>{
  const plan=actionPlan(ledger), keys=new Set(plan.keys())
  assert.deepEqual(coverage(plan,keys,keys),{denied:148,succeeded:148,routes:23})
  assert.equal(plan.get('/api/admin/member temporary').denied, 401)
  assert.equal(plan.get('/api/reset temporary').denied, 410)
  const denied=new Set(keys), successful=new Set(keys)
  denied.delete('/api/desk save')
  successful.delete('/api/studio save')
  denied.add('/api/new save')
  successful.add('/api/unknown save')
  assert.throws(()=>coverage(plan,denied,keys),{code:'ACTION_MISSING_REFUSAL'})
  assert.throws(()=>coverage(plan,keys,successful),{code:'ACTION_MISSING_SUCCESS'})
  assert.equal([...plan.values()].filter(item=>item.denied===400).length,5)
})

test('new or repeated actions and method changes require explicit review',()=>{
  for(const edit of [
    route=>route.actions.push(route.actions[0]),
    route=>route.actions.push('future'),
    route=>route.actionMethod='GET',
    route=>route.path='/api/../outside',
  ]) {
    const copy=structuredClone(ledger)
    edit(copy.routes.find(route=>route.actions.length))
    assert.throws(()=>actionPlan(copy),/Synthetic action comparison failed/)
  }
})

test('the first refusal cannot look like a success or include private fields',async t=>{
  const mock=t.mock.method(globalThis,'fetch')
  for (const [status,body] of [[200,{ok:true}],[401,{error:'SYNTHETIC',detail:'SYNTHETIC'}]]) {
    let calls=0
    const headers={'x-swan-handler':'node'}
    mock.mock.mockImplementation(async()=>++calls===1 ?
      Response.json({demo:true},{headers}) : Response.json(body,{status,headers}))
    await assert.rejects(verifyActions({site,owns:()=>true}),error=>
      error.code.startsWith('ACTION_') && !error.message.includes('SYNTHETIC'))
    assert.equal(calls,2)
  }
})
