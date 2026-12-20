import { boardConfig, boardRequest, explainBoard } from './board.mjs'
import { inkIntent } from './ink.mjs'
import { Experience } from './experience.mjs'
import { planTasks, executePlan, PlanMemory, gameRequest } from './workflow.mjs'
import { playGame } from './motion-auto.mjs'
import { gameReceipt } from './live-game.mjs'
import { DesktopLink } from './desktop-link.mjs'
import { serveCards } from './result.mjs'
import { BrowserRun, formPlan, fillForm } from './browser.mjs'
import { journal } from './journal.mjs'
import {refreshCatalog} from './catalog-sync.mjs'
import {store,refreshStore} from './ollama-store.mjs'
import { reloadCatalog, catalogWarning, catalogUpdatedAt, createCatalog } from './model-catalog.mjs'
import {choices,manageModel} from './model-manager.mjs'
import {runSearch} from './web-task.mjs'
import { setTimeout as sleep } from 'node:timers/promises'
import { tutorial } from './tutorial.mjs'
import { annotationIntent, explicitDesktop, direct, outcomes, personalPlan, searchTask, lessonPlan, webContinuation } from './intent.mjs'
import { runRoutine } from './routines.mjs'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { Bridge, executable } from './bridge.mjs'
import { runLocal } from './local.mjs'
import { withModel, withLazyModel, ready } from './ollama.mjs'
import { market,catalog, defaultModel, selectModel, selectedModel, visionSettings } from './models.mjs'
import { runDuplex } from './duplex.mjs'
import { TaskQueue } from './tasks.mjs'

export async function runDesktop(job, signal, progress = () => {}, blocked = () => false, submitted = false, onAnswer, trace = () => {}, caption = () => {}, attach = () => {}) {
  const args=[signal,progress,blocked,submitted,onAnswer,trace,caption,attach]
  // These already have their own planner or an explicit, fixed user-selected action.
  if(job.duplex || job.remote || job.shortcut || !job.goal || (!job.host && !ready(job.model)))
    return runStep(job,...args)
  const plan=api=>planTasks({goal:job.goal,mode:job.mode,model:job.model,signal,api,until:job.until,
    context:job.context,memory:job.planMemory,host:job.host})
  const workflow=job.host ? await plan() : await withModel(signal,plan)
  let completed=0
  const run=await executePlan(workflow,signal,async (step,index,total)=>{
    trace('workflow',{step:index+1,total,controller:step.controller})
    if(completed>=job.limit)return {status:'step-limit',completed:0}
    if(step.mode==='control' && blocked())throw Error('DSH 已禁止系统输入')
    const part={...job,...step,context:job.context,limit:job.limit-completed}
    const count=(n,kind)=>progress(completed+n,kind)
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
      if(job.experienceStore){
        try{job.experienceStore.episode({route:'workflow',status:result.status,completed:result.completed,
          ms:data.trials.reduce((n,t)=>n+t.durationMs,0)})}
        catch{result.memory={status:'unavailable'}}
      }
      onAnswer?.(result.answer)
      count(1,'click')
    } else {
      let response
      result=await runStep(part,signal,count,blocked,submitted,text=>{response=text;onAnswer?.(text)},trace,caption,attach)
      if(response && step.mode==='read' && result.status==='model-reports-done')result={...result,status:'read-answered',answer:response}
      job.logId=part.logId
    }
    completed+=result.completed||0
    return result
  })
  return {...run.results.at(-1),...run}
}

async function runStep(job,...args) {
  if(!job.experienceStore)return runDesktopStep(job,...args)
  const experience=new Experience(job.experienceStore,{...job,rounds:job.limit},'workflow')
  try {
    const task={...job,experience}
    const result=await runDesktopStep(task,...args)
    job.logId=task.logId
    const learned=experience.finish(result,!args[0].aborted)
    if(learned)result.memory=learned
    return result
  }catch(error){
    experience.finish({status:'interrupted'},false)
    throw error
  }
}
async function runDesktopStep(job,signal,progress,blocked,submitted,onAnswer,trace,caption,attach) {
  const log = journal()
  job.logId = log.info.logId
  log.write('begin',{route:'desktop'})
  const form = !job.remote && !job.duplex && job.mode === 'control' && !job.until && formPlan(job.goal)
  const search=(!job.controller||job.controller==='search') && (submitted||job.host) && !job.remote && !job.duplex && job.kind==="conversation" && job.mode==="control" && searchTask(job.goal)
  const lesson=(job.mode==='control'||!lessonPlan(job.goal)?.demo) && !annotationIntent(job.goal) && !search && submitted && !job.remote && !job.duplex && job.kind==='conversation' && lessonPlan(job.goal)
  const plan=lesson||search||(job.controller&&job.controller!=='quick')?null:
    submitted||job.controller==='quick'?personalPlan(job):direct(job)
  if (!form && !plan && !search && !job.remote && !ready(job.model)) {
    log.write('error',{status:'model-unavailable'})
    throw Error('请先准备本地模型')
  }
  const bridge = new Bridge()
  attach(bridge)
  const stopped = new AbortController()
  bridge.closed.then(() => stopped.abort())
  const combined = AbortSignal.any([signal, stopped.signal])
  const send = async request => {
    if (job.mode === 'control' && blocked()) throw Error('DSH 已禁止系统输入')
    const start = request.op === 'webStart' || request.op === 'routine' || request.op === 'start' || request.op === 'duplex'
    const response = await bridge.send(start ? {...request, submitted, panel:bridge.preferences} : request, combined)
    if (['start','observe','act','routine'].includes(request.op))
      log.write(request.op,{status:response.status,completed:response.completed,interrupted:response.interrupted})
    return response
  }
  try {
    if (form) {
      const browser = new BrowserRun({makeBridge:()=>({send,closed:bridge.closed,stop:()=>bridge.stop()})})
      try {
        const result = await fillForm(form,browser,combined,log,progress)
        const verified = result.status === 'web-verified'
        const answer = verified ? '已回读核对表单，未提交。' : '表单未能完整核对，未提交。'
        await send({op:'hostQuestion',prompt:answer+' 请检查浏览器窗口，完成后关闭临时窗口。',options:['关闭临时窗口']})
        onAnswer?.(answer)
        log.write('result',{...result,answer})
        return {...result,answer}
      } finally { await browser.close() }
    }
    if(job.duplex && submitted && !job.remote && job.mode==='control') {
      const result = await withModel(combined,api=>runDuplex(api,bridge,send,job,combined,progress,trace))
      log.write('result',result)
      return result
    }
    let answer
    const activity=async fields=>{
      if(fields.note.startsWith('模型反馈'))answer=fields.note
      await send({op:'activity',...fields})
    }
    const follow=submitted && !job.remote && job.mode==='control' && !plan && !lesson && webContinuation(job.goal)
    const run=api=>runLocal(api,send,{...job,...(follow&&{goal:follow.remaining,navigate:follow.page}),
      context:job.context,interactive:submitted && !job.remote,rounds:job.limit,activity,onAnswer,trace,turn:()=>bridge.turn.signal},combined,progress)
    const launching = ['wechat','application','webpage','calculator'].includes(plan?.routine)
    if (launching) trace('act',{step:1,action:'open'})
    let result
    if(search)result=await runSearch(send,job,search,combined,progress,trace,caption)
    else if(lesson)result=await withModel(combined,api=>tutorial(api,send,job,lesson,combined,()=>bridge.turn.signal,progress,trace,caption))
    else if(plan)result=await runRoutine(plan,send,combined)
    else result=job.remote?await run(null):await (job.experience ? withLazyModel : withModel)(combined,run)
    if((search||lesson) && result.answer)onAnswer?.(result.answer)
    if (launching) {
      if (result.completed>0) progress(result.completed,'open')
      if(result.answer)onAnswer?.(result.answer)
      trace('verify',{step:1,completed:result.completed,interrupted:!['opened','navigated','calculated'].includes(result.status)})
    }
    const note=result.answer||answer||outcomes[result.status]||'任务已结束'
    if(!combined.aborted){
      try {
        await activity({final:true,step:result.completed,limit:job.limit,engine:plan?'快捷工具':job.remote?.model??catalog.find(m=>m.id===job.model)?.name??job.model,note})
        await sleep(answer?3600:1000,undefined,{signal:combined})
      }catch{} // A finished or denied helper has no panel to update.
    }
    log.write('result',{...result,answer:result.answer ?? job.answer ?? answer})
    return result
  } catch (error) {
    log.write('error',{status:signal.aborted?'cancelled':error.message.includes('屏幕已锁定')?'locked':'interrupted'})
    throw error
  } finally { await bridge.stop() }
}

// Only explicit requests to act get control in the floating composer. The board keeps its own mode.
export function localSubmission({op,goal,mode,until,remote}) {
  if(op==='floatTask' && !remote) {
    const lesson=lessonPlan(goal)
    if(annotationIntent(goal) || (lesson && !lesson.demo))mode='guide'
    else if(/^(?:请|帮我)?(?:读一下屏幕|看看屏幕)/u.test(goal))mode='read'
    else if(explicitDesktop(goal))mode='control'
  }
  return {goal,mode,until,remote,kind:'conversation'}
}

// The panel initiates queue operations. DSH receives no task history or screenshots.
export function launchAssistant({ blocked = () => false, binary = executable, demo, transport, Personal,Workspace,entry, dataDirectory } = {}) {
  const ui = transport ?? spawn(binary, ['--assistant', ...(entry ? ['--'+entry] : []), ...(demo ? [demo.recording] : [])], { stdio:['pipe','pipe','inherit'] })
  const lifetime = new AbortController()
  const dir = dataDirectory ?? join(homedir(),'Library/Application Support',Personal?'OpenSkydive/Desktop':'dsh-openskydive')
  const settings = join(dir,'model.json')
  let personal, liveBridge, preferences, panelJob, cardReceipt
  function connectPanel(job, bridge) {
    panelJob = job.id
    liveBridge = bridge
    bridge.preferences = preferences
    bridge.onPanel = ({mode, panel, paused, question, waiting}) => {
      if(liveBridge !== bridge) return
      if(panel) preferences = {...panel, recording:preferences?.recording ?? false, hidden:preferences?.hidden ?? false}
      write({panelEvent:mode, id:job.id, panel:preferences, paused, question, waiting})
    }
    bridge.closed.then(()=>{
      if(liveBridge !== bridge) return
      liveBridge = panelJob = undefined
      write({panelEvent:'closed',id:job.id})
    })
  }
  // Submission belongs to this native UI action only. Never persist or inherit it on retry.
  const localSubmissions = new WeakSet()
  let queue
  const plans = new PlanMemory()
  let preparing = false, download, syncing = false
  const send = message => {
    if (!lifetime.signal.aborted && ui.stdin.writable) ui.stdin.write(JSON.stringify(message) + '\n')
  }
  const desktop = !demo && !Personal && !transport ? new DesktopLink(send,lifetime.signal) : null
  const write = desktop ? message=>desktop.publish(message) : send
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
        inkPlan=await explainBoard(goal,active,workspace?.vision??model)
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
  const workspace=Workspace?new Workspace(dir,write,lifetime.signal,visionSettings):null
  let model = demo ? defaultModel : selectedModel(settings)
  const update = (state, error = '') => {
    personal?.desktopUpdate?.(state.jobs)
    write({ ...state, error, ready: ready(model), model, models:(workspace?market:catalog).map(entry => ({ ...entry, ready:ready(entry.id) })), preparing, blocked: blocked() })
  }
  const refresh = error => update({ jobs: queue.jobs, held: queue.held }, error)
  let snapshot
  const signature = (id,items) => JSON.stringify([id,items,catalogWarning,catalogUpdatedAt])
  const publishModels = (busy='',message='',items=choices(!!desktop?.root)) => {
    snapshot = signature(model,items)
    write({harness:{
      models:items,catalogWarning,catalogUpdatedAt,skills:[],plugins:[],market:[],running:false,canRestore:false,vision:model,busy,message
    }})
  }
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
      if (command.op === 'existing') return started.resolve('existing')
      if (command.op === 'cardReceipt') return cardReceipt?.(command)
      if (queue && desktop?.route(command)) return
      if (command.op === 'ready' && !queue) {
        if (!demo && !Personal) {
          cardReceipt = serveCards(write,lifetime.signal,board,navigate=>{
            desktop?.discoverChange()
            if(navigate==='desktop') desktop?.route({op:'desktopOpen'})
            else write({navigate})
          })
          syncBoard()
          const timer=setInterval(syncBoard,1200)
          timer.unref()
          lifetime.signal.addEventListener('abort',()=>clearInterval(timer),{once:true})
        }
        queue = new TaskQueue({
          storage:workspace?.storage,file:demo||workspace ? null : join(dir,'tasks.json'),
          run: demo?.run ?? ((job,signal,progress,trace) => {
            if(job.execution)return workspace.execute(job,signal,progress,trace)
            const local = localSubmissions.has(job)
            // A complete launch or browser search doesn't need to load the vision planner.
            const run = local && personalPlan(job) && !searchTask(job.goal) && !lessonPlan(job.goal) ? runStep : runDesktop
            return run(job,signal,progress,blocked,!!Personal || local,
              answer=>{if(Personal)job.answer=answer;else write({taskAnswer:answer,id:job.id})},
              trace,lesson=>write({lesson}),bridge=>connectPanel(job,bridge))
          }), update
        })
        if(!Personal && !demo) {
          desktop?.discoverChange(true)
          if(entry==='desktop')desktop?.route({op:'desktopOpen'})
          publishModels()
          // A CLI pull/use may finish while the settings window is already open.
          const sync=setInterval(()=>{
            if(preparing)return
            reloadCatalog()
            const id=selectedModel(settings), items=choices(!!desktop?.root)
            if(snapshot===signature(id,items))return
            model=id
            refresh()
            publishModels('','',items)
          },2500)
          sync.unref()
          lifetime.signal.addEventListener('abort',()=>clearInterval(sync),{once:true})
        }
        if(Personal){
          personal=new Personal(dir,write,()=>queue.jobs)
          personal.drawInk=plan=>write({inkPlan:plan})
          personal.interrupt=async()=>{
            for(const queued of queue.jobs.filter(j=>j.state==='queued' && personal.pending.has(j.id)))queue.command({op:'cancel',id:queued.id})
            const current=queue.jobs.find(j=>j.state==='running' && personal.pending.has(j.id))
            if(current){
              queue.command({op:'cancel',id:current.id})
              await queue.idle
            }
          }
          personal.desktop=(goal,cmd,input)=>{
            if(blocked())return {error:'系统输入已禁用'}
            if(queue.held)return {error:'任务队列已暂停，请在任务看板继续'}
            if(queue.active && !queue.jobs.some(j=>j.state==='running' && personal.pending.has(j.id)))return {error:'桌面正在执行其他任务'}
            const lesson=lessonPlan(goal)
            const mode=annotationIntent(goal)?'guide':searchTask(goal)?'control':lesson?(lesson.demo?'control':'guide'):
              /^(?:请|帮我)?(?:读一下屏幕|看看屏幕)/u.test(goal)?'read':'control'
            const modelID=workspace?.vision??model
            if(!formPlan(goal)&&!searchTask(goal)&&!personalPlan({goal,mode})&&!ready(modelID))return {error:'请在模型页准备本机视觉模型'}
            // A chat model selection does not authorize sending screen data to it.
            const id=queue.add({goal,mode,model:modelID,kind:'conversation',sessionId:personal.sessionId})
            Object.defineProperty(queue.jobs.find(j=>j.id===id),'planMemory',{value:plans,configurable:true})
            // Keep contextual references in RAM, out of run storage and UI snapshots.
            if(input)Object.defineProperty(queue.jobs.find(j=>j.id===id),'context',{value:{
              history:input.history.slice(-6), preferences:input.preferences, skills:input.skills
            },configurable:true})
            return {id}
          }
        }
        if(workspace)void workspace.init(personal,queue,refresh)
        started.resolve('opened')
        if(!demo&&!Personal){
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
          else {
            const kind=inkIntent(command.text)
            if(!kind)return write({forwardFloating:command.text})
            write({boardAccepted:true})
            await board(['open','close','save'].includes(kind)?{command:kind}:{command:'explain',goal:command.text})
          }
        }catch(error){if(error.name!=='AbortError')write({boardError:error.message})}
      } else if(!demo && command.op==='catalogPath') {
        try { write({catalogPath:createCatalog(),action:command.id}) }
        catch { write({catalogMessage:'无法创建本机配置文件。'}) }
      } else if(!demo && command.op==='storeList') {
        write({store})
      } else if(!demo && ['catalogRefresh','storeRefresh'].includes(command.op)) {
        if(syncing)return
        syncing=true
        const progress=catalogProgress=>write({catalogProgress})
        let message=''
        try {
          if(command.op==='storeRefresh') {
            progress('正在读取 Ollama 视觉模型')
            await refreshStore(lifetime.signal,progress)
            write({store})
            message='已从 Ollama 更新本地视觉模型。'
          } else {
            progress('正在读取 GitHub 清单')
            const result=await refreshCatalog(lifetime.signal)
            message=result.message
            if(result.ok) {
              refresh()
              if(workspace)workspace.publish()
              else publishModels()
            }
          }
        } catch { message='未能更新 Ollama 商店，继续使用上次可用的列表。' }
        finally {syncing=false;write({catalogProgress:'',catalogMessage:message})}
      } else if(command.op==='schedulerWake'&&!demo){
        const {task,installed}=await import('./scheduler/client.mjs')
        if(installed())await task('wake')
      } else if(command.op==='background'&&!demo){
        if(personal)await personal.background.control(command.command,command.spec)
        else {
          const {task}=await import('./scheduler/client.mjs')
          if(!['list','pause','resume','cancel','check'].includes(command.command))throw Error('不支持的后台操作')
          if(command.command!=='list')await task(command.command,command.spec)
          write({deferred:(await task('list')).tasks})
        }
      } else if(command.op==='panel'){
        if(command.action==='preferences'){
          preferences=command.panel
          if(liveBridge) liveBridge.preferences=preferences
          liveBridge?.panel(preferences.recording?'recording':'muted')
        } else if(command.id===panelJob && ['show','pause','resume','hide','answer'].includes(command.action)){
          liveBridge?.panel(command.action,command.note)
        }
      } else if(personal && command.op==='liveText'){
        if(!liveBridge?.liveText(command.text))refresh('请在实时协作开始或继续后再发送')
      } else if(personal && command.op==='interruptChat'){
        await personal.handle({op:'stopChat'})
        await personal.interrupt()
      } else if(personal?.sessionCommand && command.op.startsWith('session')) {
        await personal.sessionCommand(command)
      } else if(workspace && /^(skill|plugin|model|environment|ask)/.test(command.op) && (await workspace.handle(command))!==false) {
        return
      } else if(personal && ['ask','clearChat','remember','forget','editMemory','stopChat'].includes(command.op)) {
        await personal.handle({...command,model})
      } else if(!workspace && !demo && command.op==='modelStop') {
        download?.abort()
      } else if(!workspace && !demo && ['modelInstall','modelVerify','prepare'].includes(command.op)) {
        if(preparing)return
        const id=command.id||model
        preparing=true
        download=new AbortController()
        refresh()
        publishModels('正在准备模型')
        let message=''
        try {
          message=await manageModel(command.op==='modelVerify'?'verify':'pull',id,
            AbortSignal.any([download.signal,lifetime.signal]),s=>publishModels(s),!!desktop?.root)
        } catch(e) { message=download.signal.aborted?'下载或校验已停止':'未完成 · '+e.message.slice(0,160) }
        finally { preparing=false;download=null;refresh();publishModels('',message) }
      } else if (command.op === 'select' && !preparing && !demo) {
        if(!ready(command.id) || (!workspace && !catalog.some(m=>m.id===command.id)))throw Error('Unsupported model')
        model = selectModel(command.id,settings)
        if(!workspace)publishModels()
        refresh()
      } else if(workspace && command.op==='prepare'){
        await workspace.handle({op:'modelInstall',id:model})
      } else if (queue && !demo) {
        if (command.op==='duplex' && Personal && workspace && !blocked()) {
          if (!ready(workspace.vision)) return refresh('请先准备本地视觉模型')
          if (queue.active || queue.held) return refresh('请先结束当前任务并解除队列暂停')
          const id=queue.startLive(workspace.vision,personal.sessionId)
          const live=queue.jobs.find(j=>j.id===id)
          Object.defineProperties(live,{
            planMemory:{value:plans,configurable:true},
            recall:{value:text=>({preferences:personal.lookup(text,'个人',false).slice(0,3).map(m=>m.text.slice(0,520))}),configurable:true}
          })
          if (command.evidence === true)
            Object.defineProperty(queue.jobs.find(j=>j.id===id),'evidence',{value:true,configurable:true})
          if (typeof command.voiceDraft==='string'){
            const job=queue.jobs.find(j=>j.id===id)
            Object.defineProperties(job,{
              voiceDraft:{value:command.voiceDraft,configurable:true},
              voiceRun:{value:command.voiceRun===true,configurable:true},
              page:{value:command.page,configurable:true}
            })
          }
          return
        }
        if (!Personal && ['floatTask','voiceTask'].includes(command.op)) {
          const busy = queue.active || queue.held
          if(busy && command.op==='floatTask')return refresh('请先结束当前任务并解除队列暂停')
          const job = localSubmission(command)
          if(job.mode==='control' && blocked())return refresh('DSH 已禁止系统输入')
          const submitted = !busy && !job.remote && preferences?.review === false
          if(!job.remote && !direct(job) && !(submitted && personalPlan(job)) && !ready(model))
            return refresh('请先下载本地模型')
          const id = queue.add({...job,model})
          if(submitted)localSubmissions.add(queue.jobs.find(j=>j.id===id))
          return
        }
        if (command.op === 'add') {
          const vision=workspace?.vision??model
          if (!direct(command) && !(command.mode==='control' && formPlan(command.goal)) && !command.remote && !ready(vision)) return refresh('请先下载本地模型')
          if(Personal){command.kind='conversation'; command.sessionId=personal.sessionId}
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
