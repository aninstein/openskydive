import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

import { record } from './trace.mjs'
import { verbs } from './vision.mjs'
import { direct } from './intent.mjs'
import { checkModel, defaultModel } from './models.mjs'

export const budgets = {
  short: { steps: 4, minutes: 3 },
  long: { steps: 24, minutes: 15 },
  conversation: { steps: 96, minutes: 45 }
}

export class TaskQueue {
  constructor({ file, run, update, storage }) {
    this.file = file
    this.run = run
    this.update = update
    this.storage=storage
    this.jobs = storage ? storage.load() : file && existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : []
    // A crashed click or a pending approval must never be replayed on launch.
    for (const job of this.jobs) {
      job.model ??= defaultModel
      if (['running','queued'].includes(job.state)) {
        job.state = 'interrupted'
        job.result = 'restarted'
        record(job,'interrupted')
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
      writeFileSync(part, JSON.stringify(this.jobs), { mode: 0o600, flag:'wx' })
      renameSync(part, this.file)
    }
    this.update({ jobs: this.jobs, held: this.held })
  }

  startLive(model,sessionId) {
    if (this.active || this.held || this.jobs.some(j=>j.state==='queued'))throw Error('请先结束当前桌面任务')
    return this.add({goal:'实时协作',mode:'control',kind:'conversation',model,sessionId},null,null,true)
  }

  add({ goal, shortcut, sessionId, kind = 'long', mode = 'guide', remote, model = defaultModel, until = '' }, parent, execution, duplex=false) {
    if (typeof goal !== 'string' || !goal.trim() || goal.length > 1500 ||
        !Object.hasOwn(budgets, kind) || !['guide','read','control'].includes(mode) ||
        typeof until !== 'string' || until.length > 160) throw Error('请核对任务内容、类型和回执')
    if (remote && (typeof remote.provider !== 'string' || typeof remote.model !== 'string' ||
        typeof remote.images !== 'boolean' || !/^[a-f0-9]{64}$/.test(remote.fingerprint))) throw Error('在线配置无效')
    const job = { id:randomUUID(), goal:goal.trim(), model:checkModel(model), kind, mode, until:until.trim(),
      created:Date.now(), state:'queued', completed:0, limit:budgets[kind].steps, result:'' }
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
    record(job,'queued')
    this.jobs.push(job)
    this.save()
    this.schedule()
    return job.id
  }

  command({ op, id, ...fields }) {
    const job = this.jobs.find(entry => entry.id === id)
    if (op === 'add') return this.add(fields)
    if (op === 'hold') this.held = !this.held
    else if (op === 'cancel' && job?.state === 'running') { record(job,'cancel'); this.active?.abort() }
    else if (op === 'cancel' && job?.state === 'queued') { job.state = job.result = 'cancelled'; record(job,'cancelled') }
    else if (op === 'remove' && job && job.state !== 'running') this.jobs.splice(this.jobs.indexOf(job), 1)
    else if (op === 'retry' && job && !job.duplex && !job.execution && !['running','queued'].includes(job.state)) return this.add(job,job)
    else return
    this.save()
    this.schedule()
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
    job.state = 'running'
    record(job,'start')
    this.save()
    const timed = AbortSignal.timeout(budgets[job.kind].minutes * 60000)
    const signal = AbortSignal.any([timed,control.signal])
    const trace=(phase,info)=>{
      if(signal.aborted || job.state!=='running')return
      record(job,phase,info)
      this.save()
    }
    const progress = (steps,action) => {
      if (signal.aborted || job.state !== 'running') return
      if(steps>job.completed && Object.hasOwn(verbs,action))(job.actions??=[]).push(action)
      job.completed = steps
      this.save()
    }
    this.idle = Promise.resolve().then(async () => {
      try {
        signal.throwIfAborted()
        const result = await this.run(job, signal, progress,trace)
        signal.throwIfAborted()
        job.completed = result.completed
        job.result = result.status
        if(result.status==='doc-created')job.url=result.url
        if(result.status==='quote')job.quote=result.quote
        job.state = ['game-verified','read-answered','web-verified','taught','navigated','calculated','live-ended','marked','matched','filled','opened','quote','doc-created','env-ok'].includes(result.status) ? 'done' : 'review'
      } catch (error) {
        job.state = control.signal.aborted ? 'cancelled' : 'interrupted'
        job.result = timed.aborted ? 'timeout' : control.signal.aborted ? 'cancelled'
          : error.message?.includes('屏幕已锁定') ? 'locked'
          : error.message?.includes('无法独占桌面') ? 'desktop-busy'
          : error.message?.includes('DSH 已禁止') ? 'input-blocked'
          : error.message?.includes('OpenSkydive 已停止') ? 'user-stopped' : 'interrupted'
      } finally {
        // Wait for the helper to release the desktop before the next job starts.
        if (job.state !== 'done' && this.jobs.some(j=>j.state==='queued')) this.held = true
        delete job.context
        delete job.page
        delete job.voiceRun
        delete job.voiceDraft
        delete job.planMemory
        delete job.recall
        record(job,job.state)
        this.active = undefined
        this.save()
        this.schedule()
      }
    })
  }
}
