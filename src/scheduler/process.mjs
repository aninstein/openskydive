import { randomUUID } from 'node:crypto'
import { fork, spawn } from 'node:child_process'
import { once } from 'node:events'
import { join } from 'node:path'
import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { task, root } from './client.mjs'

// Local CLI only. Neither the daemon nor a model accepts a command line.
// The supervisor receives argv once by IPC and never persists/replays it.
export async function supervise(argv) {
  if (argv[0] !== '--' || !argv[1]) throw Error('Use task run -- PROGRAM [ARG ...]')
  const id = randomUUID()
  const dir = join(root, 'receipts')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const path = join(dir, id + '.json')
  const connector = 'run-' + id
  writeFileSync(path, JSON.stringify({ id, state: 'starting', revision: 0 }), { mode: 0o600, flag: 'wx' })
  await task('connector', { name: connector, type: 'file', path, fields: ['exitCode', 'signal', 'elapsedMs'] })
  const initial = await task('auto', {
    goal: 'Local process ' + id,
    resource: { id, connector },
    sources: [{ type: 'file', firstSec: 2 }],
    observation: { state: 'running' },
  })
  const child = fork(new URL('./process.mjs', import.meta.url), ['supervisor'], {
    detached: true,
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    execArgv: [],
  })
  try {
    const started = Promise.race([
      once(child, 'message'),
      once(child, 'exit').then(() => {
        throw Error('Process start not confirmed. Do not retry blindly.')
      }),
    ])
    child.send({ id, path, argv: argv.slice(1) })
    await started
    return task('status', { taskId: initial.taskId })
  } finally {
    if (child.connected) child.disconnect()
    child.unref()
  }
}
if (process.argv[2] === 'supervisor' && process.send) {
  const [{ id, path, argv }] = await once(process, 'message')
  const start = Date.now()
  const save = (state, revision, info = {}) => {
    writeFileSync(path + '.tmp', JSON.stringify({ id, state, revision, ...info }), { mode: 0o600, flag: 'wx' })
    renameSync(path + '.tmp', path)
  }
  save('running', 1)
  const proc = spawn(argv[0], argv.slice(1), { stdio: 'ignore', shell: false })
  // A background process owns its lifetime. Closing the display must never
  // terminate the user's program or interfere with saving its receipt.
  const display = new AbortController()
  proc.once('spawn', () => {
    process.send?.({ started: true })
    if (process.platform === 'darwin') {
      void import('../bridge.mjs').then(({withTaskIndicator}) =>
        withTaskIndicator('process', display.signal, signal =>
          new Promise(resolve => {
            if (signal.aborted) resolve()
            else signal.addEventListener('abort',resolve,{once:true})
          }))).catch(() => {})
    }
  })
  proc.once('close', () => display.abort())
  proc.once('error', () => process.send?.({ started: false }))
  proc.once('close', (exitCode, signal) =>
    save(exitCode === 0 ? 'succeeded' : 'failed', 2, { exitCode, signal, elapsedMs: Date.now() - start }),
  )
}
