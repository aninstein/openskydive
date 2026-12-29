#!/usr/bin/env node
import {hostRoute} from './workflow.mjs'
import {liveConfig,usesMotor,liveInventory} from './realtime-client.mjs'
import { displayFields,displayIntent } from './displays.mjs'
import pkgInfo from '../package.json' with { type: 'json' }
import { readFileSync } from 'node:fs'
import { cases, score } from './bench.mjs'
import { listLogs, readLog } from './journal.mjs'
import {originFor} from './task-origin.mjs'
import { focusAssistant,quitAssistant } from './result.mjs'
import { launchAssistant } from './assistant.mjs'
import { createEngine } from './engine.mjs'
import { cliBridge, withTaskIndicator } from './bridge.mjs'
import { callBoard } from './board.mjs'
import { serveMcp } from './mcp.mjs'
import { startRun, daemon, runCommand } from './daemon.mjs'
import { install } from './install.mjs'

const [op, ...args] = process.argv.slice(2)
const print = (data) => console.log(JSON.stringify(data))
async function main() {
  if(op==='quit' && !args.length)return print(await quitAssistant())
  const declared=args[0]==='--from-agent'
  const origin=declared?originFor({op,sourceAgent:args[1]},{required:true}):undefined
  if(declared)args.splice(0,2)
  if (op === '--version' || op === '-v') return console.log(pkgInfo.version)
  if (!op || ['-h', 'help', '--help'].includes(op))
    return console.log(`openskydive config | store | settings | float [--from-agent NAME] | quit | models list
openskydive config board | board open|status|save|close
openskydive board explain "GOAL" | board show JSON | board config [JSON]
openskydive doctor | mcp | local JSON | vision JSON | start JSON
openskydive session RUN_ID EVENT_JSON | recover SESSION_ID
openskydive observe|act|watch|ask|status|stop RUN_ID [JSON]
openskydive install [--codex|--claude|--trae|--opencode|--dsh] [--dry-run] [--no-model]  (current project)
openskydive web JSON | web RUN_ID JSON | logs [LOG_ID [OFFSET]] | report JSON
openskydive motion JSON [--arm]  (visual.actions: match, trace, hold)
openskydive play URL SCORE [--audio | --visual JSON | --discover] [--demo] [--once] [--evidence]
openskydive executors [NAME_PREFIX]
openskydive strategies
openskydive listen SECONDS
openskydive memory skill|remember|search|get|recall|forget|sync_status|refresh|rebuild|stats|drafts|forget_experience [JSON]
openskydive workflow JSON [--plan-only]
openskydive analyze JSON
openskydive background status|preview|enable|disable | task run -- PROGRAM [ARG ...]
openskydive task decide|auto|wait|plan JSON | task list | task status|check|pause|resume|cancel|history|follow TASK_ID
openskydive connector put JSON | connector list | schedule put|preview JSON | event emit|serve JSON
openskydive bench [review.json] | schema`)
  if (['task','connector','event','schedule','background'].includes(op)) {
    const { runTaskCLI } = await import('./scheduler/cli.mjs')
    return print(await runTaskCLI(op,args))
  }
  if(op==='memory'||op==='live-memory'){
    if(!args[0]||args.length>2)throw Error('Expected memory OPERATION [JSON]')
    const {memoryCall}=await import('./live-memory.mjs')
    if(args[0]==='skill'){
      const {bundle,id}=JSON.parse(args[1]??'{}')
      const {skillDraft}=await import('./teaching-timeline.mjs')
      const [note]=await memoryCall({operation:'get',id,bundle})
      if(!note)throw Error('未找到此教学记忆')
      return process.stdout.write(skillDraft(note,bundle))
    }
    return print(await memoryCall({...JSON.parse(args[1]??'{}'),operation:args[0]}))
  }
  if (op === 'workflow') {
    if(args.length!==1 && !(args.length===2&&args[1]==='--plan-only'))throw Error('Expected workflow JSON [--plan-only]')
    const payload=JSON.parse(args[0])
    const workflowOrigin=origin??originFor({...payload,op})
    if(origin && 'sourceAgent' in payload)throw Error('Duplicate sourceAgent')
    delete payload.sourceAgent
    if(payload.wait || (await import('./scheduler/policy.mjs')).deferredIntent(payload.goal)){
      const {task}=await import('./scheduler/client.mjs')
      return print(await task(args[1]?'decide':'auto',{...payload.wait,goal:payload.goal}))
    }
    if(Object.keys(payload).some(k=>!['goal','mode','controllers','plan','video','source','configured','planning','conversationAnchor',...Object.keys(displayFields)].includes(k)))throw Error('Unknown workflow option')
    const {goal,scope}=displayIntent(payload.goal,payload)
    if(payload.plan!==undefined && (payload.controllers!==undefined || !payload.plan || Array.isArray(payload.plan) || typeof payload.plan!=='object'))throw Error('Expected one structured plan')
    const {mode='guide',video=true,source=''}=payload
    let host=payload.plan??payload.controllers
    if(payload.planning!==undefined && (payload.planning!=='direct' || host || args[1] || mode==='read'))
      throw Error('direct 仅用于直接视觉操作或指引')
    const originalRequest=payload.goal
    if(typeof source!=='string'||source.length>120)throw Error('Invalid workflow source')
    if(typeof video!=='boolean')throw Error('Expected boolean video option')
    const {runDesktop,desktopPlan}=await import('./assistant.mjs')
    const abort=new AbortController()
    const signal=AbortSignal.any([abort.signal,AbortSignal.timeout(900000)])
    const cancel=()=>abort.abort()
    // An explicit local-only request must never upload to the Live account.
    const config=host||payload.configured===false ? undefined : liveConfig()
    const model=config?.model??'host'
    if(payload.configured!==undefined && typeof payload.configured!=='boolean')throw Error('Expected boolean configured')
    const {conversationAnchor}=payload
    if(conversationAnchor!==undefined){
      const {messageIntent}=await import('./message.mjs')
      if(!messageIntent(goal)?.self || mode!=='control' || host || typeof conversationAnchor!=='string' ||
        conversationAnchor.trim().length<10 || conversationAnchor.length>120 || /[\p{Cc}\p{Cf}]/u.test(conversationAnchor))
        throw Error('请为本人会话提供可核验的历史消息')
    }
    if(!config && !host){
      const plan=hostRoute(goal,mode)
      if(!plan.controllers){
        Object.assign(plan.next,scope,workflowOrigin&&{sourceAgent:workflowOrigin.sourceAgent})
        return print(plan)
      }
      host=plan.controllers
    }
    if(usesMotor(config) && args[1])throw Error('SASH 动作模型不生成文字计划，请直接运行桌面任务。')
    const selection=config?{liveConfig:config}:{}
    process.once('SIGINT',cancel)
    try {
      if(args[1]){
        const preview=async (active,phase)=>{
          const {success,...plan}=await desktopPlan({goal,originalRequest,...scope,...selection,mode,model,host,cli:true},active,phase)
          return {status:'planned',completed:0,successCriteria:success,...plan}
        }
        return print(host?await preview(signal):await withTaskIndicator('model',signal,preview))
      }
      const result=await runDesktop({goal,originalRequest,conversationAnchor,directVision:!host && payload.planning==='direct',...scope,...selection,mode,model,host,video,source,cli:true,kind:'conversation',limit:24},signal)
      return print(workflowOrigin?{...result,origin:workflowOrigin}:result)
    } finally {process.off('SIGINT',cancel)}
  }
  if (op === 'listen') {
    if(args.length !== 1) throw Error('Expected listen SECONDS')
    const { listen } = await import('./audio.mjs')
    const controller = new AbortController()
    const cancel = () => controller.abort()
    process.once('SIGINT',cancel)
    try { await listen(Number(args[0]),controller.signal,print) }
    finally { process.off('SIGINT',cancel) }
    return
  }
  if (op === 'strategies') {
    if (args.length) throw Error('Expected strategies')
    const { inventory } = await import('./navigation-store.mjs')
    return print(inventory())
  }
  if (op === 'executors') {
    if (args.length>1) throw Error('Expected executors [NAME_PREFIX]')
    const {findExecutors}=await import('./visual-executor.mjs')
    return print(findExecutors(args[0]?.toLowerCase()))
  }
  if (op === 'play') {
    const flags = args.slice(2)
    const discoverAt=flags.indexOf('--discover')
    const named=discoverAt>=0 && flags[discoverAt+1]!==undefined && !flags[discoverAt+1].startsWith('--')
    const discover=discoverAt<0?undefined:flags.splice(discoverAt,named?2:1)[1]??true
    const at = flags.indexOf('--visual')
    const visual = at < 0 ? undefined : JSON.parse(flags.splice(at,2)[1])
    if (args.length < 2 || flags.some(f=>!['--audio','--demo','--once','--evidence'].includes(f)))
      throw Error('Expected play URL SCORE [--audio | --visual JSON | --discover] [--demo] [--once] [--evidence]')
    const { playGame }=await import('./motion-auto.mjs')
    const { mkdtemp, writeFile }=await import('node:fs/promises')
    const evidence=flags.includes('--evidence')?await mkdtemp('play-'):undefined
    const abort=new AbortController()
    const cancel=()=>abort.abort()
    process.once('SIGINT',cancel)
    try {
      const result=await playGame({url:args[0],goal:Number(args[1]),visual,discover,audio:flags.includes('--audio'),attempts:flags.includes('--once')?1:3},{
        signal:abort.signal, demo:flags.includes('--demo'),
        report:(phase,info)=>console.error(JSON.stringify({phase,...info})),
        save:evidence?(n,stage,png)=>writeFile(evidence+'/'+n+'-'+stage+'.png',png,{mode:0o600}):undefined
      })
      return print({...result,evidence})
    } finally { process.off('SIGINT',cancel) }
  }
  if (op === 'motion') {
    const { runMotion } = await import('./motion-native.mjs')
    const abort = new AbortController()
    const cancel = () => abort.abort()
    const armed = args[1] === '--arm'
    if (args.length !== (armed ? 2 : 1)) throw Error('Expected motion JSON [--arm]')
    const opts = JSON.parse(args[0])
    if (armed && (!process.stdin.isTTY || opts.headless)) throw Error('--arm requires a visible window and terminal')
    const terminal = armed ? (await import('node:readline/promises')).createInterface({input:process.stdin,output:process.stderr}) : null
    process.once('SIGINT', cancel)
    terminal?.on('SIGINT', cancel)
    const pause = async (message, active) => {
      const signal = AbortSignal.any([active, AbortSignal.timeout(240000)])
      await terminal.question(message, {signal})
    }
    try {
      const outcome=await runMotion(opts, {
        signal:abort.signal,
        ready:armed ? active => pause('Ready. Press Enter to start, Ctrl+C to cancel.\n', active) : undefined,
        finished:armed ? active => pause('Control stopped. Press Enter to close the window.\n', active) : undefined,
      })
      return print(outcome)
    } finally {
      terminal?.close()
      process.off('SIGINT', cancel)
    }
  }
  if (op === 'board') {
    const [command='open',...params]=args
    if(command==='settings')return openUI('board-settings')
    if(params.length>1&&command!=='explain')throw Error('Expected a single board argument')
    const options=command==='explain'?{goal:params.join(' ')}:
      ['show','config'].includes(command)&&params.length?JSON.parse(params[0]):{}
    if(!options||Array.isArray(options)||typeof options!=='object'||'command' in options||
      params.length&&!['explain','show','config'].includes(command))throw Error('Invalid board arguments')
    return print(await callBoard({...options,command}))
  }
  if (op === '_activity') return openUI('activity')
  if (op === 'mcp') {
    if(args.some(arg=>arg!=='--require-source-agent'))throw Error('Unknown MCP option')
    return serveMcp(undefined,undefined,undefined,{requireSource:args.includes('--require-source-agent')})
  }
  if (op === '_serve' && process.send) return daemon()
  if (['config', 'store', 'settings', 'float'].includes(op)) {
    return openUI(op==='config' && args[0]==='board' ? 'board-settings' : op,origin)
  }
  if(op==='models' && (!args.length || args.length===1&&args[0]==='list'))return print(liveInventory())
  if(['models','engines','prepare'].includes(op))throw Error('只支持在线 API，请运行 openskydive config。')
  if (op === 'install') {
    const dry = args.includes('--dry-run')
    const hosts = args.filter((a) => !['--dry-run', '--no-model'].includes(a))
    if (hosts.length > 1) throw Error('Choose one host per install')
    const host = hosts[0]?.replace(/^--/, '')
    const plan = host === undefined ? { dryRun: dry } : install(host, process.cwd(), true)
    const live=liveConfig()?.model??null
    if (dry)return print({...plan,live,setup:'openskydive config',download:false})
    return print({...(host ? install(host,process.cwd()) : {}),live,setup:'openskydive config'})
  }
  if (op === 'bench') return print(args.length ? score(JSON.parse(readFileSync(args[0],'utf8'))) : cases())
  if (op === 'logs') return print(args.length ? readLog(args[0],Number(args[1] ?? 0)) : listLogs())
  const engine = createEngine(cliBridge)
  if(op==='analyze' && args.length===1)return print(await engine.call({...JSON.parse(args[0]),op}))
  if (op === 'report') return print(await engine.call({...JSON.parse(args[0] || '{}'),op}))
  if (op === 'web') {
    const existing = args.length > 1
    const request = {...JSON.parse(args[existing ? 1 : 0] || '{}'),op}
    return print(existing ? await runCommand(args[0],request) : await startRun(request))
  }
  if (op === 'session' && args.length===2) return print(await runCommand(args[0],{op,change:JSON.parse(args[1])}))
  if (op === 'recover' && args.length===1) return print(await engine.call({op:'session',change:{event:'recover',sessionId:args[0]}}))
  if (op === 'schema') return print(engine.definition)
  if (op === 'doctor' || (op === 'status' && !args.length)) return print(await engine.call({ op: 'status' }))
  if (op === 'local' || op === 'vision' || op === 'start') {
    const request = { ...JSON.parse(args[0] || '{}'), op }
    if(origin && 'sourceAgent' in request)throw Error('Duplicate sourceAgent')
    if(origin)request.sourceAgent=origin.sourceAgent
    originFor(request)
    if(op==='local') for(const key of Object.keys(request))
      if(!Object.hasOwn(engine.definition.inputSchema.properties,key)) throw Error('Invalid field: '+key)
    if(op==='local'&&(request.spec||(await import('./scheduler/policy.mjs')).deferredIntent(request.goal))){
      if(request.voiceLaunch!==undefined)throw Error('Voice launch cannot be deferred')
      if(request.live!==undefined||request.liveAudio!==undefined)throw Error('Live requires an immediate local video task')
      const {task}=await import('./scheduler/client.mjs')
      return print(await task('auto',{...request.spec,goal:request.goal}))
    }
    return print(op === 'start' ? await startRun(request) : await engine.call(request))
  }
  if (['observe', 'act', 'watch', 'ask', 'stop', 'status'].includes(op))
    return print(await runCommand(args[0], { ...JSON.parse(args[1] || '{}'), op }))
  throw Error('Unknown command. Run openskydive --help')
}
async function openUI(entry,origin) {
  if(await focusAssistant(entry)){
    if(origin)print({status:'existing',originBound:false})
    return
  }
  const app=launchAssistant({entry,origin})
  process.once('SIGINT',()=>app.stop())
  if(await app.started==='existing')await focusAssistant(entry,true)
  return app.closed
}
main().catch((e) => {
  console.error(JSON.stringify({ error: e.message }))
  process.exitCode = 1
})
