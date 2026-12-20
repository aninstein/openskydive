import { DatabaseSync } from 'node:sqlite'
import { createServer } from 'node:net'
import { chmodSync, rmSync } from 'node:fs'
import { Worker, isMainThread, parentPort } from 'node:worker_threads'
import { paths } from './client.mjs'
import { Runtime } from './runtime.mjs'

const { socket, path, lock } = paths()
if (!isMainThread) {
  const runtime = new Runtime(
    path,
    (owner, task) => parentPort.postMessage({ owner, task }),
    (busy) => parentPort.postMessage({ active: Number(busy) }),
  )
  parentPort.on('message', ({ id, request }) => {
    try {
      if (request.command === 'reconcile') {
        runtime.recover()
        return
      }
      if (request.command === 'shutdown') {
        if (request.owner !== 'cli') throw Error('Local CLI only')
        parentPort.postMessage({ id, value: { stopped: true }, stop: true })
        return
      }
      const value = runtime.handle(request)
      parentPort.postMessage({ id, value, active: Number(runtime.hasWork) })
    } catch (e) {
      parentPort.postMessage({ id, error: e.message, active: Number(runtime.hasWork) })
    }
  })
} else {
  process.umask(0o077)
  // Separate SQLite file lock is held for the lifetime of this exact server.
  const guard = new DatabaseSync(lock)
  try {
    guard.exec('BEGIN EXCLUSIVE')
  } catch (e) {
    if (e.errcode === 5) process.exit(0)
    throw e
  }
  rmSync(socket, { force: true })
  const worker = new Worker(new URL(import.meta.url))
  let seq = 0,
    idle,
    stopping = false
  const clients = new Map()
  const reply = (conn, body) => conn.end(JSON.stringify({ ...body, v: 1 }) + '\n')
  const server = createServer((conn) => {
    const id = ++seq
    let raw = '',
      received = false
    conn.on('error', () => conn.destroy())
    conn.once('close', () => clients.delete(id))
    conn.setEncoding('utf8').setTimeout(10000, () => conn.destroy())
    conn.on('data', (part) => {
      if (received) return
      raw += part
      if (Buffer.byteLength(raw) > 65536) return conn.destroy()
      if (!raw.includes('\n')) return
      received = true
      try {
        const request = JSON.parse(raw)
        if (request.v !== 1) throw Error('Incompatible scheduler')
        if (request.command === 'changes') {
          conn.setTimeout(30000, () => reply(conn, { value: {} }))
          clients.set(id, { conn, listen: true, request })
          return
        }
        const listen = request.command === 'listen'
        if (listen) {
          request.command = request.spec?.taskId ? 'status' : 'ready'
          conn.setTimeout(30000, () => reply(conn, { value: {} }))
        }
        clients.set(id, { conn, listen, request })
        worker.postMessage({ id, request })
      } catch {
        reply(conn, { error: 'Invalid request' })
      }
    })
  })
  function stop() {
    if (stopping) return
    stopping = true
    clearTimeout(idle)
    server.close()
    for (const { conn } of clients.values()) if (!conn.writableEnded) conn.destroy()
    worker.terminate().finally(() => {
      guard.close()
      process.exit(0)
    })
  }
  worker.on('message', (msg) => {
    if (msg.task) {
      for (const [id, { conn, listen, request }] of clients) {
        if (!listen || request.owner !== msg.owner) continue
        if (request.command === 'changes') {
          clients.delete(id)
          reply(conn, { value: { changed: true } })
          continue
        }
        const want = request.spec?.taskId
        if (want ? want !== msg.task.taskId : msg.task.state !== 'ready') continue
        clients.delete(id)
        reply(conn, { value: want ? msg.task : { id: msg.task.taskId } })
      }
      return
    }
    const client = clients.get(msg.id)
    if (client) {
      const { conn, listen, request } = client
      const pending =
        listen &&
        !msg.error &&
        (request.spec?.taskId
          ? ['checking', 'waiting', 'leased', 'analyzing', 'blocked'].includes(msg.value?.state)
          : !msg.value?.id)
      if (!pending) {
        clients.delete(msg.id)
        reply(conn, { value: msg.value, error: msg.error })
      }
    }
    if (msg.stop) return stop()
    clearTimeout(idle)
    if (msg.active === 0 && !process.env.OPENSKYDIVE_KEEPALIVE) idle = setTimeout(stop, 180000)
  })
  worker.once('error', () => process.exit(1))
  worker.once('exit', () => {
    if (!stopping) process.exit(1)
  })
  process.on('SIGTERM', stop)
  process.on('SIGINT', stop)
  process.on('SIGCONT', () => worker.postMessage({ request: { command: 'reconcile' } }))
  server.listen(socket, () => chmodSync(socket, 0o600))
}
