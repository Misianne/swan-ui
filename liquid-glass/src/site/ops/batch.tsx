import { memo, useCallback, useMemo, useState } from 'react'
import { GlassButton, GlassButtonGroup, GlassButtonGroupItem, GlassButtonGroupSeparator, GlassTabs } from '@/components/liquid-glass'
import { api, ApiIssue } from '../space/model'
import { Dialog } from '../space/preview'
import { Icon } from '../space/controls'
import { categories, type Category } from '../collection/classify'
import { Pill, type Management } from './management'
import './batch.css'

const names={new:'可加入',duplicate:'重复',unknown:'来源问题',invalid:'格式问题'}
type Result={index:number;state:keyof typeof names;reason:string;source?:string;title?:string;domain?:string;category?:Category}
type Review={entries:Result[];signature:string}
type Tab='all'|'new'|'skip'
const tabs={all:'全部',new:'可加入',skip:'已跳过'}
const ResultRow=memo(function ResultRow({entry:v,on,busy,toggle}:{
  entry:Result;on:boolean;busy:boolean;toggle:(index:number)=>void
}){
  const valid=v.state==='new'
  return <div className="ob-row">
    {valid?<button role="checkbox" aria-checked={on} aria-label={'选择第 '+v.index+' 行'} disabled={busy} className="ob-check"
      onClick={()=>toggle(v.index)}>{on&&<Icon name="check" size={14}/>}</button>:
      <span className="ob-index">{v.index}</span>}
    <div><b dir="auto">{v.title||v.domain||'第 '+v.index+' 行'}</b>
      {v.category&&<small>{v.domain} · {categories[v.category]?.zh}</small>}
      {v.reason&&!v.title&&<small>{v.reason}</small>}
      {v.source&&<a href={v.source} target="_blank" rel="noreferrer noopener">{v.source} ↗</a>}</div>
    <Pill tone={valid?'ok':v.state==='duplicate'?'quiet':'warn'}>{names[v.state]}</Pill>
  </div>
})

export function Batch({ops,done,close}:{ops:Management;done:()=>void;close:()=>void}){
  const [lines,write]=useState('')
  const [data,show]=useState<Review>()
  const [checked,select]=useState<number[]>([])
  const [filter,view]=useState<Tab>('all')
  const [busy,set]=useState(false)
  const [error,warn]=useState('')
  const total=useMemo(()=>lines.split(/\r\n?|\n/).filter(v=>v.trim()).length,[lines])
  const allowed=useMemo(()=>data?.entries.filter(v=>v.state==='new').map(v=>v.index)||[],[data])
  const checkedIds=useMemo(()=>new Set(checked),[checked])
  const toggle=useCallback((index:number)=>select(ids=>ids.includes(index)?ids.filter(id=>id!==index):[...ids,index]),[])
  const counts={all:total,new:allowed.length,skip:total-allowed.length}
  function back(){show(undefined);view('all');warn('')}
  async function run(){
    if(busy)return
    set(true);warn('')
    try{
      const url='/api/admin/curate'
      if(data){
        const v=await api<{added:number}>(url,{action:'batch',lines,signature:data.signature,selected:checked},ops.account)
        ops.notify('已加入 '+v.added+' 条候选，等待整理送审')
        done()
      }else{
        const preview=await api<Review>(url,{action:'inspect',lines},ops.account)
        show(preview);select(preview.entries.filter(v=>v.state==='new').map(v=>v.index))
      }
    }catch(e){
      if(e instanceof ApiIssue&&e.status===409)back()
      warn(e instanceof ApiIssue?e.message:'未完成，请检查网络或稍后重试。')
    }finally{set(false)}
  }
  return <Dialog wide title={data?'核对候选':'批量添加候选'} onClose={()=>{if(!busy)close()}}>
    <div className="sp-form ob-batch">
      {!data?<><p>每行一个公开 HTTPS 链接。也可以从表格复制三列，用制表符分隔链接、标题和备注。每批最多 100 行。</p>
        <label>原站链接
          <textarea value={lines} disabled={busy} maxLength={65000} rows={8} onChange={e=>{write(e.target.value);warn('')}}
            placeholder={'https://ui.shadcn.com/docs/components/radix/button\t按钮\t交互细节\nhttps://reactbits.dev/animations/click-spark'}/>
        </label>
        <div className="ob-footnote"><span>只检查链接与本站收录记录，不访问外站。请勿粘贴私密链接。</span>
          <strong data-error={total>100||undefined}>{total} / 100</strong></div></>:<>
        <div className="ob-tools">
          <div className="ob-filter">
            <GlassTabs aria-label="筛选检查结果" size="sm" value={filter} onValueChange={view}
              options={(Object.keys(tabs) as Tab[]).map(value=>({value,label:tabs[value]+' '+counts[value]}))}/>
          </div>
          {!!allowed.length&&filter!=='skip'&&<GlassButton size="sm" disabled={busy} onClick={()=>select(checked.length===allowed.length?[]:allowed)}>
            {checked.length===allowed.length?'取消全选':'全选可加入项'}</GlassButton>}
        </div>
        <div className="ob-scroll" role="group" aria-label="链接检查结果" tabIndex={0}>
          {data.entries.filter(v=>filter==='all'||(filter==='new')===(v.state==='new')).map(v=>
            <ResultRow key={v.index} entry={v} on={checkedIds.has(v.index)} busy={busy} toggle={toggle}/>)}
          {counts[filter]===0&&<p>该筛选下没有链接</p>}
        </div>
        <p>只加入勾选的候选。未登记或暂停的域名可在 <a className="pm-link" href="#manage/channels" target="_blank" rel="noopener">来源管理 ↗</a> 处理后重新检查。</p>
      </>}
      {error&&<div className="pm-issue" role="alert">{error}</div>}
      <footer>
        <GlassButtonGroup className="ops-toolbar" aria-label="候选批量操作" disabled={busy} tempo="quick">
          <GlassButtonGroupItem onClick={data?back:close}>{data?'返回编辑':'取消'}</GlassButtonGroupItem>
          <GlassButtonGroupSeparator/>
          <GlassButtonGroupItem disabled={data?!checked.length:!total||total>100}
            onClick={()=>void run()}>{busy?'处理中…':data?'加入候选池 · '+checked.length:'检查链接'}</GlassButtonGroupItem>
        </GlassButtonGroup>
      </footer>
    </div>
  </Dialog>
}
