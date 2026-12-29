import {reobserve,notPosted,usableFrame} from './reobserve.mjs'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { prepareStep } from './vision.mjs'
import { canRelocate } from './realtime.mjs'

const norm=s=>s?.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu,' ')??''
const unique=items=>items.length===1?items[0]:undefined
const fieldRole=/^AX(TextField|TextArea|ComboBox)$/
const searchName=/(?:搜索|搜寻|查询|search|查找|检索|検索)/iu
const sensitive=/登录|授权|删除|付款|支付|下载|发送|允许|注册|购买|sign in|download|delete|purchase|allow|authorize/iu

export function searchField(page){
  const fields=page.items.filter(x=>fieldRole.test(x.role)&&searchName.test(x.text)&&!sensitive.test(x.text))
  return unique(fields.filter(x=>x.focused))??unique(fields)
}

export function submitButton(page,field){
  const buttons=page.items.filter(x=>x.role==='AXButton' && searchName.test(x.text) &&
    !/举报|投诉|反馈|report|按图|语音|图片|图像|历史|建议|设置|voice|image|history|settings|suggest/i.test(x.text) &&
    !sensitive.test(x.text) && x.at[1]>=field.at[1]-10 && Math.abs(x.at[0]-field.at[0])<480)
  return unique(buttons.filter(x=>norm(x.text)===norm(field.text)))??
    unique(buttons.filter(x=>norm(x.text).endsWith(norm(field.text))))??unique(buttons)
}

// Match result headings to their own visible link, not to nearby utility
// links, translations, sidebar text or advertisements.
export function resultLinks(page){
  const links=page.items.filter(x=>x.role==='AXLink'&&x.destination&&x.text)
  const rows=[]
  for(const h of page.items.filter(x=>x.role==='AXHeading'&&x.text).sort((a,b)=>a.at[1]-b.at[1])){
    const link=unique(links.filter(l=>norm(l.text).startsWith(norm(h.text)) &&
      Math.abs(l.at[1]-h.at[1])<44 && Math.abs(l.at[0]-h.at[0])<180))
    if(!link || rows.some(r=>r.destination===link.destination))continue
    if(rows.length && h.at[0]>rows[0].at[0]+440)continue
    rows.push({...h,destination:link.destination,host:link.host})
  }
  return rows
}

function destinationReached(page,link){
  if(page.id===link.destination)return true
  const title=norm(page.title)
  const words=norm(link.text).split(/[|｜—–]/u).map(x=>x.trim()).filter(x=>x.length>=2)
  return words.some(word=>title.includes(word)) && page.items.some(x=>x.role==='AXHeading'&&
    words.some(word=>norm(x.text).includes(word)))
}

// A phase only advances on an observed postcondition. No click/key/type is
// retried after dispatch, even on a slow navigation or lost receipt.
export async function runSearch(send,job,task,signal,progress,trace,caption=()=>{},sleep=delay){
  const {page,query,rank,title,demo}=task
  const host=new URL(page.goal).hostname.replace(/^www\./,'')
  const expectedHost=s=>s===host||s.endsWith('.'+host)
  const request=fields=>{signal.throwIfAborted();return send({...fields,web:true,expected:query,ocr:false,image:true})}
  let completed=0,state,owner,windowID,displayID
  const report=(status,answer)=>({status,completed,answer})
  const stop=status=>{throw Object.assign(Error(status),{webStatus:status})}
  const observe=async()=>{
    const read=()=>request({op:'observe'})
    state=windowID==null?await read():await reobserve(read,{signal,bundle:owner,windowID,displayID,
      previous:state.frame,onWait:()=>trace('repair',{step:completed+1,takeover:true})})
  }
  const check=()=>{
    signal.throwIfAborted()
    if(state.userCorrection!==undefined || state.partialInput || state.interrupted&&!canRelocate(state))stop('interrupted')
    if(!state.frame || state.bundle!==owner)stop('focus-changed')
  }
  // Native revision fencing and an exact semantic target allow immediate
  // use. Legacy adapters still need two consistent observations.
  async function stable(find,fail='target-missing'){
    let prev
    for(let i=0;i<15;i++){
      check()
      const p=state.page
      const item=!state.obsolete && p && find(p)
      if(item){
        const key=JSON.stringify([p.id,item.role,item.text,item.at,item.destination,item.matches,item.focused])
        if(prev===key || (p.id && state.capabilities?.controlRevision &&
           Number.isSafeInteger(state.controlRev) && usableFrame(state,{bundle:owner,windowID,displayID}))){

          trace('observe',{step:completed+1,controls:p.items.length,image:true,live:state.live,sequence:state.sequence})
          return item
        }
        prev=key
      }else prev=undefined
      await sleep(Math.min(200+i*50,620),undefined,{signal})
      await observe()
    }
    stop(fail)
  }
  async function act(find,make,note,mark){
    if(completed>=job.limit)stop('step-limit')
    for(let attempt=0;attempt<4;attempt++){
      if(attempt){
        trace('repair',{step:completed+1,stale:true})
        await observe()
      }
      const item=await stable(find)
      const step=completed+1
      const action=prepareStep(make(item),state)
      trace('plan',{step})
      caption('第 '+step+' 步 · '+note)
      await request({op:'activity',step:completed,limit:job.limit,engine:'网页操作',note})
      if(demo && mark){
        const shown=await request({op:'coach',frame:state.frame,mode:mark,note,
          actions:[{kind:'mark',x:item.at[0],y:item.at[1]}]})
        if(shown.status==='changed')continue
        if(shown.status!=='demo')stop('interrupted')
      }
      trace('act',{step,action:action.kind})
      state=await request({op:'act',frame:state.frame,commandID:randomUUID(),actions:[action]})
      if(state.completed===1)progress(++completed,action.kind)
      trace('verify',{step,completed:state.completed,interrupted:!!state.interrupted})
      if(windowID!=null && notPosted(state) && (state.stale||state.takeover))continue
      check()
      if(canRelocate(state) && !state.partialInput)continue
      if(state.completed!==1)stop('interrupted')
      return item
    }
    stop('unstable')
  }
  const click=item=>({kind:'click',x:item.at[0],y:item.at[1]})
  try{
    trace('act',{step:1,action:'open'})
    state=await request({op:'start',goal:job.goal,mode:'control',local:true,realtime:true,
      routine:'webpage',instructions:page.goal,engine:page.engine})
    if(!state.frame)return report(state.status??'open-failed')
    owner=state.bundle
    windowID=state.windowID
    displayID=state.displayID
    progress(++completed,'open')
    trace('verify',{step:1,completed:1})
    const field=p=>expectedHost(p.host)&&searchField(p)
    const initial=await stable(field)
    const home=state.page.id
    const empty=p=>{const f=field(p);return p.id===home&&f?.empty&&f}
    if(!initial.empty)stop('handoff')
    // Browser autofocus can precede editor readiness. Confirm an actual field click,
    // then re-acquire focus and verify emptiness before typing anything.
    await act(empty,click,'在这里输入「'+query.slice(0,60)+'」。','demoInput')
    await act(p=>{const f=empty(p);return f?.focused&&f},()=>({kind:'type',text:query}),
      '输入「'+query.slice(0,60)+'」。',null)
    const typed=p=>{const f=field(p);return p.id===home&&f?.matches&&f}
    const button=p=>{const f=typed(p);return f&&submitButton(p,f)}
    await stable(typed,'web-unverified')
    if(button(state.page))await act(button,click,'点击这里，提交搜索。','demo')
    else await act(p=>{const f=typed(p);return f?.focused&&f},()=>({kind:'key',key:'enter'}),
      '在已填好的搜索框中按回车提交。','demoInput')
    const results=p=>{
      if(!expectedHost(p.host)||p.id===home||!(field(p)?.matches||norm(p.title).includes(norm(query))))return
      const rows=resultLinks(p)
      if(title)return unique(rows.filter(x=>norm(x.text).includes(norm(title))))
      return rows[(rank??1)-1]
    }
    const selected=await stable(results,'web-unverified')
    if(!rank&&!title)return report('web-verified','已在网页中搜索「'+query+'」，并核对了结果列表。')
    if(sensitive.test(selected.text))stop('handoff')
    const listID=state.page.id
    const sameLink=p=>{
      if(p.id!==listID)return
      const current=results(p)
      return current?.destination===selected.destination && current.text===selected.text && current
    }
    const link=await act(sameLink,click,'打开「'+selected.text.slice(0,56)+'」。','demo')
    await stable(p=>p.id!==listID && p.items.length && destinationReached(p,link) && {text:p.title},'web-unverified')
    return report('web-verified','已搜索「'+query+'」，并打开「'+link.text+'」。')
  }catch(error){
    signal.throwIfAborted()
    if(/回到目标窗口/.test(error.message))return report('focus-changed')
    if(error.webStatus)return report(error.webStatus)
    if(/指定目标|同名目标/.test(error.message))return report('target-missing')
    if(/手动接管/.test(error.message))return report('handoff')
    throw error
  }
}
