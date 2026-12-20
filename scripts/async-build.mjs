// End-to-end example for a service returning HTTP 202. It actually compiles
// this checkout, accepts no commands and never makes an external request.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { spawn, execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, readdirSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
const dir = mkdtempSync(join(tmpdir(), 'sky-api-'))
const output = join(dir, 'OpenSkydive')
const run = async (...args) =>
  JSON.parse(
    (
      await promisify(execFile)(process.execPath, ['src/cli.mjs', ...args], {
        env: { ...process.env, HOME: dir, OPENSKYDIVE_SCHEDULER_DIR: join(dir, 'service') },
        timeout: 180000,
      })
    ).stdout,
  )
const job = { id: randomUUID(), state: 'queued', revision: 0 }
let posts = 0,
  reads = 0
const server = createServer((req, res) => {
  if (req.method === 'POST' && req.url === '/build' && !posts++) {
    job.started = Date.now()
    const sources = ['native', 'native/Freefall'].flatMap((folder) =>
      readdirSync(folder)
        .filter((n) => n.endsWith('.swift'))
        .map((n) => join(folder, n)),
    )
    const child = spawn(
      '/usr/bin/xcrun',
      ['swiftc', '-swift-version', '5', '-target', 'arm64-apple-macosx14.0', ...sources, '-o', output],
      {
        stdio: ['ignore', 'ignore', 'inherit'],
        timeout: 150000,
      },
    )
    job.state = 'running'
    job.revision++
    child.once('close', (code) => {
      job.revision++
      job.code = code
      job.ended = Date.now()
      job.state = code === 0 ? 'succeeded' : 'failed'
      if (code === 0) job.bytes = statSync(output).size
    })
    return res.writeHead(202, { Location: '/job/' + job.id }).end(JSON.stringify({ id: job.id }))
  }
  if (req.method === 'GET' && req.url === '/job/' + job.id) {
    reads++
    return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(job))
  }
  res.writeHead(404).end()
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
try {
  const url = 'http://127.0.0.1:' + server.address().port
  const response = await fetch(url + '/build', { method: 'POST' })
  const { id } = await response.json()
  assert.equal(response.status, 202)
  await run(
    'connector',
    'put',
    JSON.stringify({
      type: 'http',
      name: 'build',
      url: url + response.headers.get('location'),
      fields: ['code', 'bytes'],
    }),
  )
  const registered = await run(
    'task',
    'auto',
    JSON.stringify({
      goal: 'Wait for compile',
      resource: { connector: 'build', id },
      observation: { httpStatus: response.status },
      sources: [{ type: 'poll', firstSec: 1, capSec: 3 }],
      deadline: Date.now() + 170000,
    }),
  )
  assert.equal(registered.reason, 'accepted-operation')
  const result = await run('task', 'follow', registered.taskId)
  assert.equal(result.state, 'succeeded')
  assert.equal(result.receipt.id, id)
  assert.equal(result.receipt.fields.bytes, statSync(output).size)
  assert.equal(posts, 1)
  console.log(JSON.stringify({ registered, job, posts, reads, result }))
} finally {
  server.close()
  await run('task', 'shutdown').catch(() => {})
  rmSync(dir, { recursive: true, force: true })
}
