import { isRealtime, publicSelection, withRealtime } from './realtime-client.mjs'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

import { record, resultDetail, describeDecision } from './trace.mjs'
import { verbs } from './vision.mjs'
import { direct } from './intent.mjs'
import { clean } from './journal.mjs'
import { checkModel, defaultModel } from './models.mjs'

export const budgets = {
  short: { steps: 4, minutes: 3 },
  long: { steps: 24, minutes: 15 },
  conversation: { steps: 96, minutes: 45 }
}

// A transient view for the local panel only. Never attach step text to a
// persisted job, trace, retry, or a model's input.
class CurrentPlan {
  constructor(job) {
    this.id=job.id
    this.original=clean(job.goal,1500)
    this.source='routing'
    this.steps=[]
  }
  set(steps,source) {
    this.source=source
    this.steps=steps.map(({goal,controller})=>({goal:clean(goal,1500),controller:controller??'',state:'waiting'}))
    if(source==='single')this.start(0)
  }
  start(index) {
    const step=this.steps[index]
    if(step?.state==='waiting'){
      step.state='running'
      step.started=Date.now()
    }
  }
  settle(index,status,ok) {
    const step=this.steps[index]
    if(!step || step.state!=='running')return
    step.state=ok?'done':'incomplete'
    step.detail=resultDetail(status,ok)
    step.ms=Math.max(0,Date.now()-step.started)
  }
  checkpoint(index,label,state,frame,ms){
    const step=this.steps[index]
    if(!step)return
    this.start(index)
    const records=step.checkpoints??=[]
    const id=(records.at(-1)?.id??0)+1
    const {windowID,displayID,bundle}=frame??{}
    const receipt={id,label,state,ms,windowID,displayID,bundle}
    records.push(receipt)
    if(records.length>96)records.shift()
    if(state==='verified')step.detail=label+' · 已核验'
    return receipt
  }
  finish(job) {
    for(const [index,step] of this.steps.entries()){
      if(step.state==='running'){
        this.settle(index,job.result,job.state==='done')
        if(job.state==='cancelled')step.state='cancelled'
      }else if(step.state==='waiting')step.state='skipped'
    }
  }
}

export class TaskQueue {
  constructor({ file, run, update, storage, withLive=withRealtime }) {
    this.withLive=withLive
    this.file = file
    this.run = run
    this.update = update
    this.storage=storage
    this.jobs = storage ? storage.load() : file && existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : []
    // A crashed click or a pending approval must never be replayed on launch.
    for (const job of this.jobs) {
      job.model ??= defaultModel
      const last=job.trace?.at(-1)
      if(last?.phase==='review'){
        if(last.title!=='执行失败')last.title=job.composer?'需核对':'未完成'
        last.detail=resultDetail(job.result)
      }
      if (['running','queued'].includes(job.state)) {
        job.state = job.pendingSend?'review':'interrupted'
        job.result = job.pendingSend?'send-unknown':'restarted'
        delete job.pendingSend
        record(job,job.state)
      }
    }
    this.held = false
    this.save()
  }

  save() {
    this.storage?.save(this.jobs)
    if (this.file) {
      mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 })
      const part = this.file + '.' + randomUUID()
      const history=this.jobs.map(job=>job.goal?.length>1500||job.privateGoal
        ? {...job,goal:'已隐藏原文（仅当前会话可查看）',noRetry:true}:job)
      writeFileSync(part, JSON.stringify(history), { mode: 0o600, flag:'wx' })
      renameSync(part, this.file)
    }
    this.update({ jobs: this.jobs, held: this.held })
  }

  startLive(model,sessionId) {
    if (this.active || this.held || this.jobs.some(j=>j.state==='queued'))throw Error('请先结束当前桌面任务')
    return this.add({goal:'实时协作',mode:'control',kind:'conversation',model,sessionId},null,null,true)
  }

  add({ goal, planner, liveConfig, speechSource, shortcut, sessionId, textOnly, composer, kind = 'long', mode = 'guide', remote, model = defaultModel, until = '' }, parent, execution, duplex=false, stage) {
    if (typeof goal !== 'string' || !goal.trim() || goal.length > (stage && composer && !remote ? 65536 : 1500) ||
        !Object.hasOwn(budgets, kind) || !['guide','read','control'].includes(mode) ||
        typeof until !== 'string' || until.length > 160) throw Error('请核对任务内容、类型和回执')
    if (remote && (typeof remote.provider !== 'string' || typeof remote.model !== 'string' ||
        typeof remote.images !== 'boolean' || !/^[a-f0-9]{64}$/.test(remote.fingerprint))) throw Error('在线配置无效')
    if(planner)throw Error('不支持单独配置规划模型，请重新提交任务。')
    const selection=liveConfig && publicSelection(liveConfig)
    if(isRealtime(model) || liveConfig){
      if(remote || !selection || selection.model!==model)throw Error('online-config')
    }else checkModel(model)
    const job = { id:randomUUID(), goal:goal.trim(), model, kind, mode, until:until.trim(),
      created:Date.now(), state:'queued', completed:0, limit:budgets[kind].steps, result:'' }
    if(selection)job.liveConfig=selection
    if(['doubao','moss','system'].includes(speechSource))job.speechSource=speechSource
    if(composer!==undefined){
      if(!['floatTask','voiceTask'].includes(composer)||kind!=='conversation'||shortcut||until||execution||duplex)
        throw Error('Invalid composer task')
      job.composer=composer
    }
    if(textOnly===true){
      if(mode!=='read'||kind!=='conversation'||remote||shortcut||until||execution||duplex)throw Error('Invalid text task')
      job.textOnly=true
    }
    if(sessionId)job.sessionId=sessionId
    if(duplex)job.duplex=true
    if(execution)job.execution=execution
    const plan=direct({...job,shortcut})
    if(shortcut!==undefined){
      if(!plan||plan.routine!==shortcut||!['document','chinext'].includes(shortcut))throw Error('请重新选择快捷工具')
      job.shortcut=shortcut
    }
    if(plan)job.routine=plan.routine
    if (remote) {
      const {provider, model, images, fingerprint} = remote
      job.remote = {provider, model, images, fingerprint, ...(remote.vision===true && {vision:true})}
    }
    job.traceId=parent?.traceId??parent?.id??job.id
    if(parent)job.retryOf=parent.id
    stage?.(job)
    record(job,'queued')
    if(job.speechSource)record(job,'speech',{source:job.speechSource})
    this.jobs.push(job)
    this.save()
    this.schedule()
    return job.id
  }

  command({ op, id, ...fields },{fromPanel=false}={}) {
    const job = this.jobs.find(entry => entry.id === id)
    if (op === 'add') return this.add(fields)
    if (fromPanel && op==='cancel' && ['queued','running'].includes(job?.state))record(job,'human',{action:'cancel'})
    if (op === 'hold') this.held = !this.held
    else if (op === 'cancel' && job?.state === 'running') { record(job,'cancel'); this.active?.abort() }
    else if (op === 'cancel' && job?.state === 'queued') { job.state = job.result = 'cancelled'; record(job,'cancelled') }
    else if (op === 'remove' && job && job.state !== 'running') this.jobs.splice(this.jobs.indexOf(job), 1)
    else if (op === 'retry' && job && !job.noRetry && !job.duplex && !job.execution && !['running','queued'].includes(job.state)) {
      return this.add(job,job)
    }
    else return
    this.save()
    this.schedule()
  }

  // The red button ends this conversation. Never drain a different queued
  // workflow just because its predecessor was cancelled.
  endConversation() {
    this.currentPlan=undefined
    this.active?.abort()
    for(const job of this.jobs){
      if(job.state!=='queued')continue
      if(!job.composer){this.held=true;continue}
      job.state=job.result='cancelled'
      record(job,'cancelled')
    }
    this.save()
  }

  halt(){
    this.active?.abort()
    for(const job of this.jobs){
      if(job.state!=='queued')continue
      if(!job.composer){this.held=true;continue}
      job.state=job.result='cancelled'
      record(job,'cancelled')
    }
    this.save()
    return this.idle
  }

  stop() {
    this.held = true
    this.active?.abort()
  }

  schedule() {
    if (this.active || this.held) return
    const job = this.jobs.find(j=>j.state==='queued')
    if (!job) return
    const control = this.active = new AbortController()
    const plan=this.currentPlan=new CurrentPlan(job)
    job.state = 'running'
    record(job,'start')
    this.save()
    // Resident text and voice tasks share the conversation's explicit stop.
    // CLI, hosted, scheduled and remote invocations keep their own deadline.
    const persistent=job.composer && !job.remote && !job.textOnly
    const timed = persistent ? undefined : AbortSignal.timeout(budgets[job.kind].minutes * 60000)
    const signal = timed ? AbortSignal.any([timed,control.signal]) : control.signal
    const trace=(phase,info)=>{
      if(signal.aborted || job.state!=='running')return
      if(phase==='workflow')plan.start(info.step-1)
      record(job,phase,info)
      if(phase==='recover'){
        const step=plan.steps.find(s=>s.state==='running')??plan.steps.find(s=>s.state==='waiting')
        if(step)step.detail=job.trace.at(-1).detail
        job.recovering=job.trace.at(-1).detail
      }else if(phase==='act'||phase==='workflow')delete job.recovering
      this.save()
    }
    let planningError
    const present=(steps,source)=>{
      if(signal.aborted || job.state!=='running')return
      plan.set(steps,source)
      this.update({jobs:this.jobs,held:this.held})
    }
    trace.candidates=(steps,rules)=>{
      plan.rules=rules
      present(steps,'candidates')
    }
    trace.references=count=>{
      const step=plan.steps.find(s=>s.state==='running')
      if(step)step.notes=count
    }
    trace.sending=()=>{
      signal.throwIfAborted()
      job.noRetry=true
      job.pendingSend=true
      this.save()
    }
    trace.decision=info=>{
      if(!signal.aborted && job.state==='running')describeDecision(job,info)
    }
    trace.human=action=>trace('human',{action})
    trace.checkpoint=(index,label,state,frame,ms)=>{
      if(signal.aborted || job.state!=='running')return
      const receipt=plan.checkpoint(index,label,state,frame,ms)
      if(receipt && plan.source!=='candidates' && process.env.OPENSKYDIVE_NO_LOG!=='1')
        trace('receipt',{step:index+1,receipt})
      else this.update({jobs:this.jobs,held:this.held})
    }
    trace.edit=(index,goal)=>{
      const step=plan.steps[index]
      if(!step||step.state!=='waiting'||signal.aborted)return
      trace.human(goal?'revise':'skip')
      if(goal)step.goal=clean(goal,1500)
      else step.state='cancelled'
      this.update({jobs:this.jobs,held:this.held})
    }
    trace.replan=(index,steps)=>{
      if(signal.aborted || job.state!=='running')return
      const previous=plan.steps
      plan.set(steps,'planner')
      plan.steps.splice(0,index,...previous.slice(0,index))
      // Keep evidence already logged on the superseded attempt in job.trace.
      trace('replan',{step:index+1,total:steps.length})
    }
    trace.revise=(index,steps)=>{
      if(signal.aborted || job.state!=='running')return
      trace.human('correction')
      const previous=plan.steps
      plan.set(steps,'message')
      plan.steps.splice(0,index,...previous.slice(0,index))
      this.update({jobs:this.jobs,held:this.held})
    }
    trace.planned=present
    trace.planFailed=invalid=>{planningError=invalid?'plan-invalid':'plan-failed'}
    trace.settled=(index,status,ok)=>{
      if(signal.aborted || job.state!=='running')return
      plan.settle(index,status,ok)
      this.update({jobs:this.jobs,held:this.held})
    }
    const progress = (steps,action) => {
      if (signal.aborted || job.state !== 'running') return
      if(steps>job.completed && Object.hasOwn(verbs,action))(job.actions??=[]).push(action)
      if(job.actions?.length>128)job.actions.shift()
      job.completed = steps
      this.save()
    }
    this.idle = Promise.resolve().then(async () => {
      try {
        signal.throwIfAborted()
        const execute=()=>this.run(job,signal,progress,trace)
        const result = job.liveConfig ? await this.withLive(job.liveConfig,signal,execute) : await execute()
        signal.throwIfAborted()
        job.completed = result.completed
        job.result = result.status
        if(result.status==='doc-created')job.url=result.url
        if(result.status==='quote')job.quote=result.quote
        job.state = ['answered','draft-verified','message-visible','game-verified','read-answered','web-verified','taught','navigated','calculated','live-ended','marked','matched','filled','opened','quote','doc-created','env-ok'].includes(result.status) ? 'done' : 'review'
        if(job.state==='done' && plan.source!=='single' && plan.steps.some(s=>s.state!=='done')){
          job.state='review'
          job.result='unverified'
        }
      } catch (error) {
        job.state = control.signal.aborted ? 'cancelled' : 'interrupted'
        job.result = timed?.aborted ? 'timeout' : control.signal.aborted ? 'cancelled'
          : job.liveConfig && /online-config|Live 配置/.test(error.message) ? 'online-config'
          : job.liveConfig && /Live|钥匙串/.test(error.message) ? 'online-failed'
          : error.message?.includes('屏幕已锁定') ? 'locked'
          : error.message?.includes('无法独占桌面') ? 'desktop-busy'
          : error.message?.includes('DSH 已禁止') ? 'input-blocked'
          : error.message?.includes('OpenSkydive 已停止') ? 'user-stopped' : planningError??'interrupted'
        if(job.result===planningError && planningError)job.state='review'
      } finally {
        // Wait for the helper to release the desktop before the next job starts.
        if (job.state !== 'done' && this.jobs.some(j=>j.state==='queued'&&!j.composer)) this.held = true
        delete job.recovering
        delete job.context
        delete job.page
        delete job.voiceRun
        delete job.voiceDraft
        delete job.planMemory
        delete job.recall
        // An interruption cannot prove a submission did not take effect.
        if(job.pendingSend && !['message-visible','handoff-ready'].includes(job.result)){
          job.state='review'
          job.result='send-unknown'
        }
        delete job.pendingSend
        plan.finish(job)
        // Persist bounded receipts, never step text, screen labels or model output.
        if(process.env.OPENSKYDIVE_NO_LOG!=='1' && plan.source!=='candidates'){
          const entries=plan.steps.flatMap((step,i)=>(step.checkpoints??[]).map(c=>({...c,node:i+1})))
          if(entries.length)job.effects=entries.slice(-128)
        }
        record(job,job.state)
        this.active = undefined
        this.save()
        this.schedule()
      }
    })
  }
}
