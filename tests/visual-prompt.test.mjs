import { test } from 'node:test'
import assert from 'node:assert/strict'
import { choices, chooseIcons, cueLabel, cueState } from '../src/visual-prompt.mjs'
import { rect, targets } from '../src/visual-targets.mjs'
import { controlVisual, visualPlan } from '../src/visual-control.mjs'
const plan = visualPlan({
  actions: ['match'],
  area: [0, 0, 1, 1],
  reference: [0.1, 0.1, 0.5, 0.3],
  until: 'Done',
})
function fixture() {
  const f = { data: Buffer.alloc(320 * 200 * 3, 235), width: 320, height: 200 }
  function paint(frame, x, y, w, h, color) {
    for (let i = x; i < x + w; i++) for (let j = y; j < y + h; j++) frame.data.set(color, (i + 320 * j) * 3)
  }
  for (const x of [25, 70, 120, 180, 240]) paint(f, x, 120, 18, 18, [x, 0, 255 - x])
  paint(f, 60, 36, 50, 8, [10, 10, 10])
  const after = { ...f, data: Buffer.from(f.data) }
  paint(after, 85, 36, 20, 8, [10, 250, 10])
  return { f, after, ref: rect(f, plan.reference) }
}
const label = { text: '点击蓝色图标', point: [100, 40] }
function vision(id) {
  return {
    signal: new AbortController().signal,
    api: async (path, body) => {
      assert.equal(path, 'chat')
      assert.ok(body.messages.at(-1).images[0])
      return { json: async () => ({ message: { content: JSON.stringify({ ids: [id] }) } }) }
    },
  }
}
test('cue requires one instruction inside the reference, rechecks pixels and rejects arbitrary model output', async () => {
  const { f, after, ref } = fixture()
  assert.equal(cueLabel([label], ref), '蓝色图标')
  assert.equal(cueLabel([label, label], ref), undefined)
  assert.equal(cueLabel([{ ...label, point: [0, 10] }], ref), undefined)
  const result = targets(f, plan)
  const opts = choices(f, result.items, ref, 18)
  const cue = cueState(f, ref)
  for (const id of [0, opts.length + 1, '1', 2.1])
    assert.deepEqual(await chooseIcons(vision(id), f, opts, '蓝色图标'), [])
  cue.icons = await chooseIcons(vision(1), f, opts, '蓝色图标')
  assert.equal(result.matches.length, 0)
  assert.equal(targets(f, plan, [], {}, cue).matches.length, 1)
  assert.equal(targets(after, plan, [], {}, cue).matches.length, 0)
})
test('general loop selects only a freshly verified object and reports inferred input', async () => {
  const { f, after } = fixture()
  const inputs = []
  const model = vision(1)
  const result = await controlVisual(
    {
      vision: model,
      signal: model.signal,
      snapshot: async () => f,
      labels: async () => (inputs.length ? [{ ...label, text: 'Done' }] : [label]),
      press: async (point, verify) => {
        assert.ok(verify(f))
        assert.ok(!verify(after))
        inputs.push(point)
      },
    },
    plan,
    2,
  )
  assert.equal(result.timing[0].cue, 1)
  assert.equal(result.counts.match, 1)
  assert.deepEqual(inputs, [[33.5, 128.5]])
})

test('text-only cues work without a profile, including a single candidate', async () => {
  const { f } = fixture()
  f.data.fill(235, (120 * 320 + 50) * 3)
  for (let i = 120; i < 138; i++) f.data.fill(0, (i * 320 + 25) * 3, (i * 320 + 43) * 3)
  let calls = 0
  const model = vision(1)
  const result = await controlVisual(
    {
      vision: model,
      signal: model.signal,
      snapshot: async () => ({ ...f, observedMs: 45 }),
      labels: async () => [label],
      press: async (point, verify) => {
        assert.ok(verify(f))
        calls++
        return 125
      },
    },
    plan,
    0.42,
  )
  assert.equal(calls, 1)
  assert.equal(result.events.find((o) => o.event === 'select').candidates, 1)
  assert.equal(result.timing[0].observedToDownMs, 80)
})

test('unknown feedback cannot unlock repeated clicks and changing instructions abort inference', async () => {
  const { f, after } = fixture()
  const model = vision(1)
  const controls = {
    vision: model,
    signal: model.signal,
    snapshot: async () => f,
    labels: async () => [label],
    feedback: { points: () => undefined },
  }
  let calls = 0
  const result = await controlVisual(
    {
      ...controls,
      press: async () => {
        calls++
      },
    },
    { ...plan, repeat: 3, intervalMs: 100 },
    0.65,
  )
  assert.equal(calls, 1)
  assert.ok(result.events.some((o) => o.event === 'feedback-unreadable'))
  let active
  const pending = {
    api: async (path, body, signal) => {
      active = signal
      return new Promise((_, reject) =>
        signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
      )
    },
  }
  await controlVisual(
    {
      ...controls,
      vision: pending,
      snapshot: async () => (active ? after : f),
      labels: async () => (active ? [] : [label]),
      press: () => assert.fail(),
    },
    plan,
    0.3,
  )
  assert.ok(active.aborted)
})

test('a legacy profile name cannot trigger lookups or change the control strategy', async () => {
  const { f } = fixture()
  const model = vision(1)
  const result = await controlVisual(
    {
      vision: model,
      signal: model.signal,
      snapshot: async () => f,
      labels: async () => [label],
      press: async () => {},
    },
    { ...plan, executor: 'not-installed' },
    0.3,
  )
  assert.equal(result.events[0].event, 'legacy-calibration-ignored')
  assert.equal(result.counts.match, 1)
})
