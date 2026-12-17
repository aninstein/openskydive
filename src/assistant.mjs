import { setTimeout as sleep } from 'node:timers/promises'
import { direct, outcomes } from './intent.mjs'
import { runRoutine } from './routines.mjs'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { Bridge, executable } from './bridge.mjs'
import { runLocal } from './local.mjs'
import { withModel, ready, prepare } from './ollama.mjs'
import { market,catalog, defaultModel, selectModel, selectedModel } from './models.mjs'
import { TaskQueue } from './tasks.mjs'

export async function runDesktop(job, signal, progress, blocked = () => false, submitted = false, onAnswer, trace) {
  const plan=direct(job)
  if (plan && ['draft','manual'].includes(plan.routine))return runRoutine(plan,null,signal)
  if (!plan && !job.remote && !ready(job.model)) throw Error('请先准备本地模型')
  const bridge = new Bridge()
  const stopped = new AbortController()
  bridge.closed.then(() => stopped.abort())
  const combined = AbortSignal.any([signal, stopped.signal])
  const send = request => {
    if (job.mode === 'control' && blocked()) throw Error('DSH 已禁止系统输入')
    const start = request.op === 'routine' || request.op === 'start'
    return bridge.send(start && submitted ? {...request, submitted:true} : request, combined)
  }
  try {
    let answer
    const activity=async fields=>{
      if(fields.note.startsWith('模型反馈'))answer=fields.note
      await send({op:'activity',...fields})
    }
    const run=api=>runLocal(api,send,{...job,rounds:job.limit,activity,onAnswer,trace},combined,progress)
    const result=plan?await runRoutine(plan,send,combined):job.remote?await run(null):await withModel(combined,run)
    const note=answer||outcomes[result.status]||'任务已结束'
    if(!combined.aborted){
      try {
        await activity({step:result.completed,limit:job.limit,engine:plan?'快捷工具':job.remote?.model??catalog.find(m=>m.id===job.model)?.name??job.model,note})
        await sleep(answer?3600:1000,undefined,{signal:combined})
      }catch{} // A finished or denied helper has no panel to update.
    }
    return result
  } finally { await bridge.stop() }
}

// The panel initiates queue operations. DSH receives no task history or screenshots.
export function launchAssistant({ blocked = () => false, binary = executable, demo, transport, Personal,Workspace } = {}) {
  const ui = transport ?? spawn(binary, ['--assistant', ...(demo ? [demo.recording] : [])], { stdio:['pipe','pipe','inherit'] })
  const lifetime = new AbortController()
  const dir = join(homedir(),'Library/Application Support',Personal?'MySkydive':'dsh-openskydive')
  const settings = join(dir,'model.json')
  let personal
  let queue
  let preparing = false
  const write = message => {
    if (!lifetime.signal.aborted && ui.stdin.writable) ui.stdin.write(JSON.stringify(message) + '\n')
  }
  const workspace=Workspace?new Workspace(dir,write,lifetime.signal):null
  let model = demo ? defaultModel : selectedModel(settings)
  const update = (state, error = '') => write({ ...state, error, ready: ready(model), model, models:(workspace?market:catalog).map(entry => ({ ...entry, ready:ready(entry.id) })), preparing, blocked: blocked() })
  const refresh = error => update({ jobs: queue.jobs, held: queue.held }, error)
  const closed = new Promise(resolve => ui.once('close', async () => {
    lifetime.abort()
    personal?.close()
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
      const command = JSON.parse(line)
      if (command.op === 'quit') { ui.kill(); return }
      if (command.op === 'existing') return started.resolve('focused')
      if (command.op === 'ready' && !queue) {
        queue = new TaskQueue({
          storage:workspace?.storage,file:demo||workspace ? null : join(dir,'tasks.json'),
          run: demo?.run ?? ((job,signal,progress,trace) => job.execution ? workspace.execute(job,signal,progress,trace) : runDesktop(job,signal,progress,blocked,!!Personal,
            Personal ? answer=>{job.answer=answer} : undefined,trace)), update
        })
        if(Personal)personal=new Personal(dir,write,()=>queue.jobs)
        if(workspace)void workspace.init(personal,queue,refresh)
        started.resolve('opened')
        if (demo) await demo.start(queue, write)
      } else if(workspace && /^(skill|plugin|model|environment|ask)/.test(command.op) && (await workspace.handle(command))!==false) {
        return
      } else if(personal && ['ask','clearChat','remember','forget','editMemory','stopChat'].includes(command.op)) {
        await personal.handle({...command,model})
      } else if (command.op === 'select' && !preparing && !demo) {
        model = selectModel(command.id,settings)
        refresh()
      } else if(workspace && command.op==='prepare'){
        await workspace.handle({op:'modelInstall',id:model})
      } else if (command.op === 'prepare' && !preparing && !ready(model) && !demo) {
        preparing = true
        refresh()
        try { await prepare(lifetime.signal, undefined, model) }
        finally { preparing = false; refresh() }
      } else if (queue && !demo) {
        if (command.op === 'add') {
          const vision=workspace?.vision??model
          if (!direct(command) && !command.remote && !ready(vision)) return refresh('请先下载本地模型')
          command.model = vision
        }
        if (command.mode === 'control' && blocked()) return refresh('DSH 已禁止系统输入')
        queue.command(command)
      }
    } catch (err) {
      if (!queue) { started.reject(err); ui.kill() }
      else refresh('操作未完成，请检查模型、任务输入和本机权限。')
    }
  })
  return { started:started.promise, closed, show:()=>write({show:true}), stop:()=>{ui.kill();return closed} }
}
