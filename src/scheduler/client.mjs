import { createConnection } from 'node:net'
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { homedir } from 'node:os'
import { resolve, join } from 'node:path'
import { lstatSync, mkdirSync, existsSync, realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { setTimeout as sleep } from 'node:timers/promises'
import { decide, timerIntent } from './policy.mjs'

export const serverFile = fileURLToPath(new URL('./service.mjs', import.meta.url))
export const root = resolve(
  process.env.OPENSKYDIVE_SCHEDULER_DIR || join(homedir(), 'Library/Application Support/OpenSkydive/Scheduler'),
)
export const token = (value) => createHash('sha256').update(value).digest('hex')
export const localScope = (type, session = '') => type + ':' + token(JSON.stringify([process.cwd(), session]))
export function paths() {
  mkdirSync(root, { mode: 0o700, recursive: true })
  const tmp = '/tmp/osd-' + process.getuid() + '-' + token(realpathSync(root)).slice(0, 18)
  for (const dir of [root, tmp]) {
    mkdirSync(dir, { mode: 0o700, recursive: true })
    const st = lstatSync(dir)
    if (!st.isDirectory() || st.uid !== process.getuid() || st.mode & 0o077)
      throw Error('Unsafe scheduler directory')
  }
  return { socket: join(tmp, 'rpc'), path: join(root, 'scheduler.sqlite'), lock: join(root, 'lock.sqlite') }
}
export function installed() {
  return existsSync(join(root, 'scheduler.sqlite'))
}
export function rpc(request, { signal, timeout = 10000 } = {}) {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted()
    const socket = createConnection(paths().socket)
    let data = '',
      finished = false
    function done(error, value) {
      if (finished) return
      finished = true
      signal?.removeEventListener('abort', abort)
      socket.destroy()
      if (error) reject(error)
      else resolve(value)
    }
    function abort() {
      done(signal.reason)
    }
    signal?.addEventListener('abort', abort, { once: true })
    socket.setEncoding('utf8').setTimeout(timeout, () => done(Error('Scheduler timed out')))
    socket.once('error', done)
    socket.once('close', () => done(Error('Scheduler disconnected')))
    socket.once('connect', () => socket.write(JSON.stringify({ ...request, v: 1 }) + '\n'))
    socket.on('data', (chunk) => {
      data += chunk
      if (data.length > 2097152) return done(Error('Response too large'))
      if (!data.includes('\n')) return
      try {
        const msg = JSON.parse(data)
        if (msg.v !== 1) return done(Error('Incompatible scheduler'))
        done(msg.error ? Error(msg.error) : null, msg.value)
      } catch (e) {
        done(e)
      }
    })
  })
}
export async function task(command, spec = {}, options = {}) {
  if (
    ['auto', 'decide'].includes(command) &&
    spec?.goal &&
    !spec.resource &&
    !spec.sources &&
    !timerIntent(spec.goal) &&
    installed()
  ) {
    const preliminary = decide(spec)
    if (
      ['stop', 'review', 'verify'].includes(preliminary.decision) ||
      preliminary.reason === 'foreground-interaction' ||
      preliminary.reason === 'no-monitoring-intent'
    )
      return preliminary
    const binding = await task('binding', { goal: spec.goal }, options)
    if (binding.resource) spec = { resume: 'local', ...spec, resource: binding.resource, intent: 'local' }
    else if (binding.reason === 'ambiguous-resource') return binding
  }
  if (['auto', 'decide'].includes(command) && spec?.intent === 'local') {
    const { localAdvice } = await import('./advisor.mjs')
    const signal = AbortSignal.timeout(45000)
    const hint = await localAdvice(spec, options.signal ? AbortSignal.any([signal, options.signal]) : signal)
    if (command === 'decide' || hint.intent !== 'monitor') return hint
    const { intent, ...rest } = spec
    spec = rest
  }
  if (command === 'decide') return decide(spec)
  const { owner = 'cli', mode = 'notify_only', signal, timeout } = options
  const request = { owner, command, spec, mode }
  for (let attempt = 0; attempt < 50; attempt++) {
    try {
      return await rpc(request, { signal, timeout })
    } catch (e) {
      if (!['ECONNREFUSED', 'ENOENT'].includes(e.code) || options.noStart) throw e
      if (!attempt) {
        // Do not inherit provider keys or the stdio lifetime of a host.
        const child = spawn(process.execPath, [serverFile], {
          detached: true,
          stdio: 'ignore',
          cwd: root,
          env: { HOME: homedir(), PATH: '/usr/bin:/bin', OPENSKYDIVE_SCHEDULER_DIR: root },
        })
        child.unref()
      }
      await sleep(50, undefined, { signal })
    }
  }
  throw Error('Scheduler unavailable')
}
