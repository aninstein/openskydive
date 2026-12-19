import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createEngine } from '../src/engine.mjs'
import { Experience } from '../src/experience.mjs'
import { StrategyMemory } from '../src/strategies.mjs'
import { runLocal } from '../src/local.mjs'

const app = 'org.sample.Viewer'
const request = { goal: '查看「日报」明细', source: 'test', mode: 'control', until: '日报详情' }
const plan = {
  bundle: app,
  anchor: '{value}',
  template: '查看「{value}」明细',
  steps: [{ controller: 'click', target: '{value}', until: '{value}详情' }],
}
function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'memory-test-'))
  const memory = new StrategyMemory(root)
  t.after(() => {
    memory.close()
    rmSync(root, { recursive: true, force: true })
  })
  return memory
}
function state(i, labels, extra = {}) {
  return {
    mode: 'control',
    bundle: app,
    frame: String(i),
    width: 1200,
    height: 600,
    controls: labels.map((text, n) => ({ text, role: 'AXButton', at: [50 + n * 100, 50] })),
    ...extra,
  }
}
function bridge(scenes) {
  return () => {
    const { promise: closed, resolve: stop } = Promise.withResolvers()
    return { closed, stop, send: async () => scenes.shift() }
  }
}
const vote = (token, logprob = 0) =>
  Response.json({ message: { content: token }, logprobs: [{ token, logprob }] })
const pick = async (_path, body) =>
  body?.logprobs
    ? vote(JSON.parse(body.messages[1].content).pages ? 'A' : 'Y')
    : Response.json({ message: { content: '{"relation":"equivalent","pick":1}' } })
async function local(store, args, scenes, api = pick) {
  const experience = new Experience(store, args, 'local')
  const requests = []
  const result = await runLocal(
    api,
    async (req) => {
      requests.push(req)
      return scenes.shift()
    },
    { ...args, experience },
    new AbortController().signal,
  )
  return { ...result, requests, learning: experience.finish(result) }
}

test('ordinary start, act and watch teach a reusable parameterized plan on explicit stop', async (t) => {
  const memory = setup(t)
  const scenes = [
    state(1, ['日报']),
    state(2, ['详情'], { completed: 1 }),
    state(3, ['加载'], { completed: 1 }),
    state(4, ['日报详情']),
  ]
  const engine = createEngine(bridge(scenes), { memory })
  await engine.call({ goal: request.goal, source: request.source, mode: request.mode, op: 'start' })
  for (const [frame, target] of [
    ['1', '日报'],
    ['2', '详情'],
  ]) {
    await engine.call({ op: 'act', frame, actions: [{ kind: 'click', target }] })
  }
  await engine.call({ op: 'watch', until: request.until })
  assert.equal(memory.stats().strategies, 0)
  const stopped = await engine.call({ op: 'stop' })
  assert.equal(stopped.memory.saved, true)
  assert.doesNotMatch(JSON.stringify(memory.records()), /日报|加载|frame/)
  memory.close()
  const result = await local(
    memory,
    { ...request, goal: '查看「月报」明细', until: '月报详情' },
    [
      state(1, ['其他', '月报']),
      state(2, ['详情'], { completed: 1 }),
      state(3, ['月报详情'], { completed: 1 }),
    ],
    () => assert.fail('unexpected inference'),
  )
  assert.equal(result.confidence, 'high')
  assert.equal(result.match, 'exact')
  assert.equal(result.requests[1].actions[0].x, 150)
  assert.equal(result.status, 'matched')
  assert.equal(memory.stats().plans[0].wins, 2)
  assert.equal(memory.stats().episodes, 2)
  assert.ok(memory.stats().associations > 0)
})

test('a local navigation without until learns only from a new heading matching the goal', async (t) => {
  const memory = setup(t)
  const scene = state(2, ['偏好设置'], { completed: 1 })
  scene.controls[0].role = 'AXHeading'
  let n = 0
  const api = async () =>
    Response.json({
      message: { content: JSON.stringify(n++ ? { kind: 'done' } : { kind: 'click', target: '设置' }) },
      done: true,
    })
  const result = await local(
    memory,
    { mode: 'control', goal: '查看偏好设置' },
    [state(1, ['设置']), scene],
    api,
  )
  assert.equal(result.learning?.saved, true)
  assert.equal(memory.records()[0].plan.steps[0].until, '偏好设置')
  n = 0
  const failed = await local(
    memory,
    { mode: 'control', goal: '查看其他项目', source: 'other' },
    [state(1, ['设置']), scene],
    api,
  )
  assert.equal(failed.learning, undefined)
  assert.equal(memory.stats().strategies, 1)
})

test('paraphrase uses local selection once then a verified alias, no cross-source recall', async (t) => {
  const memory = setup(t)
  const selected = memory.resolve({ ...request, strategy: plan })
  memory.save(selected)
  const args = { ...request, goal: '帮我打开月报的详情页', until: '月报详情' }
  const scenes = () => [state(1, ['月报']), state(2, ['月报详情'], { completed: 1 })]
  const answer = await local(memory, args, scenes(), async (path, body) => {
    assert.equal(path, 'chat')
    assert.equal(body.messages.at(-1).images, undefined)
    assert.equal(JSON.parse(body.messages.at(-1).content).options[0].outcome, '月报详情')
    return pick()
  })
  assert.equal(answer.confidence, 'medium')
  assert.equal(answer.match, 'semantic')
  assert.equal(answer.status, 'matched')
  assert.equal(memory.stats().aliases, 1)
  assert.equal(
    (await local(memory, args, scenes(), () => assert.fail('unnecessary model call'))).match,
    'alias',
  )
  const changed = await local(memory, { mode: 'control', goal: args.goal, source: args.source }, [
    state(1, ['详情页']),
  ])
  assert.equal(changed.status, 'needs-host-plan')
  assert.equal(changed.requests.length, 1)
  assert.equal(memory.candidates('other', app, args.goal).length, 0)
  assert.equal(memory.candidates('test', 'other.app', args.goal).length, 0)
  memory.forget(selected.id)
  assert.equal(memory.stats().aliases, 0)
  assert.equal(memory.stats().associations, 0)
})

test('failed reuse hands off with partial progress and blocks automatic replay', async (t) => {
  const memory = setup(t)
  const selected = memory.resolve({ ...request, strategy: plan })
  memory.save(selected)
  const result = await local(memory, request, [
    state(1, ['日报']),
    state(2, ['日报详情'], { completed: 1, interrupted: 'takeover' }),
  ])
  assert.equal(result.completed, 1)
  assert.equal(result.verified, 0)
  assert.match(result.next, /re-observe/)
  assert.equal(result.handoff.to, 'host')
  assert.equal(result.handoff.repeatInput, false)
  assert.equal(memory.stats().suspended, 1)
  const retry = await local(memory, request, [state(3, ['日报'])])
  assert.equal(retry.status, 'needs-host-plan')
  assert.equal(retry.requests.length, 1)
  memory.save(selected)
  assert.equal(memory.stats().suspended, 0)
})

test('abstention, corrections, sensitive actions, stale screens and opt-out cannot teach a plan', async (t) => {
  const memory = setup(t)
  for (const extra of [
    { userCorrection: 'stop' },
    { stale: true },
    { bundle: 'org.new.App' },
    { partialInput: true },
  ]) {
    const exp = new Experience(memory, request, 'local')
    exp.capture({ op: 'start' }, state(1, ['日报']))
    exp.capture(
      { op: 'act', frame: '1', actions: [{ kind: 'click', x: 50, y: 50 }] },
      state(2, ['日报详情'], { completed: 1, ...extra }),
    )
    assert.equal(exp.finish({ status: 'matched', completed: 1 }), undefined)
  }
  for (const goal of ['不要打开日报', '查看邮箱 name@example.org', '查看密码', '帮我删除文件']) {
    assert.equal(new Experience(memory, { ...request, goal }, 'local').invalid, true)
  }
  assert.equal(memory.stats().strategies, 0)
  const engine = createEngine(bridge([state(1, ['日报'])]), { memory })
  await engine.call({ ...request, op: 'start', memory: false })
  await engine.call({ op: 'stop' })
  assert.equal(memory.stats().episodes, 4)
  memory.save(memory.resolve({ ...request, strategy: plan }))
  const refused = await local(
    memory,
    { ...request, goal: '打开「日报」的详细页面' },
    [state(1, ['日报'])],
    async () => Response.json({ message: { content: '{"relation":"different","pick":0}' } }),
  )
  assert.equal(refused.confidence, 'low')
  assert.equal(refused.status, 'needs-host-plan')
  assert.equal(refused.requests.length, 1)
  assert.equal(memory.stats().aliases, 0)
})

test('legacy files migrate once, forgetting removes the original and foreign references', (t) => {
  const memory = setup(t)
  const { id, source } = memory.resolve({ ...request, strategy: plan })
  writeFileSync(join(memory.directory(), id), JSON.stringify({ version: 1, source, plan }), { mode: 0o600 })
  assert.equal(memory.resolve(request).id, id)
  memory.forget(id)
  memory.close()
  assert.equal(memory.resolve(request).status, 'needs-host-plan')
})

test('lazy local runtime has zero startups for fast paths and one per actual reasoning task', async () => {
  const { withLazyModel } = await import('../src/ollama.mjs')
  const signal = new AbortController().signal
  let launches = 0,
    closed = 0
  const start = async (_, work) => {
    launches++
    try {
      return await work(async (x) => x + 1)
    } finally {
      closed++
    }
  }
  assert.equal(await withLazyModel(signal, async () => 42, start), 42)
  assert.equal(launches, 0)
  assert.equal(await withLazyModel(signal, async (api) => await api(await api(1)), start), 3)
  assert.equal(launches, 1)
  assert.equal(closed, 1)
  await assert.rejects(
    withLazyModel(
      signal,
      (api) => api('chat'),
      async () => {
        throw Error('offline')
      },
    ),
    /offline/,
  )
})

test('episode retention is bounded and a failed save cannot publish a strategy', (t) => {
  const memory = setup(t)
  const selection = memory.resolve({ ...request, strategy: plan })
  assert.throws(() => memory.episode({ route: 'local', status: 'unverified', selection, save: true }))
  assert.equal(memory.stats().strategies, 0)
  for (let i = 0; i < 1005; i++) memory.episode({ route: 'local', status: 'interrupted', ms: i })
  assert.equal(memory.stats().episodes, 1000)
  assert.equal(memory.stats().recent[0].ms, 1004)
})

test('an interruption while the local model is choosing prevents dispatch', async (t) => {
  const memory = setup(t)
  memory.save(memory.resolve({ ...request, strategy: plan }))
  const args = { ...request, goal: '打开「日报」的详细页面' }
  const experience = new Experience(memory, args, 'local')
  const pending = new AbortController()
  let calls = 0
  const result = await runLocal(
    async () => {
      pending.abort()
      return pick()
    },
    async () => {
      calls++
      return state(1, ['日报'])
    },
    { ...args, experience, turn: () => pending.signal },
    new AbortController().signal,
  )
  assert.equal(result.status, 'interrupted')
  assert.equal(calls, 1)
})

test('a plan forgotten during semantic review cannot dispatch a click', async (t) => {
  const memory = setup(t)
  const record = memory.resolve({ ...request, strategy: plan })
  memory.save(record)
  const answer = await local(
    memory,
    { ...request, goal: '打开「日报」的详细页面' },
    [state(1, ['日报'])],
    async () => {
      memory.forget(record.id)
      return pick()
    },
  )
  assert.equal(answer.confidence, 'low')
  assert.equal(answer.requests.length, 1)
  assert.equal(memory.stats().strategies, 0)
})

test('a semantic replay without a supplied outcome cannot promote itself to high confidence', async (t) => {
  const memory = setup(t)
  memory.save(memory.resolve({ ...request, strategy: plan }))
  const args = { ...request, goal: '打开「日报」的明细页', until: undefined }
  const answer = await local(memory, args, [state(1, ['日报']), state(2, ['日报详情'], { completed: 1 })])
  assert.equal(answer.confidence, 'medium')
  assert.equal(memory.stats().aliases, 0)
})

test('a semantic vote cannot override an explicit change of ownership scope', async (t) => {
  const memory = setup(t)
  const goal = '打开我的工作区'
  const strategy = {
    template: goal,
    bundle: app,
    anchor: '我的工作区',
    steps: [{ controller: 'click', target: '我的工作区', until: '个人工作区页面' }],
  }
  memory.save(memory.resolve({ goal, source: request.source, strategy }))
  const answer = await local(memory, { mode: 'control', source: request.source, goal: '打开部门工作区' }, [
    state(1, ['我的工作区']),
  ])
  assert.equal(answer.confidence, 'low')
  assert.equal(answer.requests.length, 1)
  assert.equal(memory.stats().aliases, 0)
})

test('short requests can select beyond the first three and verify the saved outcome without until', async (t) => {
  const memory = setup(t)
  const items = ['星图', '极光', '气压', '潮汐', '湿度']
  const candidates = items.map((name) => {
    const goal = '打开' + name
    const strategy = {
      template: goal,
      bundle: app,
      anchor: name,
      steps: [{ controller: 'click', target: name, until: name + '详情' }],
    }
    const record = memory.resolve({ goal, strategy, source: request.source })
    memory.save(record)
    return { ...record, via: ['vector'] }
  })
  memory.retrieval.rank = async () => candidates
  const args = { mode: 'control', source: request.source, goal: '看看海水涨落情况' }
  const calls = []
  const answer = await local(
    memory,
    args,
    [state(1, items), state(2, ['潮汐详情'], { completed: 1 })],
    async (path, body) => {
      calls.push(body)
      return vote(calls.length === 1 ? 'D' : 'Y')
    },
  )
  assert.equal(calls.length, 2)
  assert.ok(calls.every((x) => x.options.num_predict === 1 && x.logprobs && !x.messages[1].images))
  assert.equal(JSON.parse(calls[0].messages[1].content).pages.D, '潮汐详情')
  assert.deepEqual(JSON.parse(calls[1].messages[1].content), { request: args.goal, label: '潮汐' })
  assert.equal(answer.requests[1].actions[0].x, 350)
  assert.equal(answer.id, candidates[3].id)
  assert.equal(answer.status, 'matched')
  assert.equal(answer.verified, 1)
  assert.equal(answer.confidence, 'medium')
  assert.equal(memory.stats().aliases, 0)
})

test('uncertain or invalid intent answers and failed independent checks never dispatch', async (t) => {
  const memory = setup(t)
  memory.save(memory.resolve({ ...request, strategy: plan }))
  const args = { ...request, goal: '打开「日报」的明细页', until: undefined }
  for (const replies of [
    [vote('X')],
    [vote('B')],
    [vote('A', -0.15)],
    [vote('A', 0.01)],
    [vote('A'), vote('N')],
    [vote('A'), vote('Y', -0.02)],
    [vote('A'), Response.json({ message: { content: 'Y' } })],
    [vote('A'), vote('YES')],
    [Response.json({ message: { content: 'A' }, logprobs: [{ token: 'X', logprob: 0 }] })],
  ]) {
    const answer = await local(memory, args, [state(1, ['日报'])], async () => replies.shift())
    assert.equal(answer.requests.length, 1)
    assert.equal(answer.confidence, 'low')
    assert.equal(answer.handoff.to, 'host')
  }
})

test('forgetting during second intent check invalidates the pending replay', async (t) => {
  const memory = setup(t)
  const selection = memory.resolve({ ...request, strategy: plan })
  memory.save(selection)
  let calls = 0
  const answer = await local(
    memory,
    { ...request, goal: '打开「日报」的明细页', until: undefined },
    [state(1, ['日报'])],
    async () => {
      if (++calls === 1) return vote('A')
      memory.forget(selection.id)
      return vote('Y')
    },
  )
  assert.equal(calls, 2)
  assert.equal(answer.confidence, 'low')
  assert.equal(answer.requests.length, 1)
  assert.equal(memory.stats().strategies, 0)
})

test('a change request cannot be satisfied by replaying a navigation', (t) => {
  const memory = setup(t)
  for (const goal of ['把字号调小一点', '速度设为两倍', 'Turn down the volume', 'Increase the contrast']) {
    assert.equal(new Experience(memory, { ...request, goal }, 'local').invalid, true)
  }
  for (const goal of ['看看字体设置', 'Show me the zoom controls']) {
    assert.equal(new Experience(memory, { ...request, goal }, 'local').invalid, false)
  }
})
