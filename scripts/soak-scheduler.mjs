// Isolated real socket / SQLite workload. 1,000 concurrent active waits,
// 50 completions per second and continuous replenishment for 10 minutes.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import assert from 'node:assert/strict'

const dir = mkdtempSync(join(tmpdir(), 'scheduler-load-'))
process.env.OPENSKYDIVE_SCHEDULER_DIR = dir
const { task } = await import('../src/scheduler/client.mjs')
const count = Number(process.argv[2] ?? 30000)
const windowSize = Number(process.argv[3] ?? 1000)
const delivery = process.argv.includes('--delivery')
assert.ok(count > 0 && count <= 50000 && windowSize > 0 && windowSize <= 5000)
const register = (n) =>
  task('wait', {
    requestId: 'r' + n,
    resume: delivery ? 'agent' : 'record',
    sources: [{ type: 'event', topic: 'passed', source: 'local', key: String(n), mode: 'received' }],
  })
const slots = []
const latency = []
const times = []
function cpu(pid) {
  const [minutes, sec] = execFileSync('/bin/ps', ['-p', String(pid), '-o', 'time='], { encoding: 'utf8' })
    .trim()
    .split(':')
  return 60 * Number(minutes) + Number(sec)
}
try {
  for (let i = 0; i < windowSize; i += 20)
    slots.push(
      ...(await Promise.all(Array.from({ length: Math.min(20, windowSize - i) }, (_, j) => register(i + j)))),
    )
  const { pid, active } = await task('health')
  assert.equal(active, windowSize)
  const startCpu = cpu(pid)
  const idleStart = performance.now()
  await sleep(count >= 30000 ? 60000 : 500)
  const idleCPU = ((cpu(pid) - startCpu) * 100000) / (performance.now() - idleStart)
  console.log(JSON.stringify({ idleCPU, active }))
  const timers = []
  const timerBase = Date.now()
  if (delivery) {
    // One wall-clock deadline per second under concurrent socket traffic.
    for (let i = 1; i <= Math.floor(count / 50); i++) {
      const at = timerBase + i * 1000
      const { taskId } = await task('wait', { sources: [{ type: 'at', at }] })
      timers.push({ taskId, at })
    }
  }
  const start = performance.now()
  for (let n = 0; n < count; n++) {
    const slot = n % windowSize
    const { taskId } = slots[slot]
    const at = performance.now()
    const result = await task('emit', { source: 'local', topic: 'passed', key: String(n), eventId: 'e' + n })
    latency.push(performance.now() - at)
    assert.equal(result.matched, 1)
    const receipt = await task('status', { taskId })
    assert.equal(receipt.state, delivery ? 'ready' : 'succeeded')
    assert.equal(receipt.receipt.eventId, 'e' + n)
    if (delivery) {
      const { lease } = await task('claim', { taskId })
      assert.equal((await task('ack', { taskId, lease })).state, 'delivered')
    }
    times.push(receipt.completed - receipt.created)
    slots[slot] = await register(n + windowSize)
    if ((n + 1) % 3000 === 0) console.log(JSON.stringify({ completed: n + 1, elapsed: performance.now() - start }))
    await sleep(Math.max(0, start + (n + 1) * 20 - performance.now()))
  }
  latency.sort((a, b) => a - b)
  const p = (x) => Number(latency[Math.ceil(count * x) - 1].toFixed(3))
  const durationMs = Math.round(performance.now() - start)
  const late = []
  for (const { taskId, at } of timers) {
    const result = await task('status', { taskId })
    assert.equal(result.state, 'succeeded')
    assert.ok(result.completed >= at)
    late.push(result.completed - at)
  }
  late.sort((a, b) => a - b)
  assert.equal((await task('health')).active, windowSize)
  console.log(
    JSON.stringify({
      timestamp: new Date(),
      count,
      windowSize,
      idleCPU,
      durationMs,
      delivery,
      timerCount: late.length,
      timerP95: late[Math.ceil(late.length * 0.95) - 1],
      timerMax: late.at(-1),
      p50: p(0.5),
      p95: p(0.95),
      p99: p(0.99),
      max: p(1),
      maxAge: Math.max(...times),
    }),
  )
} finally {
  await task('shutdown').catch(() => {})
  rmSync(dir, { recursive: true, force: true })
}
