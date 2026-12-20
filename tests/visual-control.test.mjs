import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createEngine } from '../src/engine.mjs'
import { visualPlan, controlVisual, timedTarget } from '../src/visual-control.mjs'
import { targets } from '../src/visual-targets.mjs'
import { runMotion } from '../src/motion-native.mjs'

const url = 'https://example.org'
const area = [0.05, 0.1, 0.95, 0.95]
const plan = visualPlan({ actions: ['match', 'hold', 'trace'], area, reference: [0.1, 0.2, 0.2, 0.325] })
const frame = () => ({ width: 320, height: 200, data: Buffer.alloc(320 * 200 * 3, 230) })
const blue = [30, 70, 200]
function paint(f, x, y, w, h, color = blue) {
  for (let i = x; i < x + w; i++) for (let j = y; j < y + h; j++) f.data.set(color, (i + j * f.width) * 3)
}
function swatches() {
  const f = frame()
  paint(f, 39, 43, 18, 18)
  paint(f, 70, 130, 16, 16)
  paint(f, 220, 60, 20, 20)
  paint(f, 180, 90, 18, 18, [210, 40, 160])
  paint(f, 0, 154, 14, 14)
  return f
}
test('visual policy is a constrained shared CLI and MCP contract', async () => {
  const { call, definition } = createEngine(() => {
    throw Error('unexpected native bridge')
  })
  const props = definition.inputSchema.properties
  assert.ok(props.op.enum.includes('motion'))
  assert.deepEqual(props.visual.properties.actions.items.enum, ['match', 'trace', 'hold'])
  await assert.rejects(call({ op: 'motion', url, visual: plan }), /control mode/)
  await assert.rejects(
    call({ op: 'motion', mode: 'control', url, visual: plan, action: 'click' }),
    /Unexpected/,
  )
  await assert.rejects(call({ op: 'motion', mode: 'control', url, visual: plan }, AbortSignal.abort()), {
    name: 'AbortError',
  })
  await assert.rejects(
    call({ op: 'play', mode: 'control', url, score: 50, visual: plan, audio: true }),
    /Choose one/,
  )
  for (const extra of [
    { repeat: 200 },
    { intervalMs: 1 },
    { reference: null },
    { actions: ['key'] },
    { area: [0, 0.5, 1, 0.4] },
    { reference: [0, 0, 1, 1] },
    { script: 'x' },
    { start: ' ' },
  ]) {
    await assert.rejects(runMotion({ url, visual: { ...plan, ...extra } }), /Invalid visual plan/)
  }
})
test('matched swatches exclude the sample, distractor and out-of-bounds target', () => {
  assert.deepEqual(
    targets(swatches(), plan).matches.map((m) => m.point),
    [
      [229.5, 69.5],
      [77.5, 137.5],
    ],
  )
})
test('a directed rail can be vertical, backwards, curved and marked', () => {
  const f = frame()
  for (let y = 40; y <= 160; y++)
    paint(f, 200 + Math.round(12 * Math.sin(((y - 40) * Math.PI) / 120)), y, 4, 1)
  paint(f, 193, 152, 18, 18)
  paint(f, 197, 74, 27, 3, [25, 37, 32])
  const { path } = targets(f, plan)
  assert.ok(path[0][1] > 155)
  assert.ok(Math.abs(path.at(-1)[1] - 75) < 3)
  assert.ok(path.some(([x]) => x >= 213))
  paint(f, 94, 40, 4, 105)
  paint(f, 88, 34, 16, 16)
  assert.equal(targets(f, plan).path, undefined)
})
test('duration OCR rejects competing targets, out-of-area timers and prose', () => {
  const labels = [
    { point: [230, 90], text: '0.5 s' },
    { point: [20, 80], text: '等待 2 秒' },
    { point: [15, 10], text: '900 ms' },
  ]
  assert.deepEqual(timedTarget(labels, [0, 20, 300, 200]), { point: [230, 90], ms: 500 })
  assert.equal(timedTarget(labels, [0, 0, 300, 200]), undefined)
  assert.equal(timedTarget(labels, [0, 20, 300, 200], [190, 60, 240, 100]), undefined)
})
test('stop at visible receipt, tolerate a stale frame and respect per-object limits', async () => {
  const f = swatches(),
    presses = []
  let first = true
  const result = await controlVisual(
    {
      signal: new AbortController().signal,
      snapshot: async () => f,
      labels: async () => (presses.length === 4 ? [{ text: 'Finished' }] : []),
      press: async (point, verify) => {
        if (first) {
          first = false
          assert.equal(verify(frame()), false)
          throw Error('Target changed before input')
        }
        assert.ok(verify(f))
        presses.push({ point, time: performance.now() })
      },
    },
    { ...plan, until: 'Finished', repeat: 2, intervalMs: 250 },
    3,
  )
  assert.equal(result.stale, 1)
  assert.equal(result.status, 'finished')
  assert.equal(result.counts.match, 4)
  assert.deepEqual(presses[0].point, presses[2].point)
  assert.ok(presses[2].time - presses[0].time >= 250)
})
test('ambiguous start or abort never fires a mouse event', async () => {
  const io = {
    snapshot: async () => frame(),
    labels: async () => Array(2).fill({ text: 'Go', point: [200, 90] }),
    signal: AbortSignal.abort(),
  }
  await assert.rejects(controlVisual(io, { ...plan, start: 'Go' }, 1), /one visible/)
  await assert.rejects(controlVisual(io, plan, 1), { name: 'AbortError' })
})
test('a changed outline permits a repeat only while the original target and sample remain', () => {
  const f = swatches()
  const sample = { ...plan, repeat: 3 }
  const previous = targets(f, sample).matches[0]
  const history = [{ kind: 'match', ...previous }]
  paint(f, 213, 80, 34, 6, [12, 34, 56])
  assert.equal(targets(f, sample).matches.length, 1)
  assert.deepEqual(targets(f, sample, history).matches[0].point, previous.point)
  paint(f, 220, 60, 20, 20, [200, 10, 40])
  assert.equal(targets(f, sample, history).matches.length, 1)
  paint(f, 39, 43, 18, 18, [75, 30, 70])
  assert.equal(targets(f, sample, history).matches.length, 0)
})

test('moving the slider handle to the far end does not start a reverse gesture', async () => {
  const rail = (right) => {
    const f = frame()
    paint(f, 90, 120, 146, 4)
    paint(f, right ? 228 : 82, 114, 16, 16)
    return f
  }
  const before = rail(false),
    after = rail(true)
  assert.ok(targets(after, plan).path[0][0] > 220)
  let count = 0,
    reads = 0
  const result = await controlVisual(
    {
      signal: new AbortController().signal,
      snapshot: async () => (count ? after : before),
      gesture: async (points, ms, verify) => {
        assert.ok(verify(before))
        assert.ok(!verify(after))
        count++
      },
      labels: async () => (++reads > 1 ? [{ text: 'Done' }] : []),
    },
    { ...plan, until: 'Done', actions: ['trace'] },
    3,
  )
  assert.equal(result.status, 'finished')
  assert.equal(count, 1)
})
