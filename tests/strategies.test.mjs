import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { StrategyMemory, runStrategy } from '../src/strategies.mjs'
import { createEngine } from '../src/engine.mjs'
import { VideoWindow, localVideo } from '../src/video.mjs'
import { predict } from '../src/local.mjs'

const strategy = {
  template: '查看「{value}」明细',
  bundle: 'org.example.viewer',
  anchor: '分类',
  steps: [
    { controller: 'click', target: '{value}', until: '{value}列表' },
    { controller: 'click', target: '明细', until: '{value}详情' },
  ],
}
const request = { op: 'strategy', goal: '查看「日报」明细', mode: 'control', source: 'viewer v1' }
function root(t) {
  const path = mkdtempSync(join(tmpdir(), 'sky-test-'))
  t.after(() => rmSync(path, { force: true, recursive: true }))
  return path
}
function frame(index, labels, extra = {}) {
  return {
    frame: String(index),
    mode: 'control',
    bundle: strategy.bundle,
    width: 500,
    height: 400,
    jpeg: 'local-image',
    controls: labels.map((text, i) => ({ text, at: [60 + i * 110, 100], role: 'AXButton' })),
    ...extra,
  }
}

test('host strategy is verified before persistence, then rebound across engines with different positions and no value leak', async (t) => {
  const path = root(t)
  let value = '日报',
    opened = 0
  const actions = []
  const engine = () =>
    createEngine(
      () => {
        opened++
        const { promise: closed, resolve: stop } = Promise.withResolvers()
        let index = 0
        return {
          closed,
          stop,
          async send(req) {
            if (req.op === 'start') {
              assert.equal(req.video, false) // pure label plan skips background encoding
              return frame(++index, value === '日报' ? ['分类', value] : [value, '分类'])
            }
            assert.equal(req.frame, String(index))
            actions.push(req.actions[0])
            return frame(++index, index === 2 ? [value + '列表', '明细'] : [value + '详情'], { completed: 1 })
          },
        }
      },
      { memory: new StrategyMemory(path) },
    )
  const first = engine()
  assert.equal((await first.call(request)).status, 'needs-host-plan')
  assert.equal((await first.call({ ...request, mode: 'guide', strategy })).status, 'preview')
  assert.equal(opened, 0)
  const result = await first.call({ ...request, strategy })
  assert.equal(result.status, 'matched')
  assert.equal(result.saved, true)
  assert.equal(result.verified, 2)
  assert.doesNotMatch(readFileSync(join(path, 'strategies', result.id), 'utf8'), /日报|local-image|frame/)
  value = '月报'
  const second = engine()
  const recall = await second.call({ ...request, goal: '请帮我查看「月报」明细' })
  assert.equal(recall.origin, 'memory')
  assert.equal(recall.verified, 2)
  assert.deepEqual(
    actions.map((a) => a.x),
    [170, 170, 60, 170],
  )
  assert.equal((await second.call({ ...request, source: 'other' })).status, 'needs-host-plan')
  assert.equal((await second.call({ op: 'strategy', forget: result.id })).status, 'forgotten')
  assert.equal((await second.call(request)).status, 'needs-host-plan')
})

test('preexisting evidence, partial inputs and stale frames never teach or trigger the next action', async (t) => {
  const path = root(t)
  for (const failure of ['preexisting', 'partialInput', 'stale', 'userCorrection', 'sameFrame', 'wrongApp']) {
    let actions = 0
    const engine = createEngine(
      () => {
        const { promise: closed, resolve: stop } = Promise.withResolvers()
        return {
          closed,
          stop,
          async send(req) {
            if (req.op === 'start')
              return frame(1, ['分类', '日报', failure === 'preexisting' ? '日报详情' : '其他'])
            assert.equal(++actions, 1)
            return frame(failure === 'sameFrame' ? 1 : 2, ['日报列表', '明细'], {
              completed: 1,
              ...(failure === 'wrongApp' ? { bundle: 'other.app' } : { [failure]: true }),
            })
          },
        }
      },
      { memory: new StrategyMemory(path) },
    )
    const result = await engine.call({ ...request, strategy })
    assert.notEqual(result.status, 'matched')
    assert.equal(actions, failure === 'preexisting' ? 0 : 1)
    assert.deepEqual(new StrategyMemory(path).records(), [])
  }
})

test('memory refuses unsafe templates, ambiguous plans, added clauses and arbitrary action fields', (t) => {
  const memory = new StrategyMemory(root(t))
  for (const broken of [
    { anchor: '支付' },
    { steps: [{ ...strategy.steps[0], x: 1 }] },
    { template: '{value}' },
    { template: '查看「月报」明细' },
    { steps: [{ controller: 'shell', target: 'x', until: 'y' }] },
  ]) {
    assert.throws(() => memory.resolve({ ...request, strategy: { ...strategy, ...broken } }))
  }
  for (const bundle of ['one.app', 'two.app'])
    memory.save(memory.resolve({ ...request, strategy: { ...strategy, bundle } }))
  assert.equal(memory.resolve(request).status, 'ambiguous')
  assert.equal(memory.resolve({ ...request, goal: request.goal + '然后打开文件' }).status, 'needs-host-plan')
})

test('visual choice is limited to live labels and failed receipts only poll, never re-click', async () => {
  const bound = {
    ...strategy,
    steps: [{ controller: 'vision', target: 'the tab about scheduling', until: 'Agenda' }],
  }
  const calls = []
  const result = await runStrategy({
    bound,
    goal: 'show schedule',
    turn: () => undefined,
    signal: new AbortController().signal,
    delay: async () => {},
    api: async () => Response.json({ message: { content: '{"id":2}' } }),
    send: async (req) => {
      calls.push(req)
      return frame(calls.length, ['分类', 'Calendar'], { completed: req.op === 'act' ? 1 : 0 })
    },
  })
  assert.deepEqual(result, { status: 'unverified', completed: 1, verified: 0 })
  assert.deepEqual(calls[1].actions, [{ kind: 'click', x: 170, y: 100 }])
  assert.equal(calls.filter((r) => r.op === 'act').length, 1)
})

test('video adapter drops delayed, superseded and other-window frames, preserves latest image for local vision only', async () => {
  const video = new VideoWindow()
  const sample = (i) => ({ scope: 'a', sequence: i, revision: i, captured: i / 4, jpeg: 'frame' + i })
  for (let i = 1; i <= 20; i++) video.push(sample(i))
  video.push(sample(3))
  assert.equal(video.frames.length, 8)
  const scene = { ...frame(22, ['Tab']), ...sample(22), video: video.prior(sample(22)) }
  assert.deepEqual(localVideo(scene).timeline.offsetsMs, [-750, -500, 0])
  const step = JSON.stringify({ kind: 'blocked' })
  await predict(
    async (path, body) => {
      assert.deepEqual(body.messages[1].images, ['frame19', 'frame20', 'frame22'])
      return new Response(JSON.stringify({ message: { content: step }, done: true }))
    },
    'show schedule',
    scene,
    [],
  )
  await predict(null, 'show schedule', scene, [], undefined, async (payload) => {
    assert.doesNotMatch(JSON.stringify(payload), /frame19|frame20|offsetsMs/)
    return { content: step }
  })
  assert.deepEqual(video.prior({ ...sample(21), revision: 20 }).at(-1).sequence, 19)
  assert.deepEqual(video.prior(sample(90)), [])
  video.push({ ...sample(1), scope: 'b' })
  assert.deepEqual(video.prior(sample(22)), [])
  video.clear()
  assert.equal(video.frames.length, 0)
})

test('interleaved native video cannot resolve an RPC or survive a pause', async (t) => {
  const { Bridge } = await import('../src/bridge.mjs')
  const bridge = new Bridge(process.execPath, [
    '-e',
    `
    let count=0
    require('node:readline').createInterface({input:process.stdin}).on('line',()=>{
      const emit=frame=>console.log(JSON.stringify(frame))
      emit({event:'streamFrame',scope:'window',sequence:1,revision:1,captured:1,jpeg:'old'})
      if(count++) {
        emit({event:'panelPaused'})
        emit({event:'panelResumed'})
      }
      emit({frame:'latest',scope:'window',sequence:2,revision:2,captured:1.5,jpeg:'new'})
    })
  `,
  ])
  t.after(() => bridge.stop())
  const signal = AbortSignal.timeout(3000)
  const result = await bridge.send({ op: 'start' }, signal)
  assert.equal(result.frame, 'latest')
  assert.deepEqual(localVideo(result).images, ['old', 'new'])
  assert.deepEqual(localVideo(await bridge.send({ op: 'observe' }, signal)).images, ['new'])
})

test('runLocal opts in to the temporal stream for local vision only', async () => {
  const { runLocal } = await import('../src/local.mjs')
  for (const remote of [undefined, { model: 'external', images: true }]) {
    let request
    await runLocal(
      async () => Response.json({ message: { content: '{"kind":"blocked"}' }, done: true }),
      async (req) => {
        if (req.op === 'plan') return { content: '{"kind":"blocked"}' }
        request = req
        return frame(1, ['标签'])
      },
      { mode: 'guide', goal: '指向目标', video: true, remote },
      new AbortController().signal,
    )
    assert.equal(request.video, remote ? undefined : true)
  }
})
