import { test } from 'node:test'
import assert from 'node:assert/strict'
import { closePoint, compileRules, locatePrompt, points } from '../src/visual-discovery.mjs'
import { playGame } from '../src/motion-auto.mjs'
import { targets } from '../src/visual-targets.mjs'
import { createEngine } from '../src/engine.mjs'

test('discovery cannot mix an existing plan, enable repeat on a guess, or act on an invented close mark', async () => {
  const model = { match: true, trace: true, hold: false, repeat: 5, gap: 0.1, text: false }
  const result = compileRules(model, [
    { text: '每个目标最多点' },
    { text: '2次，间隔至少 0.8秒。没有示例时使用文字。' },
  ])
  assert.deepEqual(result.actions, ['match', 'trace'])
  assert.equal(result.repeat, 2)
  assert.equal(result.intervalMs, 848)
  assert.equal(result.text, true)
  assert.equal(compileRules(model, []).repeat, 1)
  const f = { width: 400, height: 290, data: Buffer.alloc(400 * 290 * 3, 250) }
  assert.throws(() => closePoint(f, [670, 280]), /close mark/)
  assert.throws(() => closePoint(f, [0, 0]), /corner/)
  await assert.rejects(
    playGame({ url: 'https://example.org/', goal: 10, discover: 'foo', audio: true }),
    /independent/,
  )
  const engine = createEngine(() => {
    throw Error('no input')
  })
  assert.equal(engine.definition.inputSchema.properties.discover.anyOf[0].const, true)
  await assert.rejects(engine.call({ op: 'status', discover: 'foo' }), /play/)
})

test('disambiguate prominent instruction from a nearby helper, reject ties and read local scores', () => {
  const frame = { width: 500, height: 400 }
  const area = [0.05, 0.2, 0.95, 0.9]
  const helper = { text: '按住物品开始拖动', point: [286, 132] }
  const title = { text: '沿轨道拖到终点', point: [256, 215] }
  const box = locatePrompt(frame, [helper, title], area, [{ point: title.point, w: 81, h: 12 }])
  assert.ok(box[1] * 400 > 132 && box[1] * 400 < 215 && box[3] * 400 > 215)
  assert.throws(() => locatePrompt(frame, [title, title], area, []), /Unclear/)
  assert.equal(points([{ text: '23 分', point: [454, 80] }], [452, 80]), 23)
  assert.equal(points([{ text: '23 分', point: [14, 80] }], [452, 80]), undefined)
})

test('narrow samples need matching strokes outside the reference', () => {
  const f = { width: 300, height: 200, data: Buffer.alloc(300 * 200 * 3, 242) }
  const plan = { area: [0, 0, 1, 1], reference: [0.3, 0.4, 0.7, 0.55], actions: ['match'] }
  const paint = (x, y) => {
    for (let i = 0; i < 3; i++) f.data.fill(32, ((y + i) * 300 + x) * 3, ((y + i) * 300 + x + 22) * 3)
  }
  paint(114, 94)
  assert.equal(targets(f, plan, [], { strokes: true }).matches.length, 0)
  paint(230, 130)
  assert.equal(targets(f, plan, [], { strokes: true }).matches.length, 1)
})

test('primary text wins over a smaller adjacent caption closer to centre', () => {
  const frame = { width: 720, height: 500 }
  const area = [0.05, 0.2, 0.95, 0.9]
  const main = { point: [360, 255], text: '按住 2 秒' }
  const caption = { point: [360, 275], text: '到时松手' }
  const ink = [
    { point: main.point, w: 27, h: 12 },
    { point: caption.point, w: 33, h: 7 },
  ]
  const box = locatePrompt(frame, [caption, main], area, ink)
  assert.ok(box[1] * 500 < 255 && box[3] * 500 > 255 && box[3] * 500 < 275)
  assert.throws(() => locatePrompt(frame, [caption], area, ink), /Unclear/)
})
