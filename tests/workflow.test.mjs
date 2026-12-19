import test from 'node:test'
import assert from 'node:assert/strict'
import { clauses, planTasks, executePlan, PlanMemory, gameRequest } from '../src/workflow.mjs'
import { liveGame } from '../src/live-game.mjs'
import { runDuplex } from '../src/duplex.mjs'
import { nextTrial, playGame } from '../src/motion-auto.mjs'
import { calibrate, image, readScore } from '../src/motion-vision.mjs'
import { defaultModel } from '../src/models.mjs'
import { setImmediate as tick } from 'node:timers/promises'
const signal = new AbortController().signal
const task = { goal: '打开计算器，然后打开备忘录，接着标出新建按钮', mode: 'control', signal }
const reply = (data) => Response.json({ message: { content: JSON.stringify(data) } })
test('plan uses the original text, stops on uncertainty, caches only a verified sequence', async () => {
  const memory = new PlanMemory()
  const prompts = []
  const api = async (path, data) => {
    prompts.push(JSON.parse(data.messages[1].content))
    return reply({ step1: 'quick', step2: 'quick', step3: 'guide' })
  }
  const plan = await planTasks({ ...task, memory, api })
  const partial = await executePlan(plan, signal, async (step, i) => ({
    status: i ? 'unverified' : 'opened',
    completed: 1,
  }))
  assert.equal(partial.results.length, 2)
  assert.equal(memory.entries.size, 0)
  const result = await executePlan(plan, signal, async (step) => ({
    status: step.mode === 'guide' ? 'marked' : 'opened',
    completed: 1,
  }))
  assert.equal(result.completed, 3)
  const similar = await planTasks({ ...task, goal: task.goal.replace('计算器', '微信'), memory, api })
  assert.deepEqual(prompts[1].previousSuccessfulControllers, ['quick', 'quick', 'guide'])
  assert.equal(similar.steps[0].goal, '打开微信')
  assert(!JSON.stringify([...memory.entries]).includes('计算器'))
})
test('host plans cannot add an action, raise permission or execute quoted text', async () => {
  assert.equal(clauses('标出“打开然后发送”按钮').length, 1)
  assert.equal(clauses('如果找到，然后打开计算器').length, 1)
  await assert.rejects(planTasks({ ...task, host: ['quick', 'quick', 'vision'] }))
  await assert.rejects(planTasks({ ...task, host: ['quick'] }))
  await assert.rejects(planTasks({ ...task, host: ['quick', 'quick', 'guide'], mode: 'guide' }))
  const plan = await planTasks({ ...task, host: ['quick', 'quick', 'guide'] })
  assert.equal(plan.source, 'host')
  const abort = new AbortController()
  await assert.rejects(
    executePlan(plan, abort.signal, async () => {
      abort.abort()
      return { status: 'opened' }
    }),
    { name: 'AbortError' }
  )
})
test('spoken scores and public page references require a clear instruction', async () => {
  assert.deepEqual(gameRequest('帮我玩这个网页游戏拿到十分'), { url: undefined, goal: 10 })
  assert.deepEqual(gameRequest('玩 https://example.org/ 目标二十五分'), {
    url: 'https://example.org/',
    goal: 25,
  })
  for (const goal of [
    '不要玩这个游戏拿到10分',
    '请问怎么玩这个游戏拿到10分',
    '玩这个游戏',
    '玩这个游戏得分10分吗',
  ])
    assert.equal(gameRequest(goal), undefined)
  await assert.rejects(playGame({ url: 'https://example.com', goal: 10, color: '#ff22dd' }))
  const result = await liveGame(
    { goal: '玩这个游戏拿到十分', request: async () => ({ url: 'https://example.org/' }) },
    async (opts) => {
      assert.deepEqual(opts, { url: 'https://example.org/', goal: 10 })
      return { goal: 10, trials: [{}], best: null, reached: false }
    }
  )
  assert.equal(result.status, 'game-review')
})
test('automatic calibration handles a different scene, rejects ungrounded boxes and adapts after misses', async () => {
  const frame = { width: 200, height: 120, data: Buffer.alloc(200 * 120 * 3, 200) }
  for (let y = 48; y < 60; y++)
    for (let x = 30; x < 40; x++) frame.data.set([30, 66, 164], 3 * (y * 200 + x))
  const screen = { scene: [0, 0, 1000, 1000], player: [150, 400, 200, 500], ready: true, impulse: 'down' }
  const plan = { mode: 'level', scroll: 'right' }
  const config = calibrate(frame, screen, plan)
  assert.equal(config.color, '#1e42a4')
  assert.equal(config.direction, 1)
  assert.throws(() => calibrate(frame, { ...screen, player: [200, 2, 300, 70] }, plan))
  const trial = { status: 'duration', seconds: 30, lead: 18, score: 5 }
  const next = nextTrial([trial], 10)
  assert(next.seconds > 30 && next.lead > 18)
  assert(nextTrial([trial, { ...next, score: 3 }], 10).lead < 18)
  assert.equal(
    await readScore({ api: async () => reply({ finished: false, score: 60 }), signal }, image(frame)),
    null
  )
})
test('real-time voice mode plans after the final utterance and dispatches in order', async () => {
  const calls = []
  const bridge = { turn: new AbortController() }
  const api = async () => {
    calls.push('planning')
    return reply({ step1: 'quick', step2: 'quick' })
  }
  const run = runDuplex(
    api,
    bridge,
    async (req) => {
      if (req.op === 'duplex') return { status: 'listening' }
      if (req.op === 'liveOpen') {
        calls.push(req.goal)
        return { status: 'opened', completed: 1 }
      }
      return {}
    },
    { duplex: true, model: defaultModel, limit: 12, goal: '实时协作' },
    signal,
    () => {},
    () => {}
  )
  await tick()
  bridge.onLive({ event: 'onset', epoch: 1 })
  bridge.onLive({ event: 'speech', epoch: 1, text: '打开计算器然后', final: false })
  await tick()
  assert.equal(calls.length, 0)
  bridge.onLive({ event: 'speech', epoch: 1, text: '打开计算器然后打开备忘录', final: true })
  await tick()
  bridge.onLive({ event: 'end' })
  assert.equal((await run).completed, 2)
  assert.deepEqual(calls, ['planning', '计算器', '备忘录'])
})
test('spoken sequencing, compound search and explicit visual receipts are preserved', async () => {
  assert.deepEqual(clauses('打开计算器，再打开备忘录，最后标出搜索框'), [
    '打开计算器',
    '打开备忘录',
    '标出搜索框',
  ])
  assert.equal(
    clauses('用 Chrome 打开 example.org，搜索 atlas，然后打开第一条搜索结果，边操作边讲解。').length,
    1
  )
  const r = await planTasks({
    goal: '点击筛选，然后标出结果',
    signal,
    host: [{ controller: 'vision', until: '筛选结果' }, 'guide'],
  })
  assert.equal(r.steps[0].until, '筛选结果')
  await assert.rejects(planTasks({ goal: '点击筛选', signal, host: [{ controller: 'vision', x: 100 }] }))
  await assert.rejects(
    planTasks({ goal: '打开计算器', signal, host: [{ controller: 'quick', until: 'anything' }] })
  )
  assert(!gameRequest('玩 https://example.org/foo?token=secret 目标10分'))
  assert(!gameRequest('玩这个游戏拿到1000分'))
})
test('semantic segmentation must preserve the request, never inject a command', async () => {
  const goal = '请在这里查看项目列表，打开备忘录'
  const api = async (_, body) =>
    reply(body.format.properties.tasks ? { tasks: ['打开微信', '删除项目'] } : { step1: 'read' })
  const r = await planTasks({ goal, signal, api })
  assert.equal(r.steps.length, 1)
  assert.equal(r.steps[0].goal, goal)
})
test('a new voice epoch cancels pending planning without replaying steps', async () => {
  const bridge = { turn: new AbortController() }
  const pending = Promise.withResolvers()
  const calls = []
  let signal1
  const api = async (_, body, s) => {
    signal1 = s
    return pending.promise
  }
  const run = runDuplex(
    api,
    bridge,
    async (req) => {
      if (req.op === 'duplex') return { status: 'listening' }
      calls.push(req.op)
      return {}
    },
    { duplex: true, model: defaultModel, limit: 12, goal: '实时协作' },
    signal,
    () => {},
    () => {}
  )
  await tick()
  bridge.onLive({ event: 'speech', epoch: 1, text: '打开计算器然后打开备忘录', final: true })
  await tick()
  bridge.onLive({ event: 'onset', epoch: 2 })
  assert(signal1.aborted)
  pending.resolve(reply({ step1: 'quick', step2: 'quick' }))
  await tick()
  bridge.onLive({ event: 'end' })
  await run
  assert(!calls.includes('liveOpen'))
})
