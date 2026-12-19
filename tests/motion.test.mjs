import test from 'node:test'
import assert from 'node:assert/strict'
import { createMotion, motionConfig, passages } from '../src/motion.mjs'
import { runMotion } from '../src/motion-native.mjs'

const width = 320,
  height = 200
const scene = () => ({ width, height, data: new Uint8Array(width * height * 3).fill(225) })
function paint(f, x, y, w, h, color) {
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) f.data.set(color, 3 * ((y + j) * width + x + i))
}
const config = { mode: 'follow', color: '#1347cb', anchor: [0.5, 0.5], radius: 0.035 }
const marker = (f, x, y) => paint(f, x - 4, y - 4, 9, 9, [19, 71, 203])

test('native motion rejects keyboard, hidden browser and unbounded settings before launch', async () => {
  const opts = { ...config, url: 'http://localhost/' }
  for (const extra of [{ key: 'Space' }, { headless: true }, { seconds: 121 }, { offset: [0, 0.8] }]) {
    await assert.rejects(runMotion({ ...opts, ...extra }), /Invalid native motion settings/)
  }
  await assert.rejects(runMotion({ ...opts, url: 'file:///demo' }), /HTTP/)
  await assert.rejects(runMotion(opts, { signal: AbortSignal.abort() }), { name: 'AbortError' })
})

test('2D pursuit leads a moving marker and ignores a remote distractor', () => {
  const track = createMotion(config, width, height)
  let r
  for (let i = 0; i < 12; i++) {
    const f = scene()
    marker(f, 160 + i * 2, 100 - i)
    marker(f, 55, 30)
    r = track(f, i * 20)
  }
  assert(r.move[0] > 182 && r.move[1] < 89)
  assert(!r.pulse)
  assert.deepEqual(track(scene(), 10), {})
  assert.deepEqual(track(scene(), 240, 130), {})
  assert.deepEqual(track(scene(), 260), {})
  assert.equal(track(scene(), 600).stop, 'target-lost')
  assert.equal(track({ ...scene(), height: 195 }, 630).stop, 'size-changed')
})
test('stabilizes both polarities at different acceleration and response strengths', () => {
  for (const sign of [-1, 1])
    for (const force of [220, 330]) {
      const track = createMotion({ ...config, mode: 'level', direction: sign }, width, height)
      let y = 100,
        v = 0,
        pulses = 0
      for (let i = 0; i < 400; i++) {
        const f = scene()
        marker(f, 160, Math.round(y))
        const action = track(f, i * 20)
        if (action.pulse) {
          pulses++
          v = sign * force * 0.32
        }
        v -= sign * force * 0.02
        y += v * 0.02
        assert(Math.abs(y - 100) < 24)
      }
      assert(pulses > 8 && pulses < 22)
    }
})
test('detects clear space from contrast, chooses the incoming side and updates the goal', () => {
  for (const scroll of [-1, 1]) {
    const track = createMotion({ ...config, mode: 'passage', scroll }, width, height)
    for (let i = 0; i < 18; i++) {
      const f = scene()
      marker(f, 160, 100)
      for (const [x, mid] of [
        [50 + i, 120 - i],
        [230 - i, 60 + i],
      ]) {
        paint(f, x, 0, 30, mid - 26, [110, 15, 155])
        paint(f, x, mid + 26, 30, 200 - mid - 26, [35, 50, 15])
      }
      const result = track(f, i * 20)
      assert.equal(result.target, scroll === -1 ? 60 + i : 120 - i)
    }
  }
  assert.deepEqual(passages(scene(), { left: 0, top: 0, right: width, bottom: height }, 6), [])
})
test('motion requires valid area, a visible patch and bounded non-repeating inputs', () => {
  for (const extra of [
    { interval: 0 },
    { anchor: [0.5, 2] },
    { area: [0.6, 0, 0.9, 1] },
    { radius: 0 },
    { color: 'red' },
    { mode: 'other' },
  ]) {
    assert.throws(() => motionConfig({ ...config, ...extra }))
  }
  const f = scene(),
    track = createMotion({ ...config, mode: 'level' }, width, height)
  assert(!track(f, 0, 0, true).pulse)
  marker(f, 160, 100)
  assert(track(f, 20, 0, true).pulse)
  assert(!track(f, 40, 0, true).pulse)
})

test('self occlusion cannot split the current opening or freeze the next one', () => {
  const track = createMotion({ ...config, mode: 'passage' }, width, height)
  let seen = false
  for (let i = 0; i < 36; i++) {
    const f = scene(),
      x = 205 - i * 3
    marker(f, 160, 100)
    for (const [left, mid] of [
      [x, 110],
      [x + 98, 60],
    ]) {
      if (left + 14 >= width) continue
      paint(f, left, 0, 14, mid - 28, [0, 5, 0])
      paint(f, left, mid + 28, 14, height - mid - 28, [0, 5, 0])
    }
    const r = track(f, i * 20)
    if (x === 154) assert.equal(r.target, 110)
    if (x < 130 && r.target === 60) seen = true
  }
  assert(seen)
})

test('a stale visual sample never causes a queued click', () => {
  const f = scene()
  marker(f, 160, 100)
  const track = createMotion({ ...config, mode: 'level' }, width, height)
  assert.deepEqual(track(f, 1, 200, true), {})
  assert(track(f, 2, 5, true).pulse)
  assert.deepEqual(track(f, 2, 5, true), {})
})
