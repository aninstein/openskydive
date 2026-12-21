#!/usr/bin/env node
import { displayFields,displayIntent } from './displays.mjs'
import {manageEngine} from './engine-plugins.mjs'
import pkgInfo from '../package.json' with { type: 'json' }
import { readFileSync } from 'node:fs'
import { cases, score } from './bench.mjs'
import { listLogs, readLog } from './journal.mjs'
import { inventory, manageModel } from './model-manager.mjs'
import { refreshCatalog } from './catalog-sync.mjs'
import { refreshStore, store } from './ollama-store.mjs'
import { createCatalog, catalogUpdatedAt } from './model-catalog.mjs'
import { defaultModel } from './models.mjs'
import { ready } from './ollama.mjs'
import { focusAssistant } from './result.mjs'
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
  if (op === '--version' || op === '-v') return console.log(pkgInfo.version)
  if (!op || ['-h', 'help', '--help'].includes(op))
    return console.log(`openskydive config | store | settings | float | models [list|config|refresh|store [--refresh]|pull|verify|use] [MODEL]
openskydive engines [list|install|update] [llama.cpp]
openskydive config board | board open|status|save|close
openskydive board explain "GOAL" | board show JSON | board config [JSON]
openskydive doctor | mcp | local JSON | vision JSON | start JSON
openskydive observe|act|watch|ask|status|stop RUN_ID [JSON]
openskydive install [--codex|--claude|--trae|--opencode|--dsh] [--dry-run] [--no-model]  (current project)
openskydive web JSON | web RUN_ID JSON | logs [LOG_ID [OFFSET]] | report JSON
openskydive motion JSON [--arm]  (visual.actions: match, trace, hold)
openskydive play URL SCORE [--audio | --visual JSON | --discover] [--demo] [--once] [--evidence]
openskydive executors [NAME_PREFIX]
openskydive strategies
openskydive listen SECONDS
openskydive workflow JSON [--plan-only]
openskydive background status|preview|enable|disable | task run -- PROGRAM [ARG ...]
openskydive task decide|auto|wait|plan JSON | task list | task status|check|pause|resume|cancel|history|follow TASK_ID
openskydive connector put JSON | connector list | schedule put|preview JSON | event emit|serve JSON
openskydive bench [review.json] | schema`)
  if (['task','connector','event','schedule','background'].includes(op)) {
    const { runTaskCLI } = await import('./scheduler/cli.mjs')
    return print(await runTaskCLI(op,args))
  }
  if (op === 'workflow') {
    if(args.length!==1 && !(args.length===2&&args[1]==='--plan-only'))throw Error('Expected workflow JSON [--plan-only]')
    const payload=JSON.parse(args[0])
    if(payload.wait || (await import('./scheduler/policy.mjs')).deferredIntent(payload.goal)){
      const {task}=await import('./scheduler/client.mjs')
      return print(await task(args[1]?'decide':'auto',{...payload.wait,goal:payload.goal}))
    }
    if(Object.keys(payload).some(k=>!['goal','mode','controllers','video','source',...Object.keys(displayFields)].includes(k)))throw Error('Unknown workflow option')
    const {goal,scope}=displayIntent(payload.goal,payload)
    const {mode='guide',controllers:host,video=true,source=''}=payload
    if(typeof source!=='string'||source.length>120)throw Error('Invalid workflow source')
    if(typeof video!=='boolean')throw Error('Expected boolean video option')
    const {selectedModel}=await import('./models.mjs')
    const {withModel}=await import('./ollama.mjs')
    const {planTasks}=await import('./workflow.mjs')
    const {runDesktop}=await import('./assistant.mjs')
    const abort=new AbortController()
    const signal=AbortSignal.any([abort.signal,AbortSignal.timeout(900000)])
    const cancel=()=>abort.abort()
    const model=selectedModel()
    process.once('SIGINT',cancel)
    try {
      if(args[1]){
        return print(await withTaskIndicator(host?'plan':'model',signal,async (active,phase)=>{
          const build=async api=>{
            if (!host) await phase('plan')
            return planTasks({goal,mode,model,signal:active,host,api})
          }
          return host?build():withModel(active,build)
        }))
      }
      return print(await runDesktop({goal,...scope,mode,model,host,video,source,cli:true,kind:'conversation',limit:24},signal))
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
  if (op === 'mcp') return serveMcp()
  if (op === '_serve' && process.send) return daemon()
  if (['config', 'store', 'settings', 'float'].includes(op)) {
    return openUI(op==='config' && args[0]==='board' ? 'board-settings' : op)
  }
  if (op === 'engines') {
    if(args.length>2 || (args[1] && args[1]!=='llama.cpp'))throw Error('Unsupported engine')
    return print(await manageEngine(args[0]??'list',new AbortController().signal,s=>console.error(s)))
  }
  if (op === 'models') {
    if (args[0] === 'config') return print({ path: createCatalog(), updatedAt: catalogUpdatedAt })
    if (args[0] === 'refresh') {
      const result = await refreshCatalog(new AbortController().signal)
      if (!result.ok) process.exitCode = 1
      return print(result)
    }
    if (args[0] === 'store') {
      if (args.includes('--refresh')) await refreshStore(new AbortController().signal, (s) => console.error(s))
      return print(store)
    }
    if (!args.length || args[0] === 'list') return print(inventory())
    const message = await manageModel(args[0], args[1] || defaultModel, new AbortController().signal, (s) =>
      console.error(s),
    )
    return print({ message, ...inventory() })
  }
  if (op === 'install') {
    const dry = args.includes('--dry-run')
    const hosts = args.filter((a) => !['--dry-run', '--no-model'].includes(a))
    if (hosts.length > 1) throw Error('Choose one host per install')
    const host = hosts[0]?.replace(/^--/, '')
    const plan = host === undefined ? { dryRun: dry } : install(host, process.cwd(), true)
    if (dry)
      return print({ ...plan, defaultModel, download: !ready(defaultModel) && !args.includes('--no-model') })
    if (!args.includes('--no-model') && !ready(defaultModel))
      await manageModel('pull', defaultModel, new AbortController().signal, (s) => console.error(s))
    return print(host === undefined ? inventory() : install(host, process.cwd()))
  }
  if (op === 'bench') return print(args.length ? score(JSON.parse(readFileSync(args[0],'utf8'))) : cases())
  if (op === 'logs') return print(args.length ? readLog(args[0],Number(args[1] ?? 0)) : listLogs())
  const engine = createEngine(cliBridge)
  if (op === 'report') return print(await engine.call({...JSON.parse(args[0] || '{}'),op}))
  if (op === 'web') {
    const existing = args.length > 1
    const request = {...JSON.parse(args[existing ? 1 : 0] || '{}'),op}
    return print(existing ? await runCommand(args[0],request) : await startRun(request))
  }
  if (op === 'schema') return print(engine.definition)
  if (op === 'doctor' || (op === 'status' && !args.length)) return print(await engine.call({ op: 'status' }))
  if (op === 'local' || op === 'vision' || op === 'start') {
    const request = { ...JSON.parse(args[0] || '{}'), op }
    if(op==='local') for(const key of Object.keys(request))
      if(!Object.hasOwn(engine.definition.inputSchema.properties,key)) throw Error('Invalid field: '+key)
    if(op==='local'&&(request.spec||(await import('./scheduler/policy.mjs')).deferredIntent(request.goal))){
      const {task}=await import('./scheduler/client.mjs')
      return print(await task('auto',{...request.spec,goal:request.goal}))
    }
    return print(op === 'start' ? await startRun(request) : await engine.call(request))
  }
  if (['observe', 'act', 'watch', 'ask', 'stop', 'status'].includes(op))
    return print(await runCommand(args[0], { ...JSON.parse(args[1] || '{}'), op }))
  throw Error('Unknown command. Run openskydive --help')
}
async function openUI(entry) {
  if(await focusAssistant(entry))return
  const app=launchAssistant({entry})
  process.once('SIGINT',()=>app.stop())
  if(await app.started==='existing')await focusAssistant(entry,true)
  return app.closed
}
main().catch((e) => {
  console.error(JSON.stringify({ error: e.message }))
  process.exitCode = 1
})
