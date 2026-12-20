import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { visualPlan, visualSchema } from '../src/visual-control.mjs'
import { findExecutors } from '../src/visual-executor.mjs'
import { createExecutor, settlePath, recordScore } from './fixtures/legacy-calibration.mjs'
import { targets } from '../src/visual-targets.mjs'

const url = 'https://example.org/public?exercise=1'
const name = 'test-01'
const plan = visualPlan({
  actions: ['match', 'trace'],
  area: [0, 0, 1, 1],
  reference: [0.1, 0.1, 0.3, 0.3],
  repeat: 3,
  until: 'Done',
})
const learning = { ...plan, learn: name }
const trained = { ...plan, executor: name }
function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), 'sky-training-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  return { home, file: join(home, '.openskydive', 'executors', name + '.json') }
}

test('learning is explicit and invalid selections never launch a browser', () => {
  assert.equal(createExecutor(url, plan), undefined)
  for (const extra of [
    { learn: '../out' },
    { executor: null },
    { learn: '' },
    { learn: name, executor: name },
    { executor: 'x'.repeat(49) },
    { learn: 'invalid.json' },
  ])
    assert.throws(() => visualPlan({ ...plan, ...extra }), /Invalid visual plan/)
  assert.ok(visualSchema.properties.executor.pattern)
})

test('a shadow observation can recover a shifted object but cannot authorize a blank crop', (t) => {
  const { home, file } = fixture(t)
  const make = () => ({ width: 200, height: 150, data: Buffer.alloc(200 * 150 * 3, 240) })
  const draw = (f, x, y, w, h) => {
    for (let i = y; i < y + h; i++)
      for (let j = x; j < x + w; j++) f.data.set([5, 15, 200], (i * f.width + j) * 3)
  }
  const frame = make()
  draw(frame, 25, 20, 20, 20)
  draw(frame, 120, 60, 20, 20)
  const h = { ...targets(frame, plan).matches[0], kind: 'match', time: 0 }
  const after = make()
  draw(after, 25, 20, 20, 20)
  draw(after, 120, 64, 20, 20)
  draw(after, 118, 84, 25, 16)
  const baseline = createExecutor(url, learning, home)
  baseline.observe(after, [h], [0, 0, 200, 150], [20, 15, 60, 45], 450)
  assert.equal(targets(after, plan, [h], baseline.applied).matches.length, 0)
  const result = baseline.finish({ status: 'finished', completed: 1 })
  assert.equal(result.observed.recovered, 1)
  assert.equal(result.trained.shift, 5)
  assert.equal(statSync(file).mode & 0o777, 0o600)
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(file))), ['version', 'scope', 'observed', 'dragMs'])
  const specialized = createExecutor(url, trained, home)
  assert.deepEqual(specialized.applied, result.trained)
  assert.deepEqual(targets(after, plan, [h], specialized.applied).matches[0].point, [129.5, 73.5])
  const empty = make()
  draw(empty, 25, 20, 20, 20)
  assert.equal(targets(empty, plan, [h], specialized.applied).matches.length, 0)
  assert.throws(() => createExecutor(url, learning, home), /exists/)
  assert.throws(() => createExecutor(url + '2', trained, home), /does not match/)
  assert.throws(() => createExecutor(url, { ...trained, repeat: 4 }, home), /does not match/)
})

test('a partial trial never publishes, duplicate negative labels count once, neutral outcomes keep defaults', (t) => {
  const { home } = fixture(t)
  const start = createExecutor(url, learning, home)
  assert.ok(start.finish({ status: 'duration', completed: 2 }).skipped)
  assert.throws(() => createExecutor(url, trained, home), /ENOENT/)
  const session = createExecutor(url, learning, home)
  const area = [0, 0, 200, 150]
  session.action({ kind: 'trace', time: 0 })
  session.feedback([{ text: 'interrupted', point: [205, 100] }], area, 100)
  session.feedback([{ text: 'Done', point: [150, 100] }], area, 200)
  session.action({ kind: 'trace', time: 1000 })
  for (const now of [1200, 1400]) session.feedback([{ text: '提前中断', point: [150, 100] }], area, now)
  const result = session.finish({ status: 'finished', completed: 2 })
  assert.equal(result.applied.dragMs, 550)
  assert.equal(result.trained.dragMs, 715)
  assert.equal(result.trained.settleMs, 50)
  const path = Array.from({ length: 101 }, (_, i) => [i, 27])
  const next = settlePath(path, result.trained)
  assert.ok(next.length > 101 && next.length <= 128)
  assert.deepEqual(next.at(-1), path.at(-1))
  assert.deepEqual(next.slice(0, 101), path)
})

test('a symlink or invalid calibration is not accepted', (t) => {
  const { home, file } = fixture(t)
  const init = createExecutor(url, learning, home)
  init.finish({ status: 'finished', completed: 1 })
  const record = JSON.parse(readFileSync(file))
  record.observed.maxShift = 99
  writeFileSync(file, JSON.stringify(record))
  assert.throws(() => createExecutor(url, trained, home), /Invalid visual/)
  symlinkSync(file, join(home, '.openskydive', 'executors', 'alias.json'))
  assert.throws(() => createExecutor(url, { ...trained, executor: 'alias' }, home))
})

test('consistently sized observations enable one-pixel alignment only near the learned scale', (t) => {
  const { home } = fixture(t)
  const session = createExecutor(url, learning, home)
  for (const scalePct of [99, 101, 100]) session.action({ kind: 'match', scalePct })
  session.finish({ status: 'finished', completed: 3 })
  const { applied } = createExecutor(url, trained, home)
  assert.equal(applied.scalePct, 100)
  const f = { width: 200, height: 150, data: Buffer.alloc(200 * 150 * 3, 240) }
  const paint = (x, y, rgb) => f.data.set(rgb, (y * f.width + x) * 3)
  for (const [x, y] of [
    [25, 20],
    [120, 60],
  ])
    for (let i = 0; i < 19; i++)
      for (let j = 0; j < 19; j++) paint(i + x, j + y, i % 5 < 2 ? [235, 175, 75] : [5, 40, 210])
  paint(119, 60, [5, 40, 210])
  assert.equal(targets(f, plan).matches.length, 0)
  assert.equal(targets(f, plan, [], applied).matches.length, 1)
  assert.equal(targets(f, plan, [], { ...applied, scalePct: 80 }).matches.length, 0)
})

test('relearn on a changed page accepts compatible scale evidence, not permissions, coordinates or timings', (t) => {
  const { home, file } = fixture(t)
  const seed = createExecutor(url, learning, home)
  for (const scalePct of [89, 90, 91]) seed.action({ kind: 'match', scalePct })
  seed.action({ kind: 'trace', time: 0 })
  seed.feedback([{ point: [120, 70], text: 'released too early' }], [0, 0, 200, 150], 100)
  seed.finish({ status: 'finished', completed: 4, logId: 'first' })
  recordScore(name, 'first', 451, home)
  const before = readFileSync(file)
  const fresh = visualPlan({ ...plan, learn: 'test-02', from: name, actions: ['match'], repeat: 1 })
  const changed = url + '-changed'
  const next = createExecutor(changed, fresh, home)
  assert.equal(next.applied.scalePct, undefined)
  assert.equal(next.applied.dragMs, 550)
  next.action({ kind: 'match', scalePct: 92 })
  const result = next.finish({ status: 'finished', completed: 1 })
  assert.equal(result.reusedScaleSamples, 3)
  assert.equal(result.trained.scalePct, 91)
  const child = createExecutor(
    changed,
    { ...fresh, learn: undefined, from: undefined, executor: 'test-02' },
    home,
  )
  assert.deepEqual(child.applied, result.trained)
  assert.deepEqual(readFileSync(file), before)
  const drift = createExecutor(changed, { ...fresh, learn: 'test-03' }, home)
  drift.action({ kind: 'match', scalePct: 120 })
  assert.equal(drift.finish({ status: 'finished', completed: 1 }).reusedScaleSamples, 0)
  assert.equal(findExecutors('test', home).versions.length, 3)
  assert.equal(findExecutors('test-02', home).versions[0].parent, name)
  assert.equal(findExecutors('test-01', home).versions[0].trials[0].score, 451)
  assert.deepEqual(findExecutors('missing', home).versions, [])
  for (const extra of [{ from: name }, { learn: name, from: name }, { learn: 'ok', from: '../x' }])
    assert.throws(() => visualPlan({ ...plan, ...extra }), /Invalid visual plan/)
})

test('legacy profiles are indexed without rewriting the original file', (t) => {
  const { home, file } = fixture(t)
  createExecutor(url, learning, home)
  const legacy = {
    version: 1,
    scope: '0'.repeat(64),
    observed: { samples: 7, recovered: 1, maxShift: 2, traces: 3, interrupted: 1, holds: 4 },
  }
  writeFileSync(file, JSON.stringify(legacy), { mode: 0o600 })
  const { versions } = findExecutors('test', home)
  assert.equal(versions[0].name, name)
  assert.equal(versions[0].version, 1)
  assert.equal(versions[0].policy.shift, 3)
  assert.deepEqual(JSON.parse(readFileSync(file)), legacy)
})

test('only observed missing cues and measured icons unlock local text matching in a new version', (t) => {
  const { home, file } = fixture(t)
  const learner = createExecutor(url, learning, home)
  learner.missingCue()
  for (const h of [18, 19, 20]) learner.action({ kind: 'match', scalePct: 90, crop: { h } })
  assert.equal(learner.applied.cueHeight, undefined)
  const outcome = learner.finish({ status: 'finished', completed: 3 })
  assert.equal(outcome.trained.cueHeight, 19)
  assert.equal(createExecutor(url, trained, home).applied.cueHeight, 19)
  assert.ok(!readFileSync(file, 'utf8').includes('crop'))
  const blank = createExecutor(url, { ...learning, learn: 'blank' }, home)
  blank.missingCue()
  assert.equal(blank.finish({ status: 'finished', completed: 1 }).trained.cueHeight, undefined)
})

test('discovery needs a visible finish even without an explicit until label', (t) => {
  const { home } = fixture(t)
  const { until, ...auto } = learning
  const run = createExecutor(url, auto, home)
  run.action({ kind: 'hold' })
  const discovery = { plan: auto }
  assert.ok(run.finish({ status: 'duration', discovery, completed: 1 }).skipped)
  const saved = run.finish({ status: 'finished', discovery, completed: 1, logId: 'visible-finish' })
  assert.ok(saved.trained)
  assert.equal(findExecutors(name, home).versions[0].trials[0].id, 'visible-finish')
})
