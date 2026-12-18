import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { transformWithOxc } from 'vite'
import * as project from '../src/site/space/lab-project.ts'
import { words } from '../src/site/space/words.ts'
import { copyFor } from '../src/site/space/lex.ts'
import { labWords } from '../src/site/space/lab-words.ts'
import { writing } from '../src/site/space/writing.ts'
import { DEFAULT_LOCALE, localeFromParam, localizedPath } from '../src/site/i18n.ts'

// Run the component callbacks without opening a server, a real session or a database.
// Children are inert elements. Each render explicitly runs changed effects and cleanup.
async function fixture(file,entry,overrides={},storage=new Map()){
  const path=new URL('../src/site/space/'+file,import.meta.url)
  const {code}=await transformWithOxc(readFileSync(path,'utf8'),file,{jsx:{runtime:'automatic'}})
  const slots=[],effects=[],listeners=new Map()
  let index=0
  function useState(initial){
    const i=index++
    if(!(i in slots))slots[i]=typeof initial==='function'?initial():initial
    return [slots[i],next=>{slots[i]=typeof next==='function'?next(slots[i]):next}]
  }
  function useEffect(setup,deps){
    const i=index++,old=slots[i]
    if(old&&deps?.every((v,j)=>v===old.deps[j]))return
    effects.push(()=>{old?.cleanup?.();slots[i]={deps,cleanup:setup()}})
  }
  const jsx=(type,props)=>({type,props})
  const scope={
    ...project,words,writing,copyFor,labWords,DEFAULT_LOCALE,localeFromParam,localizedPath,
    useState,useEffect,useLayoutEffect:useEffect,useRef:value=>useState(()=>({current:value}))[0],
    memo:x=>x,useMemo:fn=>fn(),useCallback:fn=>fn,_jsx:jsx,_jsxs:jsx,_Fragment:'fragment',
    sessionStorage:{
      get length(){return storage.size},
      key:i=>[...storage.keys()][i]??null,
      getItem:k=>storage.get(k)??null,
      setItem:(k,v)=>storage.set(k,v),
      removeItem:k=>storage.delete(k),
    },
    window:{addEventListener:(k,v)=>listeners.set(k,v),removeEventListener:k=>listeners.delete(k),
      requestAnimationFrame:fn=>fn(),setTimeout:()=>1,clearTimeout:()=>{}},
    ...overrides,
  }
  const source=code.replace(/^import .*;$/gm,line=>{
    for(const name of line.match(/\{(.*)\}/)?.[1].split(',')??[]){
      const key=name.trim().split(' as ').at(-1)
      if(!(key in scope))scope[key]=key
    }
    return ''
  }).replace(/^export /gm,'')
  const component=runInNewContext(source+'\n'+entry,scope)
  function render(...args){
    index=0
    const view=component(...args)
    if(view?.props?.ref&&overrides.host)view.props.ref.current=overrides.host
    for(const run of effects.splice(0))run()
    return view
  }
  return {render,listeners,storage,scope}
}

function elements(node){
  if(Array.isArray(node))return node.flatMap(elements)
  return node?.props?[node,...elements(node.props.children)]:[]
}
const props=(node,type)=>elements(node).find(x=>x.type===type)?.props

test('first save transfers newer input before navigation and later saves do not suppress pagehide',async()=>{
  const {render,storage,listeners}=await fixture('lab-draft.ts','useLabDraft')
  const draft=(key,code,dirty=true)=>render('alice',key,{form:{code,rights:true},amount:'3'},dirty,false)
  const read=k=>JSON.parse(storage.get('swan:studio:alice:'+k)??'null')
  const work='work:one'
  const first=draft('new','first')
  listeners.get('pagehide')()
  draft('new','still typing')
  first.saved('one',false)
  assert.equal(read(work).form.code,'still typing')
  assert.equal(read(work).form.rights,undefined)
  const second=draft(work,'still typing')
  assert.equal(read('new'),null)
  second.saved('one',true)
  draft(work,'still typing',false)
  assert.equal(read(work),null)
  const third=draft(work,'third')
  listeners.get('pagehide')()
  assert.equal(read(work).form.code,'third')
  draft(work,'newer')
  third.saved('one',false)
  assert.equal(read(work).form.code,'newer')
  draft(work,'newer').clear()
  draft(work,'newer',false)
  assert.equal(read(work),null)
  draft(work,'after discard')
  listeners.get('pagehide')()
  assert.equal(read(work).form.code,'after discard')
})

test('an edit made while the request is in flight stays dirty on both initial and repeat saves',async()=>{
  const saves=[]
  let complete
  const location={hash:'#new'}
  const {render}=await fixture('editor.tsx','FormEditor',{
    AbortController,useTheme:()=>['light'],useData:()=>({}),useLabFullscreen:()=>({}),
    useLabDraft:()=>({saved:(id,clean)=>saves.push([id,clean])}),
    api:()=>new Promise(resolve=>{complete=resolve}),
    location,window:{addEventListener(){},removeEventListener(){},setTimeout(){},clearTimeout(){},
      history:{replaceState:(_,__,hash)=>{location.hash=hash}}},
  })
  const view=()=>render({locale:'en',account:'alice',access:{}})
  const type=source=>props(view(),'LabEditor').update(source)
  const save=()=>props(view(),'form').onSubmit({preventDefault(){},nativeEvent:{}})
  type('a')
  for(const [version,next] of [[1,'b'],[2,'c'],[3,null]]){
    const inFlight=save()
    if(next)type(next)
    complete({version,id:'one',updated:10})
    await inFlight
    assert.equal(location.hash,'#edit=one')
    assert.equal(props(view(),'LabEditor').code,next??'c')
  }
  assert.deepEqual(saves,[['one',false],['one',false],['one',true]])
})

test('account deletion is scoped to its dialog and user, with legacy signed-out recovery',async()=>{
  const key='swan:pending-close'
  const record={account:'alice',cancelToken:'example',dueAt:Date.now()+86400000,graceHours:24}
  const stubs={useTask:()=>({clear:()=>{}}),useData:()=>({data:{policy:{email:true}}}),recoveryWords:()=>({})}
  const {render,storage}=await fixture('security.tsx','AccountSafety',stubs)
  storage.set(key,JSON.stringify(record))
  const view=(id='alice')=>render({locale:'en',desk:{user:{id}}})
  const open=title=>elements(view()).find(n=>n.type==='Action'&&n.props.children===title).props.click()
  for(const name of ['Verify email','Change password','Export personal data']){
    open(name)
    const dialog=props(view(),'Dialog')
    assert.equal(dialog.title,name)
    assert.ok(props(dialog.children,'form'))
    dialog.onClose()
    assert.equal(props(view(),'Dialog'),undefined)
  }
  open('Delete account')
  assert.equal(props(view(),'code').children,'example')
  assert.equal(props(view('bob'),'code'),undefined)
  assert.equal(JSON.parse(storage.get(key)).account,'alice')
  const guest=await fixture('security.tsx','Recover',stubs)
  guest.storage.set(key,JSON.stringify({...record,account:undefined}))
  guest.render({locale:'en'})
  assert.ok(elements(guest.render({locale:'en'})).some(n=>n.props.children==='Cancel deletion now'))
})

test('textarea offsets, line jumps and highlights use LF while downloads keep original line endings',async()=>{
  const {render}=await fixture('lab-editor.tsx','LabEditor')
  const code='x😃\r\nYY\rthird\nlast\r'
  const view=issue=>render({code,locale:'en',issue,work:{}})
  const first=view()
  const textarea=props(first,'textarea')
  assert.equal(textarea.value,'x😃\nYY\nthird\nlast\n')
  assert.equal(elements(first).find(n=>n.props.source)?.props.source().project.files[0].content,code)
  let range
  textarea.ref.current={focus(){},setSelectionRange:(...args)=>{range=args},scrollTo(){},scrollIntoView(){}}
  const next=view({line:3})
  assert.deepEqual(range,[7,12])
  props(next,'textarea').onKeyDown({ctrlKey:true,key:'g',nativeEvent:{},preventDefault(){}})
  const number=elements(view()).find(n=>n.props.type==='number').props
  assert.equal(number.max,5)
  number.onChange({currentTarget:{value:'5'}})
  elements(view()).find(n=>n.props.type==='number').props.onKeyDown({key:'Enter',nativeEvent:{},preventDefault(){}})
  assert.deepEqual(range,[18,18])
})

test('dialog requires a matching backdrop press, release and click and keeps localized glass controls',async()=>{
  const document={documentElement:{lang:'en'},body:{style:{}}}
  const {render,listeners}=await fixture('preview.tsx','Dialog',{document,host:{showModal(){},close(){}}})
  let closed=0
  const view=()=>render({title:'Test',onClose:()=>closed++})
  for(const lang of ['zh','en','ko','ja','tr']){
    document.documentElement.lang=lang
    assert.equal(props(view(),'GlassButton')['aria-label'],words(lang).close)
  }
  const dialog=view().props
  const box={getBoundingClientRect:()=>({left:50,top:50,right:150,bottom:150})}
  const e={currentTarget:box,target:box,isPrimary:true,pointerId:4,button:0,clientX:1,clientY:1,detail:1,nativeEvent:{pointerId:4}}
  for(const reset of [dialog.onPointerCancel,dialog.onLostPointerCapture,listeners.get('blur')]){
    dialog.onPointerDownCapture(e);reset();dialog.onPointerUpCapture(e);dialog.onClick(e)
  }
  for(const invalid of [{target:{}},{pointerId:5},{isPrimary:false},{button:2},{clientX:75,clientY:75}]){
    dialog.onPointerDownCapture({...e,...invalid});dialog.onPointerUpCapture(e);dialog.onClick(e)
    dialog.onPointerDownCapture(e);dialog.onPointerUpCapture({...e,...invalid});dialog.onClick(e)
  }
  assert.equal(closed,0)
  dialog.onPointerDownCapture(e);dialog.onPointerUpCapture(e);dialog.onClick(e);dialog.onClick(e)
  assert.equal(closed,1)
})

test('local draft persists base version, advances on in-flight save, and isolates accounts and works',async()=>{
  const {render,storage,listeners}=await fixture('lab-draft.ts','useLabDraft')
  const baseForm={kind:'component',origin:'original',title:'T',credit:'C',author:'',tags:'',source:'',changes:'',description:'D',category:'cards',license:'MIT',format:'html',ai:false,included:false,code:'v1-edit'}
  const draft=(account,key,code,version,dirty=true)=>render(account,key,{form:{...baseForm,code},amount:'',version},dirty,false)
  const read=(account,k)=>JSON.parse(storage.get('swan:studio:'+account+':'+k)??'null')

  // v1 修改离开后记录 version: 1
  const a=draft('alice','work:w1','v1-local',1)
  listeners.get('pagehide')()
  assert.equal(read('alice','work:w1').version,1)
  assert.equal(read('alice','work:w1').form.code,'v1-local')

  // 首次/后续保存期间继续输入，未提交文字保留且基准推进到上次成功版本
  draft('alice','work:w1','typing-after-v2',1)
  a.saved('w1',false,2)
  assert.equal(read('alice','work:w1').form.code,'typing-after-v2')
  assert.equal(read('alice','work:w1').version,2)

  // 不同账号与不同作品隔离
  assert.equal(read('bob','work:w1'),null)
  assert.equal(read('alice','work:w2'),null)
})

test('edits after applying generated v2 survive a tab reload and conflict only with a newer server version',async()=>{
  const key='swan:studio:alice:work:w1'
  const base={id:'w1',status:'draft',updated:10,picture:false,kind:'component',origin:'original',title:'Work',
    credit:'Alice',author:'',tags:'',source:'',changes:'',description:'Desc',category:'cards',license:'MIT',format:'code',ai:false}
  const model=await fixture('model.ts','()=>({formats,licenses,kinds,origins})')
  async function open(version,code,storage=new Map()){
    const requests=[]
    const draft=await fixture('lab-draft.ts','useLabDraft',model.render(),storage)
    const {render}=await fixture('editor.tsx','FormEditor',{
      useLabDraft:draft.render,useTheme:()=>['light'],useData:()=>({}),useLabFullscreen:()=>({}),
      location:{hash:'#edit=w1'},
      api:async(_url,body)=>{requests.push(body);return {...base,version:version+1}},
    })
    const seed={...base,version,code}
    const view=()=>render({locale:'en',account:'alice',access:{},id:base.id,seed})
    function hide(){
      draft.listeners.get('pagehide')()
      return JSON.parse(storage.get(key))
    }
    return {view,hide,requests,storage}
  }
  const first=await open(1,'initial')
  const generation=props(first.view(),'LabGeneration')
  assert.equal(generation.beginApply(),true)
  generation.onSaved({...base,version:2},'generated')
  generation.endApply()
  const editor=props(first.view(),'LabEditor')
  assert.equal(editor.code,'generated')
  assert.equal(editor.version,2)
  editor.update('local edit')
  first.view()
  const cached=first.hide()
  assert.equal(cached.version,2)
  assert.equal(cached.form.code,'local edit')

  // Start both reload scenarios from the same cached edit.
  for(const version of [2,3]){
    const {view,hide,requests,storage}=await open(version,version===2?'generated':'remote edit',new Map(first.storage))
    elements(view()).find(n=>n.type==='GlassButton'&&n.props.children===labWords('en').restore).props.onClick()
    const restored=view()
    assert.equal(props(restored,'LabEditor').code,'local edit')
    assert.equal(props(restored,'Dialog')?.title,version===3?writing('en').saveConflict:undefined)
    await props(restored,'form').onSubmit({preventDefault(){},nativeEvent:{}})
    if(version===2){
      assert.equal(requests.length,1)
      assert.equal(requests[0].id,'w1')
      assert.equal(requests[0].version,2)
      assert.equal(requests[0].work.code,'local edit')
      view()
      assert.equal(storage.has(key),false)
    }else{
      assert.equal(requests.length,0)
      assert.deepEqual(hide(),cached)
    }
  }
})

test('recovering a stale v1 or versionless draft against server v2 enters conflict and never submits v2 with old content',async()=>{
  const baseForm={kind:'component',origin:'original',title:'Work',credit:'Alice',author:'',tags:'',source:'',changes:'',description:'Desc',category:'cards',license:'MIT',format:'html',ai:false,included:false}
  const serverV2={id:'w1',version:2,status:'draft',updated:20,price:0,...baseForm,code:'server-v2-code'}

  for(const cachedVersion of [1,undefined]){
    const requests=[]
    let recovery={form:{...baseForm,code:'stale-v1-code'},amount:'',cover:undefined,coverStatus:undefined,...(cachedVersion!==undefined?{version:cachedVersion}:{})}
    const location={hash:'#edit=w1'}
    const {render}=await fixture('editor.tsx','FormEditor',{
      AbortController,useTheme:()=>['light'],useData:()=>({}),useLabFullscreen:()=>({}),
      useLabDraft:()=>({recovery,status:undefined,close:()=>{recovery=undefined},clear:()=>{recovery=undefined},saved(){}}),
      api:(_url,body)=>{requests.push(body);return Promise.resolve({id:'w1',version:3,updated:30})},
      location,window:{addEventListener(){},removeEventListener(){},setTimeout(){},clearTimeout(){},
        history:{replaceState:(_,__,hash)=>{location.hash=hash}}},
    })
    const view=()=>render({locale:'en',account:'alice',access:{},id:'w1',seed:serverV2})
    // 1. 恢复旧草稿 -> 保留旧输入并进入冲突态
    const restoreBtn=elements(view()).find(n=>n.type==='GlassButton'&&n.props.children===labWords('en').restore)
    restoreBtn.props.onClick()
    const afterRecover=view()
    assert.equal(props(afterRecover,'LabEditor').code,'stale-v1-code')
    const conflictDialog=elements(afterRecover).find(n=>n.type==='Dialog'&&n.props.title===writing('en').saveConflict)
    assert.ok(conflictDialog,'恢复过期/无版本草稿后应弹出冲突对话框')

    // 2. 取消冲突（继续编辑）后尝试普通保存 -> 不应提交 version:2 + stale-v1-code
    const keepBtn=elements(conflictDialog).find(n=>n.type==='GlassButton'&&n.props.children===writing('en').keepEditing)
    keepBtn.props.onClick()
    await props(view(),'form').onSubmit({preventDefault(){},nativeEvent:{}})
    assert.equal(requests.length,0,'冲突未解决前普通保存不能携带 v2 版本提交旧内容')

    // 3. 另存为副本 -> 不带原 id/version，保护原作品 v2
    const copyBtn=elements(view()).find(n=>n.type==='GlassButton'&&n.props.children===writing('en').copyDraft)
    await copyBtn.props.onClick()
    assert.equal(requests.length,1)
    assert.equal(requests[0].id,undefined)
    assert.equal(requests[0].version,undefined)
    assert.equal(requests[0].work.code,'stale-v1-code')
  }

  // 同版本 v2 恢复 -> 正常保存且请求携带 version:2 与恢复内容
  const sameRequests=[]
  let sameRecovery={form:{...baseForm,code:'same-v2-local'},amount:'',version:2}
  const location={hash:'#edit=w1'}
  const {render:renderSame}=await fixture('editor.tsx','FormEditor',{
    AbortController,useTheme:()=>['light'],useData:()=>({}),useLabFullscreen:()=>({}),
    useLabDraft:()=>({recovery:sameRecovery,status:undefined,close:()=>{sameRecovery=undefined},clear:()=>{sameRecovery=undefined},saved(){}}),
    api:(_url,body)=>{sameRequests.push(body);return Promise.resolve({id:'w1',version:3,updated:30})},
    location,window:{addEventListener(){},removeEventListener(){},setTimeout(){},clearTimeout(){},
      history:{replaceState:(_,__,hash)=>{location.hash=hash}}},
  })
  const viewSame=()=>renderSame({locale:'en',account:'alice',access:{},id:'w1',seed:serverV2})
  elements(viewSame()).find(n=>n.type==='GlassButton'&&n.props.children===labWords('en').restore).props.onClick()
  assert.equal(elements(viewSame()).find(n=>n.type==='Dialog'&&n.props.title===writing('en').saveConflict),undefined)
  await props(viewSame(),'form').onSubmit({preventDefault(){},nativeEvent:{}})
  assert.equal(sameRequests.length,1)
  assert.equal(sameRequests[0].id,'w1')
  assert.equal(sameRequests[0].version,2)
  assert.equal(sameRequests[0].work.code,'same-v2-local')
})

test('switching accounts clears other prefix-adjacent drafts while keeping unrelated keys and blocking stale saves after sign-out',async()=>{
  const keysOf=map=>[...map.keys()].sort()
  const unrelated=['swan:locale','swan:theme']
  const baseForm={kind:'component',origin:'original',title:'T',credit:'C',author:'',tags:'',source:'',changes:'',description:'D',category:'cards',license:'MIT',format:'html',ai:false,included:false}

  const storage=new Map([
    ['swan:theme','dark'],
    ['swan:locale','zh'],
  ])
  const pagehideHandlers=[]
  const activeTimers=new Map()
  let nextTimer=1
  const windowStub={
    addEventListener:(type,fn)=>{if(type==='pagehide')pagehideHandlers.push(fn)},
    removeEventListener:(type,fn)=>{
      if(type!=='pagehide')return
      const i=pagehideHandlers.lastIndexOf(fn)
      if(i>=0)pagehideHandlers.splice(i,1)
    },
    requestAnimationFrame:fn=>fn(),
    setTimeout:fn=>{
      const id=nextTimer++
      activeTimers.set(id,fn)
      return id
    },
    clearTimeout:id=>{activeTimers.delete(id)},
  }
  const flushTimers=()=>{
    for(const [id,fn] of [...activeTimers.entries()]){
      activeTimers.delete(id)
      fn()
    }
  }

  const {render,scope}=await fixture('lab-draft.ts','useLabDraft',{window:windowStub},storage)
  const writeDraft=(account,keyPart,code)=>{
    render(account,keyPart,{form:{...baseForm,code},amount:''},true,false)
    flushTimers()
  }

  // 1. 准备账号 a 和 ab 的新建、编辑、二创草稿与无关偏好
  writeDraft('a','new','draft-a-new')
  writeDraft('a','work:w1','draft-a-work')
  writeDraft('a','remix:r1','draft-a-remix')
  writeDraft('ab','new','draft-ab-new')
  writeDraft('ab','work:w2','draft-ab-work')
  writeDraft('ab','remix:r2','draft-ab-remix')

  assert.deepEqual(keysOf(storage),[
    'swan:locale',
    'swan:studio:a:new',
    'swan:studio:a:remix:r1',
    'swan:studio:a:work:w1',
    'swan:studio:ab:new',
    'swan:studio:ab:remix:r2',
    'swan:studio:ab:work:w2',
    'swan:theme',
  ])

  // 2. 切换到 ab：仅保留 ab 的草稿与无关偏好，前缀相邻的 a 草稿全部清理
  scope.clearOtherDrafts('ab')
  assert.deepEqual(keysOf(storage),[
    'swan:locale',
    'swan:studio:ab:new',
    'swan:studio:ab:remix:r2',
    'swan:studio:ab:work:w2',
    'swan:theme',
  ])

  // 3. 在 ab 下产生新的未落盘编辑，捕获挂起的 pagehide 与延迟保存回调
  render('ab','work:w2',{form:{...baseForm,code:'draft-ab-pending'},amount:''},true,false)
  const stalePagehide=[...pagehideHandlers]
  const staleTimers=[...activeTimers.values()]
  assert.ok(stalePagehide.length>0,'应注册 pagehide 保存回调')
  assert.ok(staleTimers.length>0,'应排队延迟保存定时器')

  // 4. 退出登录：清理全部草稿，仅保留无关偏好；再触发旧 pagehide 与延迟保存不得复写
  scope.clearOtherDrafts(null)
  assert.deepEqual(keysOf(storage),unrelated)

  for(const fn of stalePagehide)fn()
  for(const fn of staleTimers)fn()
  assert.deepEqual(keysOf(storage),unrelated)

  // 5. 反向前缀边界验证：准备 a 与 ab 草稿，切到 a 时 ab 不被误保留
  const reverseStorage=new Map([
    ['swan:theme','light'],
    ['swan:studio:a:new','{}'],
    ['swan:studio:a:work:w1','{}'],
    ['swan:studio:a:remix:r1','{}'],
    ['swan:studio:ab:new','{}'],
    ['swan:studio:ab:work:w2','{}'],
    ['swan:studio:ab:remix:r2','{}'],
  ])
  const reverse=await fixture('lab-draft.ts','useLabDraft',{},reverseStorage)
  reverse.scope.clearOtherDrafts('a')
  assert.deepEqual(keysOf(reverseStorage),[
    'swan:studio:a:new',
    'swan:studio:a:remix:r1',
    'swan:studio:a:work:w1',
    'swan:theme',
  ])
})
