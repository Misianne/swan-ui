import { SwanSelect } from '@/site/controls/choice'
import { useState,useEffect } from 'react'
import { Icon } from '../space/controls'
import { type Management } from './management'
import { Curate } from './curation'
import { Claims,Badges } from './trust'
import { Delivery,Business } from './commercial'
import { Today, Readiness } from './operations-center'
import { StaffFeedback } from '../space/feedback'
import { Features } from './features'
import { Recommendations } from './recommend'
import './platform.css'

const sections=[
  {label:'日常处理',items:[
    ['today','今日待办','day','dashboard.read'],['feedback','反馈收件箱','feedback','support.read'],
  ]},
  {label:'内容运营',items:[
    ['curate','全球候选池','works','content.read'],['channels','来源管理','folder','content.read'],
    ['picks','编辑精选','star','content.read'],['features','首页专题','albums','content.read'],
    ['recommend','相关推荐','network','recommend.read'],
  ]},
  {label:'审核',items:[
    ['badges','设计师认证','profile','review.read'],['cases','版权与申诉','rights','review.read'],
  ]},
  {label:'站点管理',items:[
    ['readiness','上线检查','launch','owner'],['delivery','邮件与隐私','security','owner'],
    ['business','定价与结算','wallet','finance.read'],
  ]},
] as const
function selected(){
  return location.hash.split('/')[1]||'curate'
}
export function Platform(props:Management){
  const [part,change]=useState(selected)
  useEffect(()=>{
    const update=()=>change(selected())
    window.addEventListener('hashchange',update)
    return ()=>window.removeEventListener('hashchange',update)
  },[])
  const permitted=(permission:string)=>props.owner||(
    props.permissions
      ?props.permissions.includes('*')||props.permissions.includes(permission)
      :permission!=='owner'
  )
  const groups=sections.map(({label,items})=>({label,items:items.filter(entry=>permitted(entry[3]))}))
  const menu=groups.flatMap(group=>group.items)
  const current=menu.find(([key])=>part===key)??menu[0]
  const tab=current?.[0]??'today'
  useEffect(()=>{
    if (!current || part===tab || location.hash.split('/')[1]!==part) return
    history.replaceState(history.state,'','#manage/'+tab)
    change(tab)
    props.notify('当前身份无法访问原栏目，已返回'+current[1]+'。')
  },[part,tab,current,props.notify])
  return <section className="pm-base">
    <div className="pm-sidebar">
      <div className="pm-title">
        <h1>平台运营</h1>
        <a href="/" target="_blank" rel="noreferrer" aria-label="访问网站" data-swan-hint="访问网站"><Icon name="out"/></a>
      </div>
      <nav className="pm-menu" aria-label="平台运营">
        {groups.map(({label,items})=>items.length>0&&<div key={label} role="group" aria-label={label}>
          {items.map(([key,title,icon])=><a key={key} aria-current={tab===key?'page':undefined} href={'#manage/'+key}>
            <Icon name={icon} size={17}/>{title}</a>)}
        </div>)}
      </nav>
      <SwanSelect className="pm-jump" leading={current&&<Icon name={current[2]}/>} aria-label="平台运营" value={tab}
        onValueChange={value=>location.hash='manage/'+value}>
        {menu.map(([k,name])=><option value={k} key={k}>{name}</option>)}
      </SwanSelect>
    </div>
    <div key={tab} className="pm-content">
      {tab==='today'?<Today {...props}/>:tab==='feedback'?<StaffFeedback {...props}/>:tab==='readiness'?<Readiness {...props}/>:
        tab==='recommend'?<Recommendations {...props}/>:tab==='features'?<Features {...props}/>:
        tab==='cases'?<Claims {...props}/>:tab==='badges'?<Badges {...props}/>:
        tab==='business'?<Business {...props}/>:tab==='delivery'?<Delivery {...props}/>:<Curate {...props} tab={tab}/>}
    </div>
  </section>
}
