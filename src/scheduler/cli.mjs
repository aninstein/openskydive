import { readFileSync } from 'node:fs'
import { task } from './client.mjs'
import { terminal } from './policy.mjs'
export async function runTaskCLI(op, args) {
  let [command, ...rest] = args
  if (op === 'background') return (await import('./background.mjs')).background(command)
  if (op === 'task' && command === 'run') return (await import('./process.mjs')).supervise(rest)
  if (op === 'event' && !['emit', 'serve'].includes(command)) throw Error('Expected event emit')
  if (op === 'schedule' && command === 'put') command = 'schedule'
  if (op === 'connector' && command === 'put') command = 'connector'
  if (op === 'connector' && command === 'list') command = 'connectors'
  if (!command) throw Error('Expected task command')
  const parse = (v) => JSON.parse(v === '-' ? readFileSync(0, 'utf8') : v)
  let spec = {}
  if (['--file', '--spec'].includes(rest[0]) && rest.length === 2) spec = JSON.parse(readFileSync(rest[1], 'utf8'))
  else if (rest.length === 1 && (/^\s*\{/.test(rest[0]) || rest[0] === '-')) spec = parse(rest[0])
  else if (rest.length === 1 || rest.length === 2) spec = { ...(rest[1] ? parse(rest[1]) : {}), taskId: rest[0] }
  else if (rest.length) throw Error('Expected JSON or task ID')
  if (op === 'event' && command === 'serve') {
    const { webhook } = await import('./webhook.mjs')
    const server = await webhook(spec)
    return { address: server.address(), path: '/event' }
  }
  if (command === 'follow') {
    for (;;) {
      const result = await task('listen', spec, { timeout: 35000 })
      if (terminal.has(result.state) || ['ready', 'paused', 'waiting_human'].includes(result.state)) return result
    }
  }
  return task(command, spec)
}
