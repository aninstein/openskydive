// One private Unix socket per CLI run. The run UUID is a capability.
import { createConnection, createServer } from 'node:net'
import { mkdirSync, lstatSync, chmodSync } from 'node:fs'
import { fork } from 'node:child_process'
import { createInterface } from 'node:readline'
import { once } from 'node:events'
import { createEngine } from './engine.mjs'
import { cliBridge } from './bridge.mjs'

function address(id) {
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)) throw Error('Invalid run ID')
  const root = '/tmp/openskydive-' + process.getuid()
  mkdirSync(root, { recursive: true, mode: 0o700 })
  const info = lstatSync(root)
  if (!info.isDirectory() || info.uid !== process.getuid() || info.mode & 0o077)
    throw Error('Unsafe socket directory')
  return root + '/' + id
}

export async function startRun(request) {
  const child = fork(new URL('./cli.mjs', import.meta.url), ['_serve'], {
    detached: true,
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  })
  const reply = new Promise((resolve, reject) => {
    child.once('message', (msg) => (msg.error ? reject(Error(msg.error)) : resolve(msg.value)))
    child.once('exit', () => reject(Error('Control service exited')))
    child.once('error', reject)
  })
  child.send(request)
  try {
    return await reply
  } finally {
    if (child.connected) child.disconnect()
    child.unref()
  }
}

export async function daemon(engine = createEngine(cliBridge,{taskOwner:'cli'})) {
  process.umask(0o077)
  const [start] = await once(process, 'message')
  if (!['start','web'].includes(start.op)) throw Error('Expected start')
  let timer,
    closed = false
  const close = async () => {
    if (closed) return
    closed = true
    clearTimeout(timer)
    server.close()
    await engine.stop()
  }
  const arm = () => {
    clearTimeout(timer)
    // A desktop conversation waits indefinitely for its next instruction.
    // Its native owner still releases the socket on stop, crash or logout.
    if(start.op==='web')timer = setTimeout(close, 180000)
  }
  const server = createServer((socket) => {
    socket.on('error', () => socket.destroy())
    socket.setTimeout(200000, () => socket.destroy())
    const controller = new AbortController()
    socket.on('close', () => controller.abort())
    createInterface({ input: socket }).once('line', async (line) => {
      let op
      try {
        const request = JSON.parse(line)
        op = request.op
        if (!['session','observe', 'act', 'watch', 'ask', 'stop', 'status', 'web'].includes(op))
          throw Error('Invalid run operation')
        arm()
        const value = await engine.call(request, controller.signal)
        if(op==='watch'&&value?.stopped)op='stop'
        socket.end(JSON.stringify({ value }) + '\n')
      } catch (e) {
        socket.end(JSON.stringify({ error: e.message }) + '\n')
      }
      if (op === 'stop') await close()
    })
  })
  process.once('SIGTERM', close)
  process.once('SIGINT', close)
  try {
    const value = await engine.call(start)
    const path = address(value.run)
    server.listen(path)
    await once(server, 'listening')
    chmodSync(path, 0o600)
    arm()
    if(start.op==='start')engine.workerClosed?.then(close)
    if (!process.connected) return await close()
    process.send({ value })
  } catch (e) {
    if (process.connected) process.send({ error: e.message })
    await close()
  }
}

export async function runCommand(run, request) {
  const socket = createConnection(address(run))
  try {
    await once(socket, 'connect')
    const response = once(createInterface({ input: socket }), 'line')
    const ended = once(socket, 'close').then(() => {
      throw Error('Control service disconnected')
    })
    socket.write(JSON.stringify(request) + '\n')
    const [line] = await Promise.race([response, ended])
    const result = JSON.parse(line)
    if (result.error) throw Error(result.error)
    return result.value
  } finally {
    socket.destroy()
  }
}
