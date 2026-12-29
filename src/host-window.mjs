import {reobserve,notPosted,postFrame,reconcileActivation} from './reobserve.mjs'
import {launchSteps} from './workflow.mjs'
import {personalPlan,outcomes} from './intent.mjs'
import {Bridge,executable} from './bridge.mjs'
import {randomUUID} from 'node:crypto'
import {setTimeout as delay} from 'node:timers/promises'
import {targetBundle,openHandoff} from './handoff.mjs'

// A visible, explicit delegation is distinct from ordinary Codex input.
// No rule here is triggered by length, page text or a planner proposal.
export function hostRequest(raw){
  const ask=/^\s*(?:请)?(?:交给|委托|发给)\s*(Codex|DSH|TRAE|来源宿主|宿主)\s*(?:进行)?(?:分析|规划|判断|核对)[：:]([\s\S]+)$/iu.exec(raw)
  if(ask)return {delegate:true,scope:ask[2].trim(),restricted:/不要发|先别发|不发送|别发|禁止发|禁止共享|禁止外传|仅限本机|只在本地|不允许.{0,8}(?:外发|共享)|密码|验证码|密钥|\b(?:secret|api.key|password)\b/iu.test(ask[2]),agent:/宿主/u.test(ask[1])?undefined:ask[1].toLowerCase(),raw}
  const draft=/^\s*(?:请)?(?:在|打开)\s*Codex\s*(?:的)?(?:新对话|新聊天|新会话)(?:里|中)?[，, ]*(?:输入|写入)(?:这段)?[：:]?[“「]([^”」]+)[”」][，, ]*(先别发|不要发送|只写草稿|发送一次|发送|直接发送)[。！!]?\s*$/iu.exec(raw)
  if(draft)return {agent:'codex',text:draft[1],send:['发送','直接发送','发送一次'].includes(draft[2])}
  const navigate=/^\s*(?:在|打开)\s*Codex[，, ]*(?:切到|进入)\s*「([^」]+)」项目[，, ]*打开「([^」]+)」(?:对话|会话)[。！!]?\s*$/iu.exec(raw)
  if(navigate)return {agent:'codex',project:navigate[1],conversation:navigate[2]}
}
const names={
  codex:['新聊天','新建聊天','新对话','New chat','New thread','新建对话'],
  dsh:['新建会话'],trae:['新建任务']
}
const editors=['随心输入','输入消息','输入指令','问问 Codex','Ask Codex','Message Codex','输入你的问题','描述任务','输入任务']
const buttons=['发送','发送消息','Send','Send message','提交消息']
const inside=([x,y],[left,top,w,h])=>x>=left&&x<left+w&&y>=top&&y<top+h
function one(frame,labels,where=()=>true){
  const matches=(frame.controls??[]).filter(item=>labels.includes(item.text?.trim())&&
    item.at?.length===2&&inside(item.at,frame.windowBox)&&where(item))
  if(matches.length!==1)throw Error('Unverified control')
  return matches[0].at
}

export async function operateHost(request,{sourceAgent,revision,send,signal,mark=()=>{},release=()=>{},pause=delay}){
  const {delegate,conversation}=request
  const agent=request.agent??sourceAgent
  let link,attempted=false,completed=0,window,screen
  try{
    if(delegate){
      if(request.restricted)return {status:'handoff-restricted',completed}
      if(!agent||agent!==sourceAgent||!targetBundle(agent))return {status:'handoff-unbound',completed}
      try{link=await openHandoff(agent,revision,signal)}catch{signal.throwIfAborted()}
      if(!link)return {status:'handoff-unbound',completed}
      signal=link.signal
    }
    const bundle=targetBundle(agent)
    const text=delegate?request.raw+'\n\n仅提供分析建议，不操作电脑。使用 openskydive_handoff，sourceAgent='+agent+'，handoffId='+link.handoffId+'。先 claim，再按返回的 revision 和唯一 decisionId submit。':request.text
    if(text && (text.length>65536||/[\p{Cc}]/u.test(text.replaceAll('\n',''))))return {status:'handoff',completed}
    const dispatch=req=>send(req,signal)
    let f=await dispatch({op:'start',goal:'核对 '+agent+' 目标应用和编辑器',mode:'control',local:true,image:true,detailed:true,ocr:false,pointerOnly:true,expected:''})
    const guard=()=>{
      signal.throwIfAborted()
      if(!f.frame||f.stale||f.interrupted||f.takeover||f.partialInput||f.obsolete||f.userCorrection!==undefined)throw Error('Interrupted')
      if(window!==undefined && (window!==f.windowID||screen!==f.displayID||bundle!==f.bundle))throw Error('Window changed')
      if(link && window!==undefined){
        // Bind both the account and active project in the top chrome, not
        // a message bubble or the presence of a project in the sidebar.
        const [x,y,w,h]=f.windowBox
        one(f,[link.project],t=>t.at[0]>x+w*.2 && t.at[1]<y+h*.18)
        one(f,[link.account],t=>t.at[1]<y+h*.18)
      }
    }
    const refresh=async expected=>{
      f=await reobserve(()=>dispatch({op:'observe',expected,detailed:true,image:true,ocr:false}),
        {signal,bundle,windowID:window,displayID:screen,previous:f.frame,pause})
      guard()
    }
    async function act(action,expected,submission=false){
      for(let attempt=0;attempt<3;attempt++){
        guard()
        const current=typeof action==='function'?action():action
        const next=await send({op:'act',frame:f.frame,actions:[current],commandID:randomUUID(),pointerOnly:true,detailed:true,image:true,ocr:false,expected},signal,submission)
        if(typeof action==='function' && !submission && notPosted(next) && (next.stale||next.takeover||next.interrupted)){
          await refresh('')
          continue
        }
        if(next.completed!==1||next.partialInput||next.release==='unknown'||next.dispatch==='unknown'||
          ((next.interrupted||next.takeover||next.stale) && next.dispatch!=='complete'))throw Error('Unverified input')
        completed++
        if(postFrame(next,f,{bundle,windowID:window,displayID:screen}) && next.windowBox &&
           (expected===undefined || next.editor?.matches || next.editor?.lineMatches) &&
           (current.kind!=='open' || next.controls?.some(t=>names[agent].includes(t.text))) &&
           (current.kind!=='click' || expected!=='' || next.controls?.some(t=>editors.includes(t.text)))){
          f=next
          return guard()
        }
        await pause(120,undefined,{signal})
        return refresh(expected)
      }
      throw Error('Window changed')
    }
    const click=(resolve,expected)=>act(()=>{
      const [x,y]=resolve()
      return {kind:'click',x,y}
    },expected)
    if(f.bundle!==bundle)await act({kind:'open',text:bundle})
    if(f.bundle!==bundle||!f.windowID||!f.displayID||!f.windowBox)throw Error('Wrong host')
    window=f.windowID
    screen=f.displayID
    guard()
    mark('已核对目标窗口',f)
    if(conversation){
      const [x,y,w,h]=f.windowBox
      const sidebar=t=>t.at[0]<x+w*.35
      const heading=t=>!sidebar(t)&&t.at[1]<y+h*.22
      await click(()=>one(f,[request.project],sidebar))
      one(f,[request.project],heading)
      await click(()=>{one(f,[request.project],heading);return one(f,[conversation],sidebar)})
      one(f,[conversation],heading)
      one(f,[request.project],heading)
      mark('项目和会话标题一致',f)
      return {status:'opened',completed}
    }
    const blank=agent==='dsh'?['探索未至之境']:editors
    const before=f.controls??[]
    if(before.some(t=>blank.includes(t.text) && t.text!=='随心输入'))throw Error('Cannot prove new conversation')
    await click(()=>{
      if(f.editor?.role==='AXTextArea' && f.editor.matches===false && !f.editor.lineMatches)throw Error('Existing draft')
      return one(f,names[agent])
    },'')
    let target
    await click(()=>{
      one(f,blank)
      target=one(f,editors,t=>!t.role || ['AXTextArea','AXTextField'].includes(t.role))
      return target
    },'')
    const editor=()=>(f.editor?.matches===true || (agent==='codex' && f.editor?.lineMatches===true)) && ['AXTextArea','AXTextField'].includes(f.editor.role)&&inside(target,f.editor.box)
    if(!editor())throw Error('Editor not empty')
    mark('新会话编辑区为空',f)
    let prefix='',chunk=''
    for(const char of text){
      if(chunk.length+char.length>1000){
        prefix+=chunk
        await act({kind:'type',text:chunk},prefix)
        if(!editor())return {status:'draft-mismatch',completed}
        chunk=''
      }
      chunk+=char
    }
    await act({kind:'type',text:chunk},text)
    if(!editor())return {status:'draft-mismatch',completed}
    mark('键盘输入与原文一致',f)
    if(!delegate&&!request.send)return {status:'draft-verified',completed}
    const button=one(f,buttons)
    attempted=true
    await act({kind:'click',x:button[0],y:button[1]},'',true)
    if(!editor())return {status:'send-unknown',completed}
    if(!delegate){
      const count=frame=>frame.controls?.filter(t=>t.text===text).length??0
      if(before.some(t=>t.text===text)||count(f)!==1)return {status:'send-unknown',completed}
      const last=f.frame
      await refresh('')
      if(f.frame===last||!editor()||count(f)!==1)return {status:'send-unknown',completed}
      mark('连续两帧看见新消息',f)
      return {status:'message-visible',completed}
    }
    link.dispatched()
    mark('已点击发送，等待插件承接',f)
    await release()
    const proposal=await link.wait()
    mark('已收到绑定会话的提案')
    return {status:'handoff-ready',completed,proposal}
  }catch(error){
    if(signal.aborted && signal.reason?.name!=='TimeoutError')throw error
    if(/屏幕已锁定/.test(error.message))throw error
    return {status:attempted?'send-unknown':'target-missing',completed}
  }finally{link?.close()}
}

// Proposals carry no new authority. Only exact, independently recognized
// user spans can be offered for a fresh local approval. Other plans are advice.
export function proposalScope(host,proposal){
  if(!host.delegate || host.restricted || proposal.type!=='plan' || !host.scope || host.scope.length>1500)return
  const goal=host.scope
  const simple=personalPlan({mode:'control',goal})
  const expected=launchSteps(goal)??(['application','wechat','iterm','calculator','itermDownloads'].includes(simple?.routine)?[goal]:[])
  if(expected.length && expected.length===proposal.steps?.length &&
     expected.every((step,i)=>step.trim()===proposal.steps[i]))return goal
}

export async function runHostStep({job,stagedInput,trace,panel,speech,blocked,signal,answer,offer,
  createBridge=()=>new Bridge(executable,['--service','--shared-ui'])}){
  const host=stagedInput.host
  const labels=host.conversation?['核对 Codex 窗口','核对项目和指定会话']:
    ['核对宿主窗口','新建会话并核对空编辑区','输入并核对全文',
      ...(host.delegate?['发送并释放桌面','核对插件回写']:host.send?['发送一次并回读']:[])]
  const steps=labels.map(goal=>({goal,controller:'host'}))
  stagedInput.plan(steps)
  trace.planned(steps,'host')
  let n=0,bridge,since=performance.now()
  const mark=(label,frame)=>{
    trace.checkpoint(n,label,'verified',frame,Math.round(performance.now()-since))
    trace.settled(n,'matched',true)
    stagedInput.step(n++,'verified')
    since=performance.now()
    if(n<steps.length)trace('workflow',{step:n+1,total:steps.length})
  }
  const release=async()=>{if(bridge){await bridge.stop();bridge=undefined}}
  let submitting=false
  const send=async (request,active,submission=false)=>{
    submitting=submission
    if(!bridge){
      bridge=createBridge()
      bridge.onPhysicalInput=()=>trace.human?.('physical')
      panel.connectPanel(job,bridge)
      bridge.beforeDispatch=async (_,active)=>{
        await speech.wait(active)
        if(blocked())throw Error('DSH 已禁止系统输入')
        if(submitting)trace.sending()
      }
    }
    const step=n+1
    if(request.op==='act')trace('act',{step,commandID:request.commandID,action:request.actions?.[0]?.kind})
    const result=await bridge.send(request.op==='start'?{...request,submitted:true}:request,active)
    if(request.op==='act')trace('verify',{...result,step,commandID:request.commandID,
      timing:result.commandID===request.commandID?result.timing:undefined})
    return reconcileActivation(request,result,req=>bridge.send(req,active),active)
  }
  trace('workflow',{step:1,total:steps.length})
  try{
    const result=await operateHost(host,{sourceAgent:job.sourceAgent,revision:stagedInput.rev,send,signal,mark,release})
    signal.throwIfAborted()
    if(result.proposal){
      const approved=proposalScope(host,result.proposal)
      if(approved)offer(approved)
      const {type,summary,steps=[]}=result.proposal
      const title=({plan:'宿主建议，尚未执行',analysis:'宿主分析，依据待核对',clarification:'宿主需要补充信息'})[type]
      answer([title,summary,...steps.map((s,i)=>(i+1)+'. '+s)].join('\n'))
    }else answer(outcomes[result.status]??'未能核对宿主，请检查当前窗口')
    return result
  }finally{await release()}
}
