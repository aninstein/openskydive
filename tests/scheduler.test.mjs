import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { mkdtempSync, rmSync, writeFileSync, renameSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { spawn, execFile } from 'node:child_process'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'
import { decide, timerIntent } from '../src/scheduler/policy.mjs'
import { advise } from '../src/scheduler/advisor.mjs'
import { Store } from '../src/scheduler/store.mjs'
import { Runtime } from '../src/scheduler/runtime.mjs'
import { connectorConfig, probe } from '../src/scheduler/connectors.mjs'
import { next, sourceConfig } from '../src/scheduler/spec.mjs'

const now = Date.parse('2026-01-12T00:00:00Z')
const event = { type: 'event', topic: 'build.end', source: 'ci', key: 'J1' }
const message = {
  source: 'ci',
  topic: 'build.end',
  key: 'J1',
  eventId: 'x',
  revision: 2,
  data: { state: 'passed' },
}
const spec = { goal: 'Watch J1', resource: { connector: 'build', id: 'J1' } }
const wait = { sources: [event], resume: 'agent' }
function store(t) {
  const s = new Store(':memory:')
  t.after(() => s.close())
  s.putConnector({ name: 'build', type: 'file', path: '/missing' })
  return {
    s,
    add: (p = wait, cmd = 'wait') => s.tx(() => s.register('one', p, cmd, 'automatic', now)),
    call: (cmd, p, at = now) => s.tx(() => s.control('one', cmd, p, at)),
    tick: (id, at) => s.tx(() => s.tick(id, at)),
  }
}
function temporary(t) {
  const root = mkdtempSync(join(tmpdir(), 'sky-wake-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return root
}
async function until(f, ms = 5000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    const result = await f()
    if (result) return result
    await sleep(25)
  }
  assert.fail('Condition timed out')
}
for (const [label, observation, expected] of [
  ['cancel over 202', { httpStatus: 202, cancelled: true }, 'stop'],
  ['unknown POST', { unknownWrite: true, state: 'running', etaSec: 100 }, 'review'],
  ['wrong operation', { state: 'pending', resourceId: 'B' }, 'review'],
  ['approval', { needsApproval: true }, 'review'],
  ['live input', { activeInput: true, state: 'running' }, 'continue'],
  ['already done', { state: 'succeeded' }, 'verify'],
  ['accepted operation', { httpStatus: 202 }, 'wait'],
  ['short wait', { state: 'running', etaSec: 1 }, 'inline'],
  ['budget nearly exhausted', { state: 'pending', remainingSec: 4 }, 'wait'],
  ['retry-after exceeds budget', { state: 'queued', retryAfterSec: 120 }, 'wait'],
  ['not blocked by cost alone', { etaSec: 300 }, 'inspect'],
  ['repeated pending', { state: 'running', unchanged: 2, elapsedSec: 5 }, 'wait'],
]) {
  test('promotion · ' + label, () => assert.equal(decide({ ...spec, observation }).decision, expected))
}
test('no source, negative, hypothetical, ambiguous and real timed intent', async () => {
  assert.equal(decide({ goal: '请等构建完成后继续' }).decision, 'needs_source')
  for (const goal of ['怎么写一个编译轮询？', '只查当前状态', '不要等待编译完成']) {
    assert.notEqual(decide({ ...spec, goal, observation: { state: 'running', etaSec: 180 } }).decision, 'wait')
  }
  assert.equal(timerIntent('请在2小时后提醒我检查构建').seconds, 7200)
  assert.equal(timerIntent('如何在2小时后提醒我'), undefined)
  assert.equal(timerIntent('Remind me in 45 minutes').seconds, 2700)
  assert.equal((await advise({ goal: 'please' }, async () => '{"action":"monitor"}')).decision, 'continue')
  assert.equal(
    (await advise({ ...spec, observation: { unknownWrite: true } }, () => assert.fail())).decision,
    'review',
  )
})

test('short checks promote after evidence, terminal short operation never waits', (t) => {
  const { s, add } = store(t)
  for (const immediate of [true, false]) {
    const { taskId } = add({ ...spec, observation: { state: 'running' } }, 'auto')
    const check = (state, sec) => s.tx(() => s.observation(taskId, 1, 0, { state }, null, now + sec * 1000))
    if (immediate) assert.equal(check('done', 0).decision, 'verify')
    else {
      assert.equal(check('running', 0).state, 'checking')
      assert.equal(check('running', 3).state, 'checking')
      assert.equal(check('running', 6).reason, 'repeated-pending')
      assert.equal(check('running', 7).state, 'waiting')
    }
  }
})

test('atomic registration, conflict detection, owner and stale generation', (t) => {
  const { s, add, call } = store(t)
  const p = { ...wait, requestId: 'req1' }
  const { taskId } = add(p)
  assert.equal(add(p).taskId, taskId)
  assert.throws(() => add({ ...p, goal: 'conflict' }))
  assert.throws(() => s.read(taskId, 'other'))
  assert.equal(s.tx(() => s.emit('other', message, now)).matched, 0)
  call('pause', { taskId })
  assert.throws(() => call('resume', { taskId, expectedGeneration: 1 }))
  call('emit', message)
  assert.equal(s.read(taskId).state, 'paused')
  assert.equal(call('resume', { taskId }).state, 'ready')
  assert.ok(call('emit', message).duplicate)
  assert.throws(() => call('emit', { ...message, key: 'B' }))
  assert.equal(call('cancel', { taskId }).state, 'cancelled')
  assert.throws(() => call('claim', { taskId }))
})

test('concurrent event and poll require actual verification and produce one dispatch', (t) => {
  const { s, add, call } = store(t)
  const { taskId } = add({ ...spec, sources: [event, { type: 'poll' }], resume: 'agent' })
  call('emit', message)
  assert.equal(s.read(taskId).state, 'waiting')
  const confirm = () =>
    s.tx(() => s.observation(taskId, 1, 1, { state: 'succeeded', revision: 3 }, null, now + 10))
  const a = confirm()
  assert.equal(a.state, 'ready')
  assert.equal(confirm(), undefined)
  const b = call('claim', { taskId })
  assert.equal(b.dispatchId, a.dispatchId)
  assert.throws(() => call('claim', { taskId }))
  assert.throws(() => call('ack', { taskId, lease: 'bogus' }))
  assert.equal(call('ack', { taskId, lease: b.lease }).state, 'delivered')
})

test('revoke stale lease, stop at ambiguous delivery, never repeat on timeout', (t) => {
  const { s, add, call, tick } = store(t)
  const { taskId } = add()
  call('emit', message)
  const first = call('claim', { taskId })
  tick(taskId, now + 61000)
  const current = call('claim', { taskId }, now + 62000)
  assert.notEqual(current.lease, first.lease)
  assert.throws(() => call('ack', { taskId, lease: first.lease }, now + 63000))
  call('begin', { taskId, lease: current.lease }, now + 63000)
  tick(taskId, now + 130000)
  assert.equal(s.read(taskId).state, 'waiting_human')
  assert.throws(() => call('claim', { taskId }, now + 130001))
})

test('deadline wins on the boundary, pause does not extend the task', (t) => {
  const { s, add, call, tick } = store(t)
  const a = add({ ...wait, deadline: now + 1000 })
  const b = add({ ...wait, deadline: now + 1000 })
  call('pause', { taskId: b.taskId })
  call('emit', message, now + 1000)
  tick(b.taskId, now + 1001)
  for (const job of [a, b]) assert.equal(s.read(job.taskId).state, 'timed_out')
})

test('stable transition rejects old and gapped revisions, changes reset a timer', (t) => {
  const { s, add, call, tick } = store(t)
  const { taskId } = add({
    sources: [{ ...event, from: 'testing', to: 'passed', stableSec: 2 }],
    baseline: { revision: 1, state: 'testing' },
  })
  const send = (revision, state, previous) =>
    call(
      'emit',
      { ...message, revision, eventId: 'e' + revision, data: previous ? { state, previous } : { state } },
      now + revision * 100,
    )
  send(3, 'passed')
  send(2, 'passed')
  assert.equal(s.read(taskId).triggers[0].due, null)
  send(4, 'testing')
  send(5, 'passed')
  send(6, 'testing')
  tick(taskId, now + 2600)
  assert.equal(s.read(taskId).state, 'waiting')
  send(30, 'passed', 'testing')
  tick(taskId, now + 5100)
  assert.equal(s.read(taskId).state, 'succeeded')
})
test('all dependencies and notBefore gate, heartbeat expiry and failure override', (t) => {
  const { s, add, call, tick } = store(t)
  const a = add({ sources: [event, { ...event, key: 'J2' }], match: 'all', notBefore: now + 3000 })
  const b = add({ sources: [{ ...event, silenceSec: 2 }] })
  const c = add({ sources: [{ ...event, key: 'J3' }], notBefore: now + 4000 })
  call('emit', message, now + 500)
  call('emit', { ...message, key: 'J2', eventId: '2' }, now + 700)
  call('emit', { ...message, key: 'J3', eventId: '3', data: { state: 'failed' } }, now + 700)
  assert.equal(s.read(c.taskId).state, 'failed')
  tick(a.taskId, now + 2500)
  assert.equal(s.read(a.taskId).state, 'waiting')
  tick(a.taskId, now + 3000)
  assert.equal(s.read(a.taskId).state, 'succeeded')
  tick(b.taskId, now + 2400)
  assert.equal(s.read(b.taskId).state, 'waiting')
  tick(b.taskId, now + 2500)
  assert.equal(s.read(b.taskId).state, 'succeeded')
})
test('calendar preview, coalescing, bounded catch-up and independent instances', (t) => {
  const { s, add, call, tick } = store(t)
  const rule = { type: 'cron', zone: 'Asia/Shanghai', expr: '0 9 * * 1-5' }
  assert.equal(call('preview', rule).next[0], '2026-01-12T01:00:00.000Z')
  assert.throws(() => sourceConfig({ ...rule, zone: 'bad/zone' }, now))
  assert.throws(() => sourceConfig({ ...rule, expr: '* * * * * *' }, now))
  for (const [misfire, count] of [
    ['skip', 0],
    ['coalesce', 1],
    ['catch_up', 3],
  ]) {
    const { taskId } = add(
      { sources: [{ type: 'interval', everySec: 10, graceSec: 2, misfire }], repeatCount: 5 },
      'schedule',
    )
    tick(taskId, now + 100000)
    const job = s.read(taskId)
    assert.equal(job.occurrences, count)
    assert.equal(s.list('one').filter((t) => t.scheduleId === taskId).length, count)
    assert.ok(job.next > now + 100000)
    call('edit', { taskId, rule })
    assert.equal(s.read(taskId).generation, 2)
  }
})
test('non-overlap finish anchor schedules from delivery', (t) => {
  const { s, add, tick, call } = store(t)
  const { taskId } = add(
    { resume: 'agent', sources: [{ type: 'interval', everySec: 2, anchor: 'finish' }] },
    'schedule',
  )
  tick(taskId, now + 2000)
  tick(taskId, now + 4000)
  assert.equal(s.read(taskId).occurrences, 1)
  const child = s.read(taskId).child
  const { lease } = call('claim', { taskId: child }, now + 5000)
  call('ack', { taskId: child, lease }, now + 6000)
  assert.equal(s.read(taskId).next, now + 8000)
})
test('server Retry-After, stale responses, probe budget and ambiguous observations', (t) => {
  const { s, add, call, tick } = store(t)
  const { taskId } = add({ ...spec, limits: { maxProbes: 2 }, baseline: { revision: 6 } })
  s.tx(() => s.observation(taskId, 1, 0, null, { message: '429', retry: 60000 }, now))
  assert.equal(call('check', { taskId }, now + 10).nextCheckAt, now + 60000)
  s.tx(() => s.observation(taskId, 1, 0, { state: 'succeeded', revision: 5 }, null, now + 60001))
  assert.equal(s.read(taskId).state, 'waiting')
  tick(taskId, now + 120000)
  assert.equal(s.read(taskId).state, 'waiting_human')
})

test('fixed JSON HTTP endpoint, identity, selected fields, no redirects or credentials', async (t) => {
  for (const url of ['http://example.org/', 'https://user:pass@example.org', 'https://example.org/?token=x'])
    assert.throws(() => connectorConfig({ name: 'c', type: 'http', url }))
  const server = createServer((req, res) => {
    if (req.url === '/redirect') return res.writeHead(302, { Location: '/job' }).end()
    res
      .writeHead(req.url === '/accepted' ? 202 : 200)
      .end(JSON.stringify({ id: 1, sha: 'xyz', state: 'done', count: 12, secret: 'never' }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const read = (path, sha = 'xyz') =>
    probe(
      { type: 'http', url: 'http://127.0.0.1:' + server.address().port + path, fields: ['count'] },
      { id: '1', sha },
      AbortSignal.timeout(3000),
    )
  await assert.rejects(read('/redirect'))
  await assert.rejects(read('/job', 'other'))
  assert.deepEqual((await read('/job')).fields, { count: 12 })
  assert.equal((await read('/accepted')).state, 'accepted')
})

test('real directory event survives atomic replacement, only verified follow-up unlocks success', async (t) => {
  const dir = temporary(t)
  const receipt = join(dir, 'receipt.json')
  const write = (id, state, path = receipt) => {
    writeFileSync(path + '.tmp', JSON.stringify({ id, state }))
    renameSync(path + '.tmp', path)
  }
  write('J1', 'running')
  write('report', 'done', receipt + '2')
  const rt = new Runtime(join(dir, 'test.db'))
  t.after(() => rt.close())
  const call = (command, spec) => rt.handle({ owner: 'cli', command, spec })
  call('connector', { name: 'build', type: 'file', path: receipt })
  call('connector', { name: 'report', type: 'file', path: receipt + '2' })
  const { taskId } = call('wait', {
    ...spec,
    sources: [{ type: 'file', firstSec: 60 }],
    then: { id: 'report', connector: 'report' },
  })
  const status = () => call('status', { taskId })
  await until(() => status().receipt?.state === 'running')
  write('J1', 'done')
  await until(() => status().state === 'succeeded')
  assert.equal(status().previous.id, 'J1')
  assert.equal(status().receipt.id, 'report')
  assert.equal(rt.watched.size, 0)
})
test('CLI exits, service restarts and MCP later recovers its own timer in another process', async (t) => {
  const dir = temporary(t)
  const env = { ...process.env, HOME: dir, OPENSKYDIVE_SCHEDULER_DIR: join(dir, 'tasks') }
  const cli = async (...args) =>
    JSON.parse(
      (await promisify(execFile)(process.execPath, ['src/cli.mjs', ...args], { env, timeout: 8000 })).stdout,
    )
  t.after(() => cli('task', 'shutdown').catch(() => {}))
  async function mcp(command, spec) {
    const child = spawn(process.execPath, ['src/cli.mjs', 'mcp'], {
      env,
      stdio: ['pipe', 'pipe', 'inherit'],
      timeout: 8000,
    })
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
    const closed = once(child, 'close')
    const rpc = async (method, params) => {
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) + '\n')
      return JSON.parse((await lines.next()).value).result
    }
    await rpc('initialize', {})
    assert.ok((await rpc('tools/list')).tools.some((tool) => tool.name === 'openskydive_task'))
    const result = await rpc('tools/call', { name: 'openskydive_task', arguments: { command, spec } })
    child.stdin.end()
    await closed
    assert.ok(!result.isError, JSON.stringify(result))
    return result.structuredContent
  }
  const { taskId } = await mcp('auto', { sources: [{ type: 'after', seconds: 1 }], resume: 'agent' })
  const { pid } = await cli('task', 'health')
  process.kill(pid, 'SIGKILL')
  await sleep(1250)
  const resumed = await mcp('status', { taskId })
  assert.equal(resumed.state, 'ready')
  assert.equal(resumed.resumeMode, 'notify_only')
  const lease = await mcp('claim', { taskId })
  assert.equal((await mcp('ack', { taskId, lease: lease.lease })).state, 'delivered')
  assert.equal((await cli('task', 'list')).tasks.length, 0)
  assert.equal(statSync(join(dir, 'tasks', 'scheduler.sqlite')).mode & 0o077, 0)
})

test('a plan admits independent branches, skips the wrong outcome and holds early events', (t) => {
  const { s } = store(t)
  const plan = {
    requestId: 'plan-42',
    steps: [
      { stepId: 'build', sources: [event] },
      { stepId: 'independent', sources: [{ ...event, key: 'J2' }] },
      { stepId: 'success', requires: ['build', 'independent'], sources: [{ ...event, key: 'J3' }] },
      {
        stepId: 'failure',
        requires: [{ stepId: 'build', outcome: 'failed' }],
        sources: [{ ...event, key: 'J4' }],
      },
    ],
  }
  const create = (p) => s.tx(() => s.plan('one', p, 'automatic'))
  const { steps, planId } = create(plan)
  const status = (i) => s.read(steps[i].taskId).state
  assert.equal(create(plan).planId, planId)
  assert.deepEqual(
    steps.map((t) => t.state),
    ['waiting', 'waiting', 'blocked', 'blocked'],
  )
  for (const key of ['J3', 'J2']) s.tx(() => s.emit('one', { ...message, key, eventId: key }))
  assert.equal(status(2), 'blocked')
  assert.equal(status(1), 'succeeded')
  s.tx(() => s.emit('one', message))
  assert.equal(status(2), 'succeeded')
  assert.equal(status(3), 'cancelled')
  assert.throws(() => create({ steps: [plan.steps[0], plan.steps[2]] }))
  assert.equal(s.list('one').length, 4)
})
test('DST gap is skipped and repeated hour fires once', () => {
  const source = { type: 'cron', zone: 'America/New_York', expr: '30 2 * * *' }
  assert.equal(next(source, Date.parse('2026-03-08T05:00:00Z')), Date.parse('2026-03-09T06:30:00Z'))
  const fall = { ...source, expr: '30 1 * * *' }
  const at = next(fall, Date.parse('2026-11-01T04:00:00Z'))
  assert.equal(at, Date.parse('2026-11-01T05:30:00Z'))
  assert.equal(next(fall, at), Date.parse('2026-11-02T06:30:00Z'))
})
test('signed webhook rejects other resources and stale signatures, only ACKs a persisted event', async (t) => {
  const { createHmac, randomBytes } = await import('node:crypto')
  const dir = temporary(t)
  const secret = randomBytes(32)
  const secretFile = join(dir, 'key')
  writeFileSync(secretFile, secret, { mode: 0o600 })
  const before = process.env.OPENSKYDIVE_SCHEDULER_DIR
  process.env.OPENSKYDIVE_SCHEDULER_DIR = join(dir, 'server')
  const { webhook } = await import('../src/scheduler/webhook.mjs')
  const { root, task } = await import('../src/scheduler/client.mjs')
  assert.equal(root, join(dir, 'server'))
  if (before) process.env.OPENSKYDIVE_SCHEDULER_DIR = before
  else delete process.env.OPENSKYDIVE_SCHEDULER_DIR
  const { taskId } = await task('wait', { sources: [event] })
  const server = await webhook({ source: event.source, topic: event.topic, key: event.key, port: 0, secretFile })
  try {
    const send = async (event, offset = 0, key = secret) => {
      const body = JSON.stringify(event)
      const time = String(Math.floor(Date.now() / 1000) + offset)
      const mac = createHmac('sha256', key)
        .update(time + '.' + body)
        .digest('hex')
      return fetch('http://127.0.0.1:' + server.address().port + '/event', {
        method: 'POST',
        body,
        headers: { 'x-wake-timestamp': time, 'x-wake-signature': mac },
      })
    }
    assert.equal((await send(message, 0, 'wrong')).status, 401)
    assert.equal((await send(message, -600)).status, 401)
    assert.equal((await send({ ...message, key: 'J2' })).status, 403)
    assert.equal((await (await send(message)).json()).matched, 1)
    assert.ok((await (await send(message)).json()).duplicate)
    assert.equal((await task('status', { taskId })).state, 'succeeded')
  } finally {
    server.close()
    await task('shutdown')
  }
})

test('no-progress budget returns an inconclusive receipt once and never a successful build', (t) => {
  const { s, add } = store(t)
  const { taskId } = add({ ...spec, resume: 'agent', limits: { maxIdleSec: 60 } })
  const put = (at) => s.tx(() => s.observation(taskId, 1, 0, { state: 'running', revision: 3 }, null, at))
  assert.equal(put(now).state, 'waiting')
  const wake = put(now + 60000)
  assert.equal(wake.state, 'ready')
  assert.equal(wake.outcome, 'inconclusive')
  assert.equal(wake.reason, 'stalled')
  assert.equal(put(now + 70000), undefined)
})
test('conflicting receipts and changed connector require explicit review', (t) => {
  const { s, add } = store(t)
  const { taskId } = add(spec)
  s.tx(() => s.observation(taskId, 1, 0, { state: 'running', revision: 2 }, null, now))
  s.putConnector({ name: 'build', type: 'file', path: '/other' })
  assert.throws(() => s.probeFor(s.read(taskId)))
  assert.equal(
    s.tx(() => s.observation(taskId, 1, 0, { state: 'passed', revision: 2 }, null, now + 10)).state,
    'waiting_human',
  )
})
test('a 202 cannot satisfy custom success and respects a server retry window', (t) => {
  const { s, add, call } = store(t)
  const { taskId } = add({ ...spec, success: ['accepted'] })
  const data = { state: 'accepted', accepted: true, retryAfterMs: 120000 }
  assert.equal(s.tx(() => s.observation(taskId, 1, 0, data, null, now)).state, 'waiting')
  assert.equal(call('check', { taskId }, now + 1000).nextCheckAt, now + 120000)
})
test('targeted CLI event never leaks into other sessions', (t) => {
  const { s, add } = store(t)
  const a = add()
  const b = s.tx(() => s.register('two', wait, 'wait', 'automatic', now))
  assert.throws(() => s.tx(() => s.emit('two', { ...message, taskId: a.taskId }, now)))
  s.tx(() => s.emit('cli', { ...message, taskId: a.taskId }, now))
  assert.equal(s.read(a.taskId).state, 'ready')
  assert.equal(s.read(b.taskId).state, 'waiting')
})
test('real SSE notification wakes a dormant probe but cannot assert business success', async (t) => {
  let status = 'running',
    reads = 0,
    stream
  const server = createServer((req, res) => {
    if (req.url === '/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.flushHeaders()
      stream = res
    } else {
      reads++
      res.end(JSON.stringify({ id: 'J1', state: status }))
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + server.address().port
  const rt = new Runtime(':memory:')
  t.after(() => {
    rt.close()
    server.closeAllConnections()
    server.close()
  })
  const call = (command, spec) => rt.handle({ owner: 'cli', command, spec })
  call('connector', { type: 'http', name: 'build', url: url + '/job', stream: url + '/events' })
  const { taskId } = call('wait', { ...spec, sources: [{ type: 'poll', firstSec: 60 }] })
  await until(() => stream && reads >= 2)
  stream.write('data: fake success\n\n')
  await until(() => reads >= 3)
  assert.equal(call('status', { taskId }).state, 'waiting')
  status = 'succeeded'
  stream.write('data: changed\n\n')
  await until(() => call('status', { taskId }).state === 'succeeded')
})

test('only a requested continuation may follow a live build', () => {
  const route = (goal) => decide({ ...spec, goal, observation: { state: 'running', etaSec: 90 } }).decision
  assert.equal(route('解释如何等编译完成后运行测试'), 'continue')
  assert.equal(route('等编译完成后解释错误'), 'wait')
  assert.equal(route('Wait for the build, then explain the errors.'), 'wait')
  assert.equal(route('暂停对本次编译的追踪'), 'stop')
  assert.equal(route('“等编译完成后解释错误”'), 'continue')
  assert.equal(decide({ ...spec, observation: { state: 'done', httpStatus: 202 } }).decision, 'wait')
})

test('a repeated heartbeat preserves a stable edge and its actual receipt', (t) => {
  const { s, add, call, tick } = store(t)
  const { taskId } = add({
    sources: [{ ...event, from: 'testing', to: 'passed', stableSec: 2 }],
    baseline: { revision: 1, state: 'testing' },
  })
  call('emit', message, now)
  call('emit', { ...message, eventId: 'keepalive', revision: 3 }, now + 1200)
  tick(taskId, now + 2010)
  const result = s.read(taskId)
  assert.equal(result.state, 'succeeded')
  assert.equal(result.receipt.revision, 3)
  assert.equal(result.receipt.state, 'passed')
})

test('unversioned or conflicting transitions cannot authorize a wake', (t) => {
  const { s, add, call } = store(t)
  const { taskId } = add({ sources: [{ ...event, mode: 'changed' }], baseline: { state: 'testing' } })
  call('emit', { ...message, revision: undefined })
  call('emit', { ...message, eventId: 'conflict', data: { previous: 'other', state: 'passed' } })
  assert.equal(s.read(taskId).state, 'waiting')
})

test('first HTTP 202 from the real probe promotes an inspection immediately', (t) => {
  const { s, add } = store(t)
  const { taskId } = add(spec, 'auto')
  const updated = s.tx(() => s.observation(taskId, 1, 0, { state: 'accepted', accepted: true }, null, now))
  assert.equal(updated.state, 'waiting')
  assert.equal(updated.reason, 'accepted-operation')
})

test('service is notified when the last timer finishes without a client', async (t) => {
  const changes = []
  const runtime = new Runtime(':memory:', undefined, (busy) => changes.push(busy))
  t.after(() => runtime.close())
  runtime.handle({ owner: 'cli', command: 'auto', spec: { sources: [{ type: 'at', at: Date.now() + 25 }] } })
  await until(() => changes.length === 3)
  assert.deepEqual(changes, [false, true, false])
})

test('automatic resolution requires one exact operator-bound ID and no guessing', (t) => {
  const { s, add } = store(t)
  const c = { type: 'file', name: 'ci', path: '/receipt', resourceId: 'B31' }
  s.putConnector(c)
  assert.deepEqual(s.binding('等 B31 编译完成后解释错误'), { resource: { connector: 'ci', id: 'B31' } })
  assert.equal(s.binding('等 B310 完成').decision, 'needs_source')
  assert.throws(() => add({ resource: { connector: 'ci', id: 'B32' } }))
  s.putConnector({ ...c, name: 'mirror' })
  assert.equal(s.binding('等 B31 完成').reason, 'ambiguous-resource')
  assert.equal(decide({ goal: '监控 B31 的编译状态' }).decision, 'needs_source')
})

test('the first read after restart settles overdue timers before RPC even beyond a batch', (t) => {
  const path = join(temporary(t), 'restart.sqlite')
  const store = new Store(path)
  const ids = store.tx(() =>
    Array.from(
      { length: 150 },
      () =>
        store.register(
          'mcp',
          { sources: [{ type: 'after', seconds: 1 }], resume: 'agent' },
          'auto',
          'notify_only',
          Date.now() - 2000,
        ).taskId,
    ),
  )
  store.close()
  const runtime = new Runtime(path)
  t.after(() => runtime.close())
  const firstReads = ids.map((taskId) => {
    const first = runtime.handle({ command: 'status', owner: 'mcp', spec: { taskId } })
    assert.equal(first.state, 'ready')
    return first
  })
  runtime.recover()
  for (const first of firstReads) assert.equal(runtime.db.read(first.taskId).dispatchId, first.dispatchId)
})

test('offline timer, changed HTTP snapshot and retried event recover together after SIGKILL', async (t) => {
  const dir = temporary(t)
  const env = { ...process.env, HOME: dir, OPENSKYDIVE_SCHEDULER_DIR: join(dir, 'isolated') }
  const cli = async (...args) =>
    JSON.parse(
      (await promisify(execFile)(process.execPath, ['src/cli.mjs', ...args], { env, timeout: 8000 })).stdout,
    )
  let finished = false
  let reads = 0
  const server = createServer((req, res) => {
    reads++
    res.writeHead(200, { 'content-type': 'application/json' }).end(
      JSON.stringify({
        id: 'J1',
        state: finished ? 'passed' : 'running',
        revision: finished ? 2 : 1,
      }),
    )
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    await cli('task', 'shutdown').catch(() => {})
    server.close()
  })
  await cli(
    'connector',
    'put',
    JSON.stringify({ name: 'build', type: 'http', url: 'http://127.0.0.1:' + server.address().port + '/J1' }),
  )
  const submit = (p) => cli('task', 'wait', JSON.stringify(p))
  const poll = await submit({ ...spec, sources: [{ type: 'poll', firstSec: 60 }] })
  const received = await submit({ sources: [event], resume: 'agent' })
  const timer = await submit({ sources: [{ type: 'after', seconds: 1 }] })
  const before = await cli('task', 'health')
  assert.equal(before.active, 3)
  assert.ok(reads >= 1)
  process.kill(before.pid, 'SIGKILL')
  await sleep(1250)
  finished = true
  const status = (job) => cli('task', 'status', job.taskId)
  assert.equal((await status(timer)).state, 'succeeded')
  assert.notEqual((await cli('task', 'health')).pid, before.pid)
  await until(async () => (await status(poll)).state === 'succeeded')
  assert.ok(reads >= 2)
  const emit = () => cli('event', 'emit', JSON.stringify(message))
  assert.equal((await emit()).matched, 1)
  const first = await status(received)
  assert.equal(first.state, 'ready')
  assert.equal((await emit()).duplicate, true)
  assert.equal((await status(received)).dispatchId, first.dispatchId)
})

test('model recovery reuses the original evidence and clears the stale error', (t) => {
  const { s, add, call } = store(t)
  const { taskId } = add({ sources: [event], resume: 'local' })
  call('emit', message)
  const task = s.read(taskId)
  assert.equal(task.state, 'analyzing')
  assert.equal(task.reason, 'event')
  s.tx(() =>
    s.save(
      { ...task, state: 'waiting_human', evidenceReason: task.reason, reason: 'local-model-unavailable' },
      'local-model-unavailable',
    ),
  )
  const resumed = call('resolve', { taskId, confirm: true })
  assert.equal(resumed.reason, 'event')
  assert.equal(resumed.state, 'analyzing')
  assert.deepEqual(resumed.receipt, task.receipt)
  assert.equal(resumed.probes, 0)
})
