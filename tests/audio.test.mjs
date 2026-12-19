import test from 'node:test'
import assert from 'node:assert/strict'
import { createDetector, listen } from '../src/audio.mjs'
import { keyMap, startButton } from '../src/sound-control.mjs'
import { createEngine } from '../src/engine.mjs'

test('detect separated and repeated tones across octaves and arbitrary stream boundaries', () => {
  const events = [],
    feed = createDetector((e) => events.push(e))
  const notes = [38, 54, 63, 63, 69, 81, 90]
  for (const midi of notes) {
    const freq = 440 * 2 ** ((midi - 69) / 12)
    const pcm = Float32Array.from({ length: 14400 }, (_, i) => {
      const phase = (i * freq * Math.PI) / 24000
      return i < 8000 ? 0.25 * Math.sin(phase) + 0.05 * Math.sin(phase * 2) : 0
    })
    for (let i = 0; i < pcm.length; i += 397) feed(pcm.subarray(i, i + 397))
  }
  assert.deepEqual(
    events.map((e) => e.midi),
    notes,
  )
  assert.ok(events.every((e, i) => e.confidence > 0.9 && e.onsetMs === 300 * i))
})
test('a click transient is an onset but not a pitched note, silence stays quiet', () => {
  const events = [],
    feed = createDetector((e) => events.push(e))
  const pcm = new Float32Array(48000)
  feed(pcm)
  assert.equal(events.length, 0)
  pcm[0] = 1
  feed(pcm)
  assert.equal(events.length, 1)
  assert.equal(events[0].midi, null)
})
test('visual calibration accepts shifted and resized keyboards and rejects a missing surface', () => {
  for (const [left, w] of [
    [20, 10],
    [55, 18],
  ]) {
    const frame = { width: 250, height: 100, data: Buffer.alloc(250 * 100 * 3, 255) }
    // One octave starting on F, with no raised key between B and C.
    const layout = { low: 'F3', high: 'F4', region: [left * 4, 200, (left + 8 * w) * 4, 800] }
    const keys = keyMap(frame, layout)
    assert.equal(keys.visible(frame), false)
    for (const col of [1, 2, 3, 5, 6]) {
      const cx = left + col * w
      for (let y = 20; y < 58; y++) frame.data.fill(20, (y * 250 + cx - 3) * 3, (y * 250 + cx + 3) * 3)
    }
    assert.equal(keys.visible(frame), true)
    assert.equal(keys.key(54)[0], left + w)
    assert.equal(keys.key(60)[0], Math.round(left + w * 4.5))
    assert.equal(keys.key(40), undefined)
    assert.throws(() => keyMap(frame, { ...layout, low: 'unknown' }))
    assert.throws(() => startButton(frame, { button: 'Purchase', bounds: layout.region }))
  }
})
test('MCP requires audio opt-in and control permission and rejects unbounded or mixed calls', async () => {
  const { call } = createEngine()
  await assert.rejects(call({ op: 'listen', seconds: 1 }), /consent/)
  await assert.rejects(call({ op: 'listen', seconds: 61, audio: true }), /seconds/)
  await assert.rejects(call({ op: 'play', audio: true, url: 'http://localhost', score: 50 }), /control/)
  await assert.rejects(
    call({ op: 'play', mode: 'control', url: 'http://localhost', score: 50, target: 'X' }),
    /Unexpected/,
  )
  await assert.rejects(call({ op: 'web', audio: true }), /real-time/)
  await assert.rejects(listen(1, AbortSignal.abort()), { name: 'AbortError' })
})

test('the published demo contains separate original and replay melodies with matching pitches', async (t) => {
  const { spawnSync } = await import('node:child_process')
  const { fileURLToPath } = await import('node:url')
  const video = fileURLToPath(new URL('../docs/media/pianoecho.mp4', import.meta.url))
  const result = spawnSync(
    'ffmpeg',
    ['-v', 'error', '-i', video, '-vn', '-ac', '1', '-ar', '48000', '-f', 'f32le', '-'],
    { maxBuffer: 60000000 },
  )
  if (result.error?.code === 'ENOENT') return t.skip('ffmpeg not installed')
  assert.equal(result.status, 0, result.stderr?.toString())
  const events = [],
    pcm = result.stdout
  createDetector((event) => events.push(event))(new Float32Array(pcm.buffer, pcm.byteOffset, pcm.length / 4))
  const split = events.findIndex((e, i) => i > 0 && e.onsetMs - events[i - 1].onsetMs > 5000)
  assert.ok(split > 0)
  const pitches = (group) => group.map((e) => e.midi)
  assert.deepEqual(pitches(events.slice(split)), pitches(events.slice(0, split)))
  assert.ok(events.every((event) => event.midi !== null && event.confidence >= 0.85))
})
