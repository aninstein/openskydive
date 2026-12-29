import { defaultModel } from './models.mjs'
import { usesMotor, realtimeConversation, liveConfig, setupLive, withRealtime, useRealtime } from './realtime-client.mjs'
import {observation,pendingChoice,planTransaction,menuSurface,navigationMatch,resumeForm} from './atomic-plan.mjs'
import { verbs } from './vision.mjs'
import {lessonDigest} from './teaching-timeline.mjs'
import {planningRuntime} from './task-planner.mjs'
import {reconcileActivation} from './reobserve.mjs'
import { createHash,randomUUID } from 'node:crypto'
import { hostRequest,runHostStep } from './host-window.mjs'
import { SpeechGate,pendingConfirmation,userControl } from './live-control.mjs'
import { LiveInput,LiveTurn } from './live-input.mjs'
import { planBoundary } from './live-planner.mjs'
import { planningNotes,warmMemory,rememberLesson,settleExperience } from './live-memory.mjs'
import { messageIntent,messageRevision,messageSteps,requestsMessage } from './message.mjs'
import { commandFor } from './navigation-keys.mjs'
import { displayIntent, displayRequest, transferRequest, followWindow } from './displays.mjs'
import { boardConfig, boardRequest, explainBoard } from './board.mjs'
import { classifierOf, decideFloating, floatingReply } from './floating-answer.mjs'
import { inkIntent } from './ink.mjs'
import { taskPanel } from './task-panel.mjs'
import { hostRoute, planTasks, executePlan, gameRequest,verified } from './workflow.mjs'
import { playGame } from './motion-auto.mjs'
import { gameReceipt } from './live-game.mjs'
import { serveCards } from './result.mjs'
import { BrowserRun, formPlan, formSteps, fillForm } from './browser.mjs'
import { clean,journal } from './journal.mjs'
import {runSearch} from './web-task.mjs'
import { setTimeout as sleep } from 'node:timers/promises'
import { tutorial } from './tutorial.mjs'
import { annotationIntent, explicitDesktop, direct, outcomes, personalPlan, searchTask, lessonPlan, webContinuation } from './intent.mjs'
import { runRoutine } from './routines.mjs'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { Bridge, cliBridge, executable, withTaskIndicator } from './bridge.mjs'
import { runLocal } from './local.mjs'
import { TaskQueue } from './tasks.mjs'

// The queue persists its jobs. Keep UI ownership local to this session.
const live=Symbol('live')
function goalText(turn){
  return turn.input.range(turn.rev).map(atom=>atom.value).join('')
}
const sharedJobs = new WeakSet()
export async function runDesktop(job, signal, ...args) {
  const run = (active,phase) => {
    const execute=()=>executeDesktop(job,active,phase,...args)
    return job.liveConfig ? withRealtime(job.liveConfig,active,execute) : execute()
  }
  if (job[live])return run(signal)
  if ((!job.cli && !sharedJobs.has(job)) || job.duplex || job.remote || job.shortcut) return run(signal)
  return withTaskIndicator(job.host ? 'plan' : 'model',signal,run)
}

const calculationSteps=()=>['打开并核对计算器','输入算式并求值','回读屏幕结果'].map(goal=>({goal,controller:'quick'}))
function transactionFor(job){
  if(job.mode!=='control'||job.remote||job.host||job.until)return
  const message=messageIntent(job.goal)
  if(message)return {tool:'message',steps:messageSteps(message)}
  const form=formPlan(job.goal)
  if(form)return {tool:'form',steps:formSteps(form)}
  if(personalPlan(job)?.routine==='calculator')return {tool:'calculator',steps:calculationSteps()}
}

async function currentEnvironment(signal){
  if(process.platform!=='darwin')return
  const helper=cliBridge()
  try{
    const frame=await helper.send({op:'plannerContext'},AbortSignal.any([signal,AbortSignal.timeout(600)]))
    if(frame.app && Array.isArray(frame.controls))
      return {app:clean(frame.app,64),controls:frame.controls.map(text=>clean(text,40)).filter(Boolean)}
  }catch{signal.throwIfAborted()}finally{await helper.stop()}
}

export async function desktopPlan(job,signal,phase,trace=()=>{}) {
  let references
  const runtime=planningRuntime(job,job[live]?.use)
  const plan=async api=>{
    if (!job.host) await phase?.('plan')
    const transaction=transactionFor(job)
    if(transaction){
      trace('planning',{model:runtime.model})
      return planTransaction({api,model:runtime.model,goal:job.originalRequest??job.goal,signal,transaction})
    }
    const [rules,environment]=!job.host && (job.cli||job[live])?
      await Promise.all([planningNotes(job.goal,job.cli?250:30),job.cli && job.liveConfig ? undefined : currentEnvironment(signal)]):[[]]
    if(!job.host)trace('planning',{model:runtime.model})
    return planTasks({goal:job.originalRequest??job.goal,mode:job.mode,model:runtime.model,signal,api,until:job.until,
      context:{...job.context,environment,...(rules.length&&{notes:rules.map(n=>n.text)})},host:job.host,
      onCandidates:(steps,count)=>{references=count;trace.candidates?.(steps,count)}})
  }
  let workflow
  try {
    workflow=job.host ? await plan() : await runtime.use(signal,plan)
  } catch(error) {
    if(!signal.aborted)trace.planFailed?.(/计划步骤|步骤字段|操作范围|视觉操作接受/.test(error.message))
    throw error
  }
  signal.throwIfAborted()
  const sequence=workflow.steps.every(s=>s.action==='open' && s.controller==='quick')
  const method=job.host?'host':workflow.transaction??(sequence?'sequence':'planner')
  trace.planned?.(workflow.steps,method)
  return {...workflow,source:job.host?'host':job.liveConfig?'realtime':'local',method,...(references!==undefined && {memoryReferences:references})}
}

async function executeDesktop(job, signal, phase, progress = () => {}, blocked = () => false, submitted = false, onAnswer, trace = () => {}, caption = () => {}, attach = () => {}) {
  const args=[signal,progress,blocked,submitted,onAnswer,trace,caption,attach]
  const intent=displayIntent(job.goal,job)
  if (Object.keys(intent.scope).length || transferRequest(job)) {
    const original=job
    const scoped={...job,originalRequest:job.originalRequest??job.goal,shortcuts:job.shortcuts,...intent.scope,goal:intent.goal}
    if (sharedJobs.has(job)) sharedJobs.add(scoped)
    try {
      if (intent.scope.dockOnly && !direct(scoped)) throw Error('请明确要点击的程序坞应用')
      if (transferRequest(scoped) || (direct(scoped) && !job.host)) return await runStep(scoped,...args)
      job=scoped
    } finally { if(scoped.logId)original.logId=scoped.logId }
  }
  // Bind the complete user instruction once, before segmentation. Never
  // authorize a message from a generated subgoal, retry or remote model.
  if(!job.duplex && !job.shortcut && job.mode==='control' && requestsMessage(job.goal)){
    if(job.remote || job.retryOf || job.host || !(submitted || job.cli) || !messageIntent(job.goal)){
      const answer='请明确应用、唯一联系人和要发送的原文。未发送消息。'
      onAnswer?.(answer)
      return {status:'handoff',answer,completed:0}
    }
    if(!job.liveConfig){
      const bound={...job,allowMessage:true}
      if(sharedJobs.has(job))sharedJobs.add(bound)
      try{return await runStep(bound,...args)}finally{job.logId=bound.logId}
    }
  }
  if(!job.liveConfig && !job.remote && !job.host && !job.until && job.mode==='control' && formPlan(job.goal))return runStep(job,...args)
  // These already have their own planner or an explicit, fixed user-selected action.
  if(job.directVision || (job.liveConfig && submitted && !job.host && lessonPlan(job.goal)) || (!job.liveConfig && !job.host && job.mode==='control' && job.goal && commandFor(job.goal)) || (!job.host && (usesMotor(job.liveConfig) || job.remote)) || job.duplex || job.shortcut || !job.goal || (!job.host && !job.liveConfig))
    return runStep(job,...args)
  const startedAt=performance.now()
  const workflow=await desktopPlan(job,signal,phase,trace)
  const plannedAt=performance.now()
  let revisionMs=0
  const timing=()=>job.cli?{workflowTiming:{planner:job.host?undefined:job.model,
    planMs:Math.round(plannedAt-startedAt),revisionMs:Math.round(revisionMs),
    executionMs:Math.round(performance.now()-plannedAt-revisionMs)}}:{}
  job[live]?.turn.plan(workflow.steps)
  await phase?.('execute')
  if(workflow.transaction){
    if(workflow.transaction==='message' && (job.retryOf||!(submitted||job.cli)))return {status:'handoff',completed:0}
    const bound={...job,allowMessage:workflow.transaction==='message',boundTransaction:workflow.transaction}
    if(sharedJobs.has(job))sharedJobs.add(bound)
    try{return {...await runStep(bound,...args),...timing()}}finally{job.logId=bound.logId}
  }
  let completed=0, launchedBundle, launchedName, windowDisplay, latest, attemptCount=0
  let request=job.originalRequest??job.goal
  const motorSession={id:randomUUID()}
  workflow.changed=(index,steps)=>{
    motorSession.id=randomUUID()
    job[live]?.turn.replacePending(index,steps)
    trace.replan?.(index,steps)
  }
  const runtime=planningRuntime(job,job[live]?.use)
  const repair=job.host?undefined:async input=>{
    const start=performance.now()
    try{return await revise(input)}finally{revisionMs+=performance.now()-start}
  }
  const revise=async ({index,environment,...revision})=>{
    const turn=job[live]?.turn
    if(turn?.followups.length||turn?.revision||turn?.closed||turn?.cut!==undefined||turn?.skipped?.size)return
    // A previously opened menu may already contain the desired command.
    // Only elide leading navigation. Never skip an input, a read or a commit.
    const pending=revision.pending
    if(local && latest && menuSurface(latest) && revision.failures?.at(-1)?.status==='target-obscured' &&
       revision.completed.every(s=>s.action==='open')){
      for(let i=1;i<Math.min(pending.length-1,4);i++){
        if(pending[i-1].action!=='click'||pending[i].action!=='click')break
        const hit=await local.use(signal,api=>navigationMatch({step:pending[i],next:pending[i+1]},latest,api,local.model,signal))
        if(hit)return {steps:pending.slice(i),reason:'菜单已展开，按当前菜单重新定位'}
      }
    }
    if(local && environment?.fields?.length && revision.failures?.length){
      const aligned=await local.use(signal,api=>resumeForm({pending,environment,request},api,local.model,signal))
      if(aligned)return aligned
    }
    if(revision.failures?.length)trace('recover',{step:index+1,attempt:++attemptCount,reason:revision.failures.at(-1).status})
    const updated=await runtime.use(signal,api=>planTasks({goal:request,mode:job.mode,
      api,signal,model:runtime.model,until:job.until,revision,
      context:{environment}}))
    signal.throwIfAborted()
    if(turn?.followups.length||turn?.revision||turn?.closed)return
    return updated
  }
  const local=workflow.atomic && job.liveConfig ? runtime : undefined
  const capture=job.cli && workflow.atomic && !job.remote && !job.host ? {}:undefined
  async function release(){
    const bridge=capture?.bridge
    if(bridge){delete capture.bridge;await bridge.stop()}
  }
  const run=await executePlan(workflow,signal,async (step,index,total)=>{
    if(job[live]){
      const {turn}=job[live]
      const independent=workflow.method==='sequence'?(at,goal)=>{
        if(goal)Object.assign(workflow.steps[at],{goal,target:direct({goal,mode:'control'})?.goal??goal})
        trace.edit?.(at,goal)
      }:undefined
      const proceed=await turn.beforeStep(index,async next=>{
        const change=await planBoundary(turn,next,workflow.steps,index,runtime.model,runtime.use,signal,!!job.liveConfig)
        if(change?.op!=='replace'||!workflow.atomic||!repair||change.index<index||turn.skipped?.size||
            (change.explicit&&independent))return change
        const correction=change.correction??goalText(next)
        if(requestsMessage(correction))return 'review'
        const original=request
        request+='\n用户最新修改：'+correction
        try{
          const updated=await repair({index,completed:workflow.steps.slice(0,index),
            pending:workflow.steps.slice(index),correction,replace:change.index+1,
            environment:await currentEnvironment(signal)})
          if(!updated || next.closed || next.review || updated.steps[0].action==='clarify')return 'review'
          workflow.steps=[...workflow.steps.slice(0,index),...updated.steps]
          workflow.changed(index,workflow.steps)
          for(const key of turn.keys.slice(index))turn.input.bind(key,next.rev)
          next.replacedAt=index
          trace.human?.('revise')
          return 'continue'
        }finally{if(next.replacedAt===undefined)request=original}
      },independent)
      step=workflow.steps[index]
      total=workflow.steps.length
      signal.throwIfAborted()
      if(!proceed)return {status:'plan-changed',completed:0}
      if(turn.skipped?.has(index))return {status:'skipped-by-user',completed:0}
      turn.step(index,'active')
    }
    const attempt=randomUUID(),started=performance.now()
    trace('workflow',{step:index+1,total,controller:step.controller})
    if(completed>=job.limit)return {status:'step-limit',completed:0}
    if(step.mode==='control' && blocked())throw Error('DSH 已禁止系统输入')
    const part={...job,...step,until:step.until??'',stepIndex:index,shortcuts:job.shortcuts,context:job.context,limit:job.limit-completed}
    if(workflow.atomic){
      latest=undefined
      if(step.mode!=='control' || step.controller!=='vision')motorSession.id=randomUUID()
      part.atomic={step,next:workflow.steps[index+1],request,local,motorSession,
        previous:workflow.steps.slice(Math.max(0,index-3),index)}
      part.seen=state=>{latest=state}
      part.context={...job.context,user_request:part.atomic.request,expected:step.expected,next:part.atomic.next?.goal}
    }
    if(step.controller==='quick')delete part.remote
    if(launchedBundle && step.action!=='open' && step.controller!=='quick'){
      part.requiredBundle=launchedBundle
      part.requiredApp=launchedName
      Object.assign(part,followWindow(job,windowDisplay))
    }
    if(capture && part.requiredApp && part.requiredBundle && part.mode==='control' && part.controller==='vision')part.capture=capture
    else await release()
    if (sharedJobs.has(job)) sharedJobs.add(part)
    let reacquired=0
    const count=(n,kind)=>progress(completed+reacquired+n,kind)
    if(step.action==='clarify'){
      onAnswer?.(step.target)
      return {status:'needs-clarification',completed:0}
    }
    let result
    if(step.controller==='game'){
      const input=gameRequest(step.goal)
      if(!input.url){
        if(!submitted)return {status:'handoff',completed:0}
        const browser=new Bridge()
        try {input.url=(await browser.send({op:'gamePage',submitted:true},signal)).url}
        finally {await browser.stop()}
      }
      const data=await playGame(input,{signal,model:job.model,
        report:phase=>trace(phase==='result'?'verify':'plan',{step:index+1}),
        trace:()=>{if(blocked())throw Error('DSH 已禁止系统输入')}})
      result=gameReceipt(data)
      onAnswer?.(result.answer)
      count(1,'click')
    } else {
      let response
      // A physical hold can prevent acquisition before even the initial
      // observation. Only an application activation is safe to re-evaluate.
      for(let wait=0;;wait++){
        try{
          result=await runStep(part,signal,count,blocked,submitted,text=>{response=text;onAnswer?.(text)},trace,caption,attach)
          // A new observation may race an external focus change after
          // activation. Reacquire only the app the user named and the
          // previous open step verified. Never replay a dispatched action.
          if(wait===0 && part.atomic && part.requiredBundle && part.requiredApp &&
             step.mode==='control' && !part.remote && !job.host && !job[live] &&
             result.status==='focus-changed' && !result.completed && latest?.frame &&
             latest.bundle!==part.requiredBundle && !latest.takeover && !latest.partialInput &&
             !latest.interrupted && !latest.dispatch && latest.userCorrection===undefined &&
             request.includes(part.requiredApp) && !blocked()){
            await release()
            signal.throwIfAborted()
            const open={...job,controller:'quick',action:'open',mode:'control',goal:'打开'+part.requiredApp,
              target:part.requiredApp,until:'',limit:1}
            trace('repair',{step:index+1,focus:true})
            const active=await runStep(open,signal,count,blocked,submitted,onAnswer,trace,caption,attach)
            reacquired+=active.completed||0
            if(active.status!=='opened'||active.bundle!==part.requiredBundle)break
            motorSession.id=randomUUID()
            Object.assign(part,followWindow(job,active.windowDisplay))
            latest=undefined
            continue
          }
          break
        }catch(error){
          if(!job.cli || !part.atomic || step.action!=='open' || step.controller!=='quick' ||
             !/请先松开正在按住的键鼠|用户已接管，请重新观察/.test(error.message) || wait>=4)throw error
          signal.throwIfAborted()
          trace('repair',{step:index+1,takeover:true})
          await sleep(600*(wait+1),undefined,{signal})
        }
      }
      if(response && step.mode==='read' && result.status==='model-reports-done')
        result={...result,status:'read-answered',answer:response}
      if(workflow.atomic && index+1<total && verified(result.status)){
        const choice=pendingChoice(step,workflow.steps[index+1],latest)
        const read=step.mode==='read' && !!response && !job.remote
        if(read||choice){
          const updated=!choice?.ambiguous && await repair?.({index:index+1,completed:workflow.steps.slice(0,index+1),
            pending:workflow.steps.slice(index+1),choice,observation:read?clean(response,600):undefined,
            environment:observation(latest)})
          if(updated && updated.steps[0].goal!==step.goal){
            workflow.steps=[...workflow.steps.slice(0,index+1),...updated.steps]
            workflow.changed(index+1,workflow.steps)
          }else if(read){
            result={...result,status:'unverified'}
          }else if(choice){
            onAnswer?.('输入已完成，候选项尚未唯一确认。')
            result={...result,status:'needs-clarification'}
          }
        }
      }
      job.logId=part.logId
    }
    if(result.status==='opened'){
      launchedBundle=result.bundle
      launchedName=step.target
      windowDisplay=result.windowDisplay
    }else if(latest?.bundle===launchedBundle && verified(result.status) && latest?.displayID){
      windowDisplay=latest.displayID
    }
    if(!launchedBundle && latest?.bundle && verified(result.status))launchedBundle=latest.bundle
    if(!job.remote && (job.cli||job[live]))settleExperience({attempt,method:step.controller,
      outcome:verified(result.status)?'verified':'unknown',elapsed:performance.now()-started})
    if(latest && !job.remote && !verified(result.status)){
      result={...result,environment:observation(latest),
        uncertain:!!(latest.partialInput || latest.userCorrection || latest.takeover ||
          latest.dispatch && latest.dispatch!=='none' || latest.release && latest.release!=='none')}
    }
    if(reacquired)result={...result,completed:reacquired+(result.completed||0),reacquired}
    completed+=result.completed||0
    return result
  },(index,status,ok)=>{
    if(status==='skipped-by-user')return
    job[live]?.turn.step(index,ok?'verified':'review')
    trace.settled?.(index,status,ok)
  },repair).finally(()=>Promise.all([release(),motorSession.clear?.()]))
  if(!job.remote && !job.retryOf && workflow.method==='planner' && (job.cli||job[live]) &&
     !['plan-changed','interrupted','user-stopped','cancelled'].includes(run.status)){
    settleExperience({attempt:job.id??randomUUID(),goal:job.goal,route:workflow.steps.map(s=>s.controller),
      failed:run.results.findIndex(r=>!verified(r.status))+1})
  }
  if(!job.remote && !job.retryOf && !job.host && (job.cli||job[live]) &&
      workflow.steps.length>1 && run.results.length===workflow.steps.length && run.results.every(r=>verified(r.status))){
    settleExperience({attempt:job.id??randomUUID(),outcome:'verified',
      steps:workflow.steps.map((step,i)=>step.controller+'/'+run.results[i].status)})
  }
  return {...run.results.at(-1),...run,...timing()}
}

async function runStep(job,signal,progress,blocked,submitted,onAnswer,trace,caption,attach) {
  const intent=displayIntent(job.goal,job)
  const log = journal()
  job.logId = log.info.logId
  if (job.goal!==intent.goal) {
    const previous=job
    job={...job,originalRequest:job.originalRequest??job.goal,shortcuts:job.shortcuts,...intent.scope,goal:intent.goal}
    if (sharedJobs.has(previous)) sharedJobs.add(job)
  }
  const transfer=!job.atomic && transferRequest(job)
  log.write('begin',{route:'desktop'})
  const form = !job.atomic && !job.allowMessage && !job.remote && !job.duplex && job.mode === 'control' && !job.until && formPlan(job.goal)
  const search=!job.allowMessage && (!job.controller||job.controller==='search') && (submitted||job.host||job.cli) && !job.remote && !job.duplex && job.kind==="conversation" && job.mode==="control" && searchTask(job.goal)
  const lesson=!job.atomic && !job.allowMessage && (job.mode==='control'||!lessonPlan(job.goal)?.demo) && !annotationIntent(job.goal) && !search && submitted && !job.remote && !job.duplex && job.kind==='conversation' && lessonPlan(job.goal)
  const plan=job.allowMessage||lesson||search||(job.controller&&job.controller!=='quick')?null:
    submitted||job.controller==='quick'||job.boundTransaction==='calculator'?personalPlan(job):direct(job)
  const calculation=plan?.routine==='calculator' && !job.controller
  const steps=calculation?calculationSteps():job.allowMessage?messageSteps(messageIntent(job.goal)):form?formSteps(form):[job]
  if(!job.controller)job[live]?.turn.plan(steps)
  if(calculation){
    trace.planned?.(steps,'calculator')
    trace('workflow',{step:1,total:3})
  }
  else if(!job.controller && (job.allowMessage||form))trace.planned?.(steps,form?'form':'message')
  else if(!job.controller)trace.planned?.([{goal:job.goal,controller:transfer?'transfer':
    form?'form':lesson?'lesson':search?'search':plan?'quick':job.mode==='control'?'vision':job.mode}],'single')
  const shortcutsOnly=!job.remote && job.mode==='control' && job.goal && commandFor(job.goal) && !job.liveConfig
  if (!transfer && !form && !plan && !search && !job.remote && !shortcutsOnly && !job.liveConfig) {
    log.write('error',{status:'model-unavailable'})
    if(job.model===defaultModel){
      const response=hostRoute(job.goal,job.mode)
      const answer='此步骤需要宿主判断，请在 Codex 或 Claude Code 对话中使用 OpenSkydive。尚未执行此步骤。'
      onAnswer?.(answer)
      return {...response,status:'needs-host',answer,completed:0}
    }
    throw Error(setupLive)
  }
  const continuing=!!job.capture?.bridge
  const bridge = job.cli === true && !job.remote ? job.capture?.bridge??cliBridge()
    : sharedJobs.has(job) && !job.remote ? new Bridge(executable,['--service','--shared-ui']) : new Bridge()
  if(job.capture)job.capture.bridge=bridge
  bridge.onPhysicalInput=()=>trace.human?.('physical')
  attach(bridge)
  if(calculation){
    let ready=false,since=performance.now()
    bridge.calculation=data=>{
      const now=performance.now()
      if(data.phase==='ready'&&!ready){
        ready=true
        trace.checkpoint?.(0,'计算器已在前台','verified',data,Math.round(now-since))
        trace.settled?.(0,'opened',true)
        job[live]?.turn.step(0,'verified')
        trace('workflow',{step:2,total:3})
      }else if(data.phase==='typed'&&ready){
        trace.checkpoint?.(1,'已输入算式，等待回读','dispatched',data,Math.round(now-since))
        trace('workflow',{step:3,total:3})
      }
      since=now
    }
  }
  const stopped = new AbortController()
  bridge.closed.then(() => stopped.abort())
  const combined = AbortSignal.any([signal, stopped.signal])
  const send = async request => {
    if (job.mode === 'control' && blocked()) throw Error('DSH 已禁止系统输入')
    if(request.op==='start' && job.atomic && job.requiredApp && !job.remote){
      if(continuing){
        // Keep the same local capture, input fence and window. Always
        // observe again before binding another step to current controls.
        const {image,detailed,expected,iconRegion,ocr}=request
        request={op:'observe',image,detailed,expected,iconRegion,ocr}
      }else request={...request,goal:job.requiredApp+' · '+job.atomic.step.action}
    }
    const start = request.op === 'webStart' || request.op === 'routine' || request.op === 'start' || request.op === 'duplex'
    if(job.liveConfig && request.op==='start' && !request.transfer)request={...request,liveConfig:job.liveConfig}
    request=displayRequest(request,request.op==='observe'?{}:intent.scope)
    const sent=performance.now()
    let response = await bridge.send(start ? {...request, submitted, panel:bridge.preferences} : request, combined)
    if(response.frame)job.seen?.(response)
    if(job[live] && !job.remote && request.op==='act' && response.takeover){
      response=await reconcileActivation(request,response,req=>bridge.send(req,combined),combined)
    }
    job[live]?.turn.receipt(request.op,response)
    if(calculation && request.op==='routine'){
      const ok=response.status==='calculated'
      trace.checkpoint?.(2,ok?'计算结果与预期相符':'未看到匹配的显示值',ok?'verified':'unverified',response,Math.round(performance.now()-sent))
      for(const index of [1,2]){
        trace.settled?.(index,response.status,ok)
        job[live]?.turn.step(index,ok?'verified':'review')
      }
    }else if(!job.allowMessage && ['act','routine','transfer','webAct'].includes(request.op)){
      const action=request.actions?.[0]?.kind
      const label=({act:request.motorChunk?'模型鼠键操作':Object.hasOwn(verbs,action)?verbs[action]:'操作控件',routine:'执行应用操作',transfer:'跨屏操作',webAct:'操作网页'})[request.op]
      const state=response.partialInput||response.interrupted?'unknown':response.dispatch==='none'?'none':response.reconciled||verified(response.status)?'verified':response.completed?'dispatched':'unverified'
      trace.checkpoint?.(job.stepIndex??0,label,state,response,Math.round(performance.now()-sent))
    }
    if(request.op==='start' && job.lessonReference?.notes && !job.remote && response.frame &&
       response.bundle===job.lessonReference.bundle && Date.now()<job.lessonReference.until) {
      response.teaching=job.lessonReference.notes
      // All parts of a multi-step command share this single-use reference.
      delete job.lessonReference.notes
    }
    if (['start','observe','act','routine'].includes(request.op))
      log.write(request.op,{status:response.status,completed:response.completed,interrupted:response.interrupted,
        displayID:response.displayID,inputDisplay:response.inputDisplay,windowID:response.windowID,displayReason:response.displayReason,
        windowDisplay:response.windowDisplay,sourceDisplay:response.sourceDisplay,layoutVersion:response.layoutVersion,route:response.route})
    if (response.displayID || response.inputDisplay) trace('display',response)
    return response
  }
  try {
    if (transfer) {
      const result=await send(transfer)
      progress(result.completed,'type')
      log.write('result',result)
      return result
    }
    if (form) {
      const browser = new BrowserRun({makeBridge:()=>({send,closed:bridge.closed,stop:()=>bridge.stop()})})
      try {
        const result = await fillForm(form,browser,combined,log,progress,(index,label,ok,ms)=>{
          const node=job.stepIndex??index
          trace.checkpoint?.(node,label,ok?'verified':'unverified',{},ms)
          if(job.stepIndex===undefined){
            trace.settled?.(node,ok?'matched':'web-unverified',ok)
            job[live]?.turn.step(node,ok?'verified':'review')
          }
        })
        const verified = result.status === 'web-verified'
        const answer = verified ? '已回读核对表单，未提交。' : '表单未能完整核对，未提交。'
        await send({op:'hostQuestion',prompt:answer+' 请检查浏览器窗口，完成后关闭临时窗口。',options:['关闭临时窗口']})
        onAnswer?.(answer)
        log.write('result',{...result,answer})
        return {...result,answer}
      } finally { await browser.close() }
    }
    const use=(signal,work)=>useRealtime(job.model,signal,work)
    if(job.duplex && submitted && !job.remote && job.mode==='control') {
      const result = await use(combined,api=>job.runDuplex(api,bridge,send,job,combined,progress,trace))
      log.write('result',result)
      return result
    }
    let answer
    const activity=async fields=>{
      if(fields.note.startsWith('模型反馈'))answer=fields.note
      await send({op:'activity',...fields})
    }
    const follow=!job.atomic && !job.allowMessage && submitted && !job.remote && job.mode==='control' && !plan && !lesson && webContinuation(job.goal)
    // CLI workflows use the same observed search, editor and submit receipts as the panel.
    let liveTurn=job[live]?.turn
    if(!liveTurn && job.cli && job.allowMessage){
      liveTurn=new LiveTurn(new LiveInput({logging:false}),randomUUID(),job.goal,'text')
      liveTurn.plan(steps)
    }
    const run=api=>runLocal(api,send,{...job,motorRecord:event=>log.write('motor',{...event,route:job.model}),persistent:!!job[live] && submitted && !job.remote && !job.host,liveTurn,bridge,video:!job.remote && job.video!==false,...(follow&&{goal:follow.remaining,navigate:follow.page}),
      navigation:{channel:job.cli?'workflow':'panel'},shortcuts:job.shortcuts,shortcutsOnly,context:job.context,interactive:submitted && !job.remote,rounds:job.limit,activity,onAnswer,trace,turn:()=>bridge.turn.signal},combined,progress)
    const launching = ['wechat','application','webpage','calculator','iterm','itermDownloads'].includes(plan?.routine)
    if (launching) trace('act',{step:1,action:'open'})
    let result
    if(!continuing && !search && !plan && !job.remote && !shortcutsOnly && !job.allowMessage) {
      trace('prepare')
      await bridge.preload?.(combined)
    }
    if(search)result=await runSearch(send,job,search,combined,progress,trace,caption)
    else if(lesson && usesMotor(job.liveConfig))throw Error('SASH 动作模型不生成文字教程。可使用手把手示范录制操作，或选择 Realtime 讲解。')
    else if(lesson)result=await use(combined,api=>tutorial(api,send,job,lesson,combined,()=>bridge.turn.signal,progress,trace,caption))
    else if(plan)result=await runRoutine(plan,send,combined)
    else if(job.allowMessage && job[live] && !job.remote && !usesMotor(job.liveConfig))
      result=await run((...args)=>job[live].use(combined,api=>api(...args)))
    else if(job[live] && !job.remote && !shortcutsOnly && !usesMotor(job.liveConfig))result=await job[live].use(combined,run)
    else result=job.remote||shortcutsOnly?await run(null):await use(combined,run)
    if((search||lesson) && result.answer)onAnswer?.(result.answer)
    if (launching) {
      if (result.completed>0) progress(result.completed,'open')
      if(result.answer)onAnswer?.(result.answer)
      trace('verify',{step:1,completed:result.completed,interrupted:!['opened','navigated','calculated'].includes(result.status)})
    }
    const note=result.answer||answer||outcomes[result.status]||'任务已结束'
    if(!combined.aborted){
      try {
        await activity({final:!job.capture||!job.atomic.next,step:result.completed,limit:job.limit,engine:plan?'快捷工具':job.remote?.model??job.model,note})
        if(!job.cli && !job[live])await sleep(answer?3600:1000,undefined,{signal:combined})
      }catch{} // A finished or denied helper has no panel to update.
    }
    log.write('result',{...result,answer:result.answer ?? job.answer ?? answer})
    return result
  } catch (error) {
    log.write('error',{status:signal.aborted?'cancelled':error.message.includes('屏幕已锁定')?'locked':'interrupted'})
    throw error
  } finally { if(!job.capture)await bridge.stop() }
}

// Only explicit requests to act get control in the floating composer. The board keeps its own mode.
export function localSubmission({op,goal,mode,until,remote}) {
  if(op==='floatTask' && !remote) {
    const lesson=lessonPlan(goal)
    if(annotationIntent(goal) || (lesson && !lesson.demo))mode='guide'
    else if(/^(?:请|帮我)?(?:读一下屏幕|看看屏幕)/u.test(goal))mode='read'
    else if(formPlan(goal) || messageIntent(goal) || explicitDesktop(displayIntent(goal).goal) || transferRequest({goal,mode:'control'}))mode='control'
  }
  return {goal,mode,until,remote,kind:'conversation'}
}

// A proposed intent can narrow a grant, never provide coordinates, change
// the target, or grant control that the submitted instruction did not have.
export function routeSubmission(job,decision){
  const {goal,mode,remote,composer}=job
  const {intent}=decision
  const reply=value=>({reply:floatingReply(value)})
  if(job.textOnly)return reply(decision)
  if(!['board','guide','control','read','offline'].includes(intent))return reply(decision)
  if(composer==='floatTask' && mode!=='read' && ['board','offline'].includes(intent)){
    const kind=inkIntent(goal)
    if(kind)return {board:['open','close','save'].includes(kind)?{command:kind}:{command:'explain',goal}}
  }
  if(intent==='read'||intent==='guide')return {mode:mode==='read'?'read':intent}
  const grant=mode==='read'?job:localSubmission({op:composer,goal,mode,remote})
  if(intent==='offline'){
    if(direct(grant)||personalPlan(grant)||annotationIntent(goal)||lessonPlan(goal)||
       transferRequest(grant)||explicitDesktop(displayIntent(goal).goal))return {mode:grant.mode}
    return reply(decision)
  }
  if(intent==='control'){
    if(grant.mode==='control')return {mode:'control'}
    if(mode==='guide')return reply({intent:'permission'})
  }
  return reply({intent:'clarify'})
}

// The panel initiates queue operations. DSH receives no task history or screenshots.
export function launchAssistant({ origin,resolveIntent,connectLive, blocked = () => false, binary = executable, demo, transport, entry, dataDirectory } = {}) {
  const ui = transport ?? spawn(binary, ['--assistant', ...(entry ? ['--'+entry] : []), ...(demo ? [demo.recording] : [])], { stdio:['pipe','pipe','inherit'] })
  const lifetime = new AbortController()
  const dir = dataDirectory ?? join(homedir(),'Library/Application Support','dsh-openskydive')
  const conversation=realtimeConversation(lifetime.signal,connectLive)
  let inputs=new LiveInput()
  const staged=new WeakMap(), confirmations=new WeakMap(), submissions=new Map()
  const speech=new SpeechGate()
  let exiting=false,stopping
  async function control(action){
    if(action==='quit')exiting=true
    if(stopping)return stopping
    void conversation.close()
    boardControl?.abort()
    demonstration=undefined
    const pending=queue.jobs.find(j=>j.id===queue.currentPlan?.id)
    if(pending)confirmations.delete(pending)
    const idle=queue.halt()
    speech.reset()
    stopping=Promise.resolve(idle).then(()=>{
      stopping=undefined
      if(exiting){
        queue.stop()
        write({exitAssistant:true})
      }else write({controlNotice:'当前操作已停止，已发出的操作请核对结果'})
    })
    return stopping
  }
  let cardReceipt
  // Submission belongs to this native UI action only. Never persist or inherit it on retry.
  const localSubmissions = new WeakSet()
  const dictations = new WeakSet()
  const references = new WeakMap()
  let demonstration
  let queue
  const write = message => {
    if (!lifetime.signal.aborted && ui.stdin.writable) ui.stdin.write(JSON.stringify(message) + '\n')
  }
  const panel=taskPanel(write)
  let boardControl, lastConfig
  function syncBoard(patch) {
    try {
      const settings=boardConfig(patch)
      if(JSON.stringify(settings)!==lastConfig||patch)write({boardSettings:settings})
      lastConfig=JSON.stringify(settings)
    }catch(e){
      if(lastConfig!==e.message||patch)write({boardError:e.message})
      lastConfig=e.message
    }
  }
  async function board(args,cardId,signal=lifetime.signal){
    boardRequest(args)
    const {command,goal,speech,...scene}=args
    if(command==='config')throw Error('Expected a display request')
    if(command==='save')return write({boardSave:true,cardId:cardId??''})
    if(command==='status')return write({boardStatus:true,cardId})
    if(boardControl){boardControl.abort();write({boardPreparing:false})}
    const control=boardControl=new AbortController()
    const active=AbortSignal.any([control.signal,signal,AbortSignal.timeout(90000)])
    syncBoard()
    try {
      let inkPlan
      if(command==='explain'){
        write({boardPreparing:true})
        inkPlan=await explainBoard(goal,active)
      }else if(command==='show')inkPlan={kind:'scene',scene:JSON.stringify(scene),speech:speech??[]}
      else inkPlan={kind:command}
      active.throwIfAborted()
      write({inkPlan,cardId})
    }finally{
      if(boardControl===control) {
        boardControl=undefined
        if(command==='explain')write({boardPreparing:false})
      }
    }
  }
  const model=defaultModel
  // Only a visible, unredacted local request can be resubmitted. Never take a
  // replacement target, mode, or model from the button event or an old receipt.
  function approvalTarget(id) {
    const plan=queue?.currentPlan
    if(!plan || plan.id!==id || queue.active || queue.held || blocked() || queue.jobs.some(j=>j.state==='queued'))return
    const job=queue.jobs.find(j=>j.id===id)
    if(job?.state==='review' && confirmations.has(job) && ['needs-control','handoff-ready'].includes(job.result) && job.composer==='floatTask' &&
       localSubmissions.has(job) && job.goal===plan.original && (job.liveConfig ? job.liveConfig.revision===liveConfig()?.revision : job.model===model))return job
  }
  const update = (state, error = '') => {
    for(const j of state.jobs){
      const turn=staged.get(j)
      if(!turn||['queued','running'].includes(j.state))continue
      turn.finish(j.state==='done'?'verified':j.state==='cancelled'?'cancelled':'review')
      staged.delete(j)
    }
    const plan=queue?.currentPlan
    const taskPlan=plan && {...plan,canApprove:!!approvalTarget(plan.id)}
    const config=liveConfig()
    write({...state,taskPlan,error,ready:true,model:config?.model??'',models:[],preparing:false,blocked:blocked()})
  }
  const refresh = error => update({ jobs: queue.jobs, held: queue.held }, error)
  const closed = new Promise(resolve => ui.once('close', async () => {
    lifetime.abort()
    queue?.stop()
    await queue?.idle
    resolve()
  }))
  ui.stdin.on('error', () => ui.kill())
  ui.on('error', () => lifetime.abort())
  const started = Promise.withResolvers()
  closed.then(() => started.reject(Error('桌面助手已关闭或启动失败')))
  createInterface({input:ui.stdout}).on('line', async line => {
    try {
      let command = JSON.parse(line)
      if (command.op === 'quit') { ui.kill(); return }
      if(exiting)return
      if(!demo && queue){
        if(command.op==='speechEdge'){
          if(command.event==='reset')return speech.reset(true)
          const endpointMs=speech.edge(command.event,command.at)
          if(endpointMs)write({endpointMs})
          return
        }
        const action=command.op==='haltFloating'?'halt':
          command.op==='voiceControl'?userControl(command.text,true):
          command.op==='floating'?userControl(command.text):
          ['voiceTask','floatTask'].includes(command.op)?userControl(command.goal):undefined
        if(action==='no-send'){
          const active=queue.jobs.find(j=>j.state==='running')
          const turn=staged.get(active)
          const message=turn && !turn.host && messageIntent(active.goal)
          const text=command.text??command.goal
          for(const j of queue.jobs){
            if(j.state==='queued' && (requestsMessage(j.goal)||staged.get(j)?.host))queue.command({op:'cancel',id:j.id})
            if(requestsMessage(j.goal)||hostRequest(j.goal))confirmations.delete(j)
          }
          if(message && !turn.revision && !turn.sending && inputs.length+text.length<=65536){
            turn.revision={updated:Object.freeze({...(turn.message??message),draftOnly:true}),
              rev:inputs.append(text,command.op==='voiceControl'?'voice':'text')}
            write({controlNotice:'已禁止发送，正在核对草稿'})
          }else if(active && (turn?.host||message||active.mode==='control'||requestsMessage(active.goal))){
            queue.command({op:'cancel',id:active.id})
            await queue.idle
            write({controlNotice:'已停止当前操作，先前是否发出请核对，未重发'})
          }else{
            refresh()
            write({controlNotice:'已阻止待发送任务'})
          }
          return
        }
        if(action==='hold'){
          if(queue.active)speech.hold()
          return write({controlNotice:queue.active?'可能听到「停一下」，已暂缓后续操作。请说「停止」或「继续操作」':'没有正在执行的操作'})
        }
        if(action)return await control(action)
        if(command.op==='voiceControl')return
        if(speech.holding && ['floatTask','voiceTask','floating'].includes(command.op)){
          const resume=/^(?:继续操作|继续执行|继续)[。！!]?$/.test((command.text??command.goal)?.trim())
          if(resume)speech.resume()
          else return refresh('已暂缓后续操作，请先说「停止」或「继续操作」')
          return write({controlNotice:'已恢复，继续前会核对当前目标'})
        }
        if(stopping && ['add','floatTask','voiceTask','approveFloating','floating'].includes(command.op))return refresh('正在停止，请稍后再试')
      }
      if (command.op === 'existing') return started.resolve('existing')
      if (command.op === 'cardReceipt') return cardReceipt?.(command)
      if (command.op === 'ready' && !queue) {
        if (!demo) {
          cardReceipt = serveCards(write,lifetime.signal,board,navigate=>write({navigate}),()=>control('quit'))
          syncBoard()
          const timer=setInterval(syncBoard,1200)
          timer.unref()
          lifetime.signal.addEventListener('abort',()=>clearInterval(timer),{once:true})
        }
        queue = new TaskQueue({
          withLive:conversation.run,
          file:demo ? null : join(dir,'tasks.json'),
          run: demo?.run ?? (async (job,signal,progress,trace) => {
            if(job.liveConfig && job.liveConfig.revision!==liveConfig()?.revision)throw Error('online-config')
            if(job.retryOf && !job.liveConfig && !resolveIntent)throw Error('online-config')
            const spoken=dictations.has(job)||job.composer==='voiceTask'
            if(job.composer || job.textOnly || (job.retryOf && job.kind==='conversation' && !job.until && !job.shortcut && !job.execution)){
              const reference=references.get(job)
              const stagedInput=staged.get(job)
              if(stagedInput?.replacedAt!==undefined){
                job.textOnly=true
                job.mode='read'
                return {status:'answered',answer:'已更新原计划中的待办步骤',completed:0}
              }
              if(stagedInput?.review || stagedInput?.cancelledAt!==undefined){
                const answer=stagedInput.review?'已暂缓后续操作。请明确要修改或取消哪一步。':'已取消指定步骤。请在原任务查看其余步骤的回执。'
                if(!stagedInput.review)stagedInput.input.dismiss(stagedInput.rev)
                write({taskAnswer:answer,id:job.id})
                job.textOnly=true
                job.mode='read'
                delete job.routine
                return {status:stagedInput.review?'needs-clarification':'answered',completed:0}
              }
              const host=stagedInput?.host
              if(host){
                job.noRetry=true
                const answer=text=>write({taskAnswer:text,id:job.id})
                if(blocked() || job.mode==='read'){
                  answer('当前模式未允许操作宿主，未发送')
                  return {status:'input-blocked',completed:0}
                }
                return runHostStep({job,stagedInput,trace,panel,speech,blocked,signal,answer,
                  offer:goal=>{
                    queue.currentPlan.approvalGoal=goal
                    confirmations.set(job,pendingConfirmation([{status:'CONFIRM',goal,dictated:false,parent:job.id}]))
                  }})
              }
              if(job.goal.length>1500){
                write({taskAnswer:'全文已保留。当前规划器不能完整处理这段输入，未截断执行，也没有外发。',id:job.id})
                return {status:'needs-clarification',completed:0}
              }
              const decision=await decideFloating({...job,dictated:spoken,history:stagedInput?.history},signal,resolveIntent)
              signal.throwIfAborted()
              const launch=localSubmissions.has(job)&&!job.remote&&!job.textOnly&&decision.launch
              const route=routeSubmission(launch&&decision.intent==='board'?{...job,goal:launch}:job,decision)
              trace('route',{intent:decision.intent,classifier:classifierOf(decision)})
              if(!job.liveConfig && !resolveIntent && !job.remote){
                const quick=hostRoute(job.goal,job.mode)
                if(quick.controllers && !job.textOnly) {
                  route.mode='control'
                  delete route.reply
                  if(quick.controllers.length>1)job={...job,host:quick.controllers}
                }else if(!route.board || route.board.command==='explain'){
                  delete route.board
                  route.reply=floatingReply({intent:'host'})
                }
              }
              if(route.board){
                stagedInput?.plan([job])
                await board(route.board,undefined,signal)
                return {status:'board-requested',completed:0}
              }
              if(route.reply){
                if(route.reply.status==='needs-control')confirmations.set(job,pendingConfirmation([{
                  status:'CONFIRM',goal:job.goal,dictated:spoken
                }]))
                if(stagedInput && !['unavailable','clarify'].includes(decision.intent))stagedInput.input.dismiss(stagedInput.rev)
                write({taskAnswer:route.reply.answer,id:job.id,...(spoken && {voiceReply:true})})
                // A retry of a reply must never turn into a desktop action.
                delete job.remote
                delete job.routine
                job.textOnly=true
                job.mode='read'
                return route.reply
              }
              if(route.mode==='control' && blocked())throw Error('DSH 已禁止系统输入')
              if(launch&&route.mode==='control'&&job.goal!==launch && !usesMotor(job.liveConfig)){
                // Preserve the original transcript in queue history. Execute
                // only the locally bound action for this submission.
                job.mode=route.mode
                job={...job,originalRequest:job.goal,goal:launch}
                localSubmissions.add(job)
              }
              job.mode=route.mode
              if(reference && !job.remote && job.mode==='control' && !launch){
                // In-memory only: queue snapshots never carry teaching data.
                job={...job,lessonReference:reference}
                localSubmissions.add(job)
              }
              if(requestsMessage(job.goal))job.noRetry=true
              trace('intent',{mode:job.mode})
              if(stagedInput && (job.liveConfig||resolveIntent)){
                job={...job,originalRequest:goalText(stagedInput)??job.originalRequest,[live]:{use:planningRuntime(job).use,turn:stagedInput},context:{liveInput:stagedInput.history}}
                localSubmissions.add(job)
              }
            }
            // Presentation only. Never grant the immediate CLI transport to UI submissions.
            if (!demo && !transport) sharedJobs.add(job)
            const local = localSubmissions.has(job)
            // A complete launch or browser search doesn't need to load the vision planner.
            const run = !job.liveConfig && local && !requestsMessage(job.goal) && personalPlan(job) && !searchTask(job.goal) && !lessonPlan(job.goal) ? runStep : runDesktop
            return run(job,signal,progress,blocked,local,
              answer=>write({taskAnswer:answer,id:job.id,...(spoken && {voiceReply:true})}),
              trace,lesson=>write({lesson}),bridge=>{
                bridge.beforeDispatch=async (request,signal)=>{
                  await speech.wait(signal)
                  const current=job[live]?.turn
                  if(request.op==='act' && current?.stage){
                    if(current.revision)throw Object.assign(Error('Message changed'),{code:'REVISED'})
                    if(current.stage==='type')current.writing=true
                    if(current.stage==='send'){
                      trace.sending()
                      current.sending=true
                    }
                  }
                  if(blocked() && job.mode==='control')throw Error('DSH 已禁止系统输入')
                }
                panel.connectPanel(job,bridge)
              })
          }), update
        })
        started.resolve('opened')
        if(!demo){
          const {task,installed}=await import('./scheduler/client.mjs')
          if(installed())void task('list').then(({tasks})=>write({deferred:tasks})).catch(()=>{})
        }
        if (demo) await demo.start(queue, write)
      } else if(!demo && command.op==='cancelBoardPlan'){
        boardControl?.abort()
      } else if(!demo && command.op==='boardSettings'){
        syncBoard({background:command.background,elements:command.elements})
      } else if(!demo && ['board','floating'].includes(command.op)){
        try{
          if(command.op==='board')await board(command.request)
          else write({forwardFloating:command.text})
        }catch(error){if(error.name!=='AbortError')write({boardError:error.message})}
      } else if(command.op==='schedulerWake'&&!demo){
        const {task,installed}=await import('./scheduler/client.mjs')
        if(installed())await task('wake')
      } else if(command.op==='background'&&!demo){
        const {task}=await import('./scheduler/client.mjs')
        if(!['list','pause','resume','cancel','check'].includes(command.command))throw Error('不支持的后台操作')
        if(command.command!=='list')await task(command.command,command.spec)
        write({deferred:(await task('list')).tasks})
      } else if(command.op==='panel'){
        panel.control(command)
      } else if (queue && !demo) {
        if(command.op==='endConversation'){
          void conversation.close()
          demonstration=undefined
          inputs=new LiveInput()
          boardControl?.abort()
          queue.endConversation()
          speech.reset()
          submissions.clear()
          origin=undefined
          write({conversationEnded:true})
          return
        }
        if(command.op==='inputWarm')return warmMemory()
        if(command.op==='inputPreview')return
        if(command.op==='liveChanged'){
          void conversation.close()
          queue.halt()
          boardControl?.abort()
          inputs=new LiveInput()
          demonstration=undefined
          return refresh()
        }
        if(command.op==='demonstrated'){
          demonstration=undefined
          if(!command.bundle || !Array.isArray(command.notes))return
          try {
            const text=lessonDigest(command.notes)
            demonstration={bundle:command.bundle,notes:[{text}],until:Date.now()+120000}
            if(command.remember===true){
              await rememberLesson(command.bundle,command.notes)
              write({controlNotice:'已保存教学记忆 · '+text.split('\n').length+' 个片段 · 仅当前工作区和应用'})
            } else write({controlNotice:'教学已对齐 · 仅供本次会话参考'})
          }catch{write({controlNotice:'教学未保存。请检查操作记录、敏感内容或本机记忆设置。'})}
          return
        }
        if(command.op==='approveFloating'){
          const target=approvalTarget(command.id)
          if(!target)return refresh('这次确认已失效，未追加操作')
          const confirm=confirmations.get(target)
          if(!confirm)return refresh('这次确认已使用')
          confirmations.delete(target)
          const [snapshot]=confirm(true)
          command={op:'floatTask',mode:'control',liveRevision:target.liveConfig?.revision,goal:snapshot.goal,dictated:snapshot.dictated,until:'',continuation:snapshot.parent}
        }
        if(['floatTask','voiceTask','add'].includes(command.op) && !resolveIntent){
          const config=liveConfig()
          if((command.hostOnly && config)||(command.liveRevision && command.liveRevision!==config?.revision))
            return refresh('Live 配置已改变，请重新提交。')
          if(!config && command.op==='add'){
            if(command.until)return refresh('自定义验收条件请在宿主中规划。')
            command={...command,op:'floatTask'}
          }
          command.liveConfig=config
          delete command.planner
          delete command.remote
        }
        if (['floatTask','voiceTask'].includes(command.op)) {
          if(queue.held && command.op==='floatTask')return refresh('请先解除队列暂停')
          // Accept the draft immediately so stop/cancel also works during routing.
          const {op,goal,mode,until,remote,speechSource}=command
          const submitted = !remote
          const spoken=command.dictated===true||op==='voiceTask'
          if(typeof goal!=='string'||!goal.trim())return refresh('请输入任务')
          const token=command.submissionId
          const digest=token && createHash('sha256').update(JSON.stringify([op,goal,mode,until,remote,spoken,speechSource,command.liveConfig])).digest('hex')
          if(token && submissions.has(token)){
            const prior=submissions.get(token)
            if(prior.digest!==digest)return refresh('提交编号冲突，请检查原文')
            return write({submissionReceipt:prior.id,controlNotice:'已收到这条指令，未重复执行'})
          }
          const history=submitted&&!resolveIntent&&!until
          if(history){
            inputs.view()
            const active=queue.jobs.find(j=>j.state==='running')
            const turn=staged.get(active)
            if(turn?.host){
              queue.command({op:'cancel',id:active.id})
              write({controlNotice:'已撤销旧操作，宿主可能已收到原文，请核对'})
            }
            const original=turn && !turn.host && messageIntent(active.goal)
            if(original){
              const updated=messageRevision(turn.revision?.updated??turn.message??original,goal)
              if(updated && !turn.writing && !turn.sending && !turn.revision && inputs.length+goal.length<=65536){
                turn.revision={updated,rev:inputs.append(goal,spoken?'voice':'text')}
                if(token)submissions.set(token,{digest,id:active.id})
                write({controlNotice:'已撤销发送，只核对新目标和草稿'})
                return
              }
              if(updated || /别发|不发|停|取消|不要|不对|换|改成|等一下|等等|稍等|先别/u.test(goal)){
                await control('halt')
                write({controlNotice:turn.sending?'可能已发送，请核对，未重复操作':turn.writing?'已停止，原会话可能留有草稿，请核对':'原任务已停止，未发送'})
                return
              }
            }
          }
          if(history && (inputs.length+goal.length>65536||queue.jobs.filter(j=>staged.has(j)).length>=8))
            return refresh('还有任务在等待，请先核对当前进度')
          queue.add({goal,mode,until,remote,speechSource,kind:'conversation',liveConfig:command.liveConfig,model:command.liveConfig?.model??model,...(!until&&{composer:op})},null,null,false,job=>{
            if(command.continuation)job.continuationOf=command.continuation
            if(origin && submitted)Object.assign(job,origin)
            if(history){
              const next=new LiveTurn(inputs,job.id,goal,spoken?'voice':'text')
              next.liveRevision=job.liveConfig?.revision
              next.host=hostRequest(goal)
              if(next.host || goal.length>1500){
                job.privateGoal=job.noRetry=true
                // Retain source ranges for local review but never let a future
                // model re-interpret a delegated or oversized body as a command.
                for(const atom of inputs.range(next.rev))atom.private=true
              }
              const running=queue.jobs.find(j=>j.state==='running')
              staged.get(running)?.followups.push(next)
              staged.set(job,next)
            }
            if(submitted)localSubmissions.add(job)
            if(command.dictated===true)dictations.add(job)
            if(submitted && demonstration)references.set(job,demonstration)
            demonstration=undefined
            if(token)submissions.set(token,{digest,id:job.id})
          })
          return
        }
        if (command.op === 'add') {
          const vision=command.liveConfig?.model??model
          command.model = vision
        }
        if (command.mode === 'control' && blocked()) return refresh('DSH 已禁止系统输入')
        queue.command(command,{fromPanel:true})
      }
    } catch (err) {
      if (!queue) { started.reject(err); ui.kill() }
      else refresh('操作未完成，请检查模型、任务输入和本机权限。')
    }
  })
  return { started:started.promise, closed, show:()=>write({show:true}), stop:()=>{ui.kill();return closed} }
}
