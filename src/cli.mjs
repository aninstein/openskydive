#!/usr/bin/env node
import { readFileSync } from 'node:fs'
import { cases, score } from './bench.mjs'
import { listLogs, readLog } from './journal.mjs'
import { inventory, manageModel } from './model-manager.mjs'
import { refreshCatalog } from './catalog-sync.mjs'
import { refreshStore, store } from './ollama-store.mjs'
import { createCatalog, catalogUpdatedAt } from './model-catalog.mjs'
import { defaultModel } from './models.mjs'
import { ready } from './ollama.mjs'
import { launchAssistant } from './assistant.mjs'
import { createEngine } from './engine.mjs'
import { serveMcp } from './mcp.mjs'
import { startRun, daemon, runCommand } from './daemon.mjs'
import { install } from './install.mjs'

const [op, ...args] = process.argv.slice(2)
const print = (data) => console.log(JSON.stringify(data))
async function main() {
  if (!op || ['-h', 'help', '--help'].includes(op))
    return console.log(`openskydive config | store | settings | float | models [list|config|refresh|store [--refresh]|pull|verify|use] [MODEL]
openskydive doctor | mcp | local JSON | start JSON
openskydive observe|act|watch|ask|status|stop RUN_ID [JSON]
openskydive install [--codex|--claude|--opencode|--dsh] [--dry-run] [--no-model]  (current project)
openskydive web JSON | web RUN_ID JSON | logs [LOG_ID [OFFSET]] | report JSON
openskydive motion JSON [--arm]
openskydive bench [review.json] | schema`)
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
      return print(await runMotion(opts, {
        signal:abort.signal,
        ready:armed ? active => pause('Ready. Press Enter to start, Ctrl+C to cancel.\n', active) : undefined,
        finished:armed ? active => pause('Control stopped. Press Enter to close the window.\n', active) : undefined,
      }))
    } finally {
      terminal?.close()
      process.off('SIGINT', cancel)
    }
  }
  if (op === 'mcp') return serveMcp()
  if (op === '_serve' && process.send) return daemon()
  if (['config', 'store', 'settings', 'float'].includes(op)) {
    const app = launchAssistant({ entry: op })
    process.once('SIGINT', () => app.stop())
    await app.started
    return app.closed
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
  const engine = createEngine()
  if (op === 'report') return print(await engine.call({...JSON.parse(args[0] || '{}'),op}))
  if (op === 'web') {
    const existing = args.length > 1
    const request = {...JSON.parse(args[existing ? 1 : 0] || '{}'),op}
    return print(existing ? await runCommand(args[0],request) : await startRun(request))
  }
  if (op === 'schema') return print(engine.definition)
  if (op === 'doctor' || (op === 'status' && !args.length)) return print(await engine.call({ op: 'status' }))
  if (op === 'local' || op === 'start') {
    const request = { ...JSON.parse(args[0] || '{}'), op }
    return print(op === 'local' ? await engine.call(request) : await startRun(request))
  }
  if (['observe', 'act', 'watch', 'ask', 'stop', 'status'].includes(op))
    return print(await runCommand(args[0], { ...JSON.parse(args[1] || '{}'), op }))
  throw Error('Unknown command. Run openskydive --help')
}
main().catch((e) => {
  console.error(JSON.stringify({ error: e.message }))
  process.exitCode = 1
})
