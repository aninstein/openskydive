import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const code = ['measurement.js', 'gestures.js']
  .map((file) => readFileSync(new URL(file, import.meta.url), 'utf8'))
  .join('\n')
function setup() {
  const store = new Map()
  const localStorage = {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, value),
    removeItem: (key) => store.delete(key),
  }
  return runInNewContext(
    code +
      '\n;({newQuestion,points,registerHit,measure,readHistory,saveRun,newGesture,gradeGesture,railY,followsRail,railGeometry,questionKinds,precisionGoal,schedule,newLookup,gradeLookup})',
    {
      localStorage,
    }
  )
}

test('text-only adds one point per accepted hit across all lifetimes and both difficulties', () => {
  const { points, newQuestion, registerHit, saveRun, readHistory } = setup()
  for (const hard of [false, true]) {
    for (const seconds of [2, 3, 4, 5, 6]) {
      const base = [4, 4, 3, 3, 2][seconds - 2] + Number(hard)
      assert.equal(points(seconds, hard), base)
      assert.equal(points(seconds, hard, true), base + 1)
    }
  }
  const question = newQuestion({ sheet: 'dolls', i: 0 }, true)
  const target = { seconds: 2, times: [] }
  question.targets.push(target)
  for (const time of [0, 100, 500, 1000, 1500]) {
    registerHit(question, target, time, points(2, true, question.textOnly), 100)
  }
  assert.equal(question.points, 18)
  saveRun([question, newQuestion({ sheet: 'upper', i: 2 })], false, question.points)
  const [saved] = readHistory()
  assert.equal(saved.rows[0].textOnly, true)
  assert.equal(saved.rows[1].textOnly, false)
})

test('same-target timing uses the last successful hit and caps at three', () => {
  const { newQuestion, registerHit } = setup()
  const q = newQuestion({})
  const a = { times: [] }
  const click = (ms, gap) => registerHit(q, a, ms, 4, gap)
  assert(click(100, Infinity))
  assert.equal(click(599, 499), false)
  assert(click(600, 500))
  assert(click(1100, 500))
  assert.equal(click(1600, 500), false)
  assert.deepEqual(a.times, [100, 600, 1100])
  assert.deepEqual([q.points, q.hit, q.early, q.extra, q.wrong], [12, 3, 1, 1, 0])
})

test('identical targets have independent clocks and coverage counts distinct instances', () => {
  const { newQuestion, registerHit, measure } = setup()
  const q = newQuestion({})
  const a = { times: [] },
    b = { times: [] }
  q.targets.push(a, b, { times: [] })
  assert(registerHit(q, a, 200, 1, Infinity))
  assert(!registerHit(q, b, 299, 2, 99))
  assert(registerHit(q, b, 300, 2, 100))
  assert(registerHit(q, a, 700, 1, 400))
  assert(registerHit(q, a, 1300, 1, 600))
  const m = measure([q])
  assert.deepEqual(
    [m.hits, m.shown, m.found, m.full, m.firstMs, m.repeats, m.intervalMs],
    [4, 3, 2, 1, 250, 2, 550]
  )
  assert.equal(measure([]).firstMs, null)
  assert.equal(measure([]).intervalMs, null)
})

test('history keeps the 20 most recent runs including incomplete rounds', () => {
  const { newQuestion, saveRun, readHistory } = setup()
  for (let i = 0; i <= 20; i++) saveRun([newQuestion({ sheet: 'hanzi', i })], false, 0)
  const runs = readHistory()
  assert.equal(runs.length, 20)
  assert.equal(runs[0].complete, false)
  assert.equal(runs[0].rows[0].index, 20)
  assert.equal(runs.at(-1).rows[0].index, 1)
})

test('straight, bend and S tracks require the endpoint and only pay once', () => {
  const { newGesture, gradeGesture } = setup()
  for (const [kind, expected] of [
    ['straight', 50],
    ['bend', 60],
    ['s', 70],
  ]) {
    const q = newGesture(kind, {})
    assert.equal(gradeGesture(q, 96, true), expected)
    assert.equal(gradeGesture(q, 100, true), 0)
    assert.equal(q.points, expected)
    assert.equal(gradeGesture(newGesture(kind, {}), 95.99, true), 0)
    assert.equal(gradeGesture(newGesture(kind, {}), 100, false), 0)
  }
})

test('curved tracks reject shortcuts between matching endpoints', () => {
  const { railY, followsRail } = setup()
  for (const kind of ['straight', 'bend', 's']) {
    const point = (x) => ({ x, y: railY(kind, x / 600, 200) })
    for (let x = 0; x < 600; x += 20)
      assert(followsRail(kind, point(x), point(x + 20), 600, 200, 30))
    assert.equal(followsRail(kind, point(0), point(600), 600, 200, 30), kind === 'straight')
  }
})

test('precision uses the same arc length for the line and score on every shape', () => {
  const { newGesture, gradeGesture, railGeometry, precisionGoal } = setup()
  assert.equal(
    precisionGoal(() => 0),
    20
  )
  assert.equal(
    precisionGoal(() => 0.999999),
    80
  )
  for (const [kind, max] of [
    ['straight', 70],
    ['bend', 80],
    ['s', 90],
  ]) {
    const geometry = railGeometry(kind, 356, 108)
    for (let goal = 20; goal <= 80; goal++) {
      assert(Math.abs(geometry.percentAt(geometry.fractionAt(goal)) - goal) < 1e-8)
      for (const sign of [-1, 1]) {
        for (const error of [0, 1, 2, 3, 3.01, 15]) {
          const q = newGesture(kind, {}, goal)
          const expected = error <= 3 ? max - Math.round((max * error) / 10) : 0
          assert.equal(gradeGesture(q, goal + sign * error, true), expected)
        }
      }
    }
  }
})

test('hold scores release time symmetrically, including the 500 ms boundary', () => {
  const { newGesture, gradeGesture, saveRun, readHistory } = setup()
  for (const [goal, max] of [
    [1000, 32],
    [1500, 36],
    [2000, 40],
    [2500, 44],
  ]) {
    for (const sign of [-1, 1]) {
      for (const offset of [0, 100, 250, 400, 500, 501]) {
        const expected = offset <= 500 ? max - Math.round((max * offset) / 1000) : 0
        assert.equal(
          gradeGesture(newGesture('hold', null, goal), goal + sign * offset, true),
          expected
        )
      }
    }
  }
  const q = newGesture('hold', null, 2000)
  assert.equal(gradeGesture(q, 2000, false), 0)
  assert.equal(q.outcome, 'outside')
  saveRun([q], false, 0)
  const [run] = readHistory()
  assert.equal(run.rows[0].actual, 2000)
  assert.equal(run.rows[0].goal, 2000)
})

test('seven guaranteed prompts plus eight independent draws, including threshold values', () => {
  const { questionKinds } = setup()
  for (const [draw, counts] of [
    [0, [8, 3, 2]],
    [0.69999, [8, 3, 2]],
    [0.7, [0, 11, 2]],
    [0.84999, [0, 11, 2]],
    [0.85, [0, 3, 10]],
    [0.99999, [0, 3, 10]],
  ]) {
    const kinds = questionKinds(() => draw)
    assert.equal(kinds.length, 15)
    for (const kind of ['scroll', 'paged'])
      assert.equal(kinds.filter((k) => k === kind).length, 1)
    assert.deepEqual(
      ['click', 'drag', 'hold'].map((k) => kinds.filter((x) => x === k).length),
      counts
    )
  }
  const random = [0, 0.7, 0.85, 0.8, 0, 0.2, 0.9, 0]
  const kinds = questionKinds(() => random.shift() ?? 0.25)
  assert.deepEqual(
    ['click', 'drag', 'hold'].map((k) => kinds.filter((x) => x === k).length),
    [4, 5, 4]
  )
})

test('full and stopped runs use the whole schedule for score rate and retain all 15 rows', () => {
  const { newQuestion, newGesture, saveRun, readHistory, schedule } = setup()
  const simple = newQuestion({ sheet: 'toys' })
  const hard = newQuestion({ sheet: 'dolls' })
  const text = newQuestion({ sheet: 'toys' }, true)
  const both = newQuestion({ sheet: 'dolls' }, true)
  assert.deepEqual(
    [simple, hard, text, both].map((q) => q.maxPoints),
    [48, 63, 63, 78]
  )
  const qs = [
    simple,
    hard,
    text,
    both,
    ...Array.from({ length: 8 }, () => newGesture('s', {}, 35)),
    ...Array.from({ length: 3 }, () => newGesture('hold', null, 1000)),
  ]
  assert.equal(schedule(qs), 60000)
  assert.equal(qs[0].start, 0)
  assert.equal(qs[14].end, 60000)
  simple.points = 24
  hard.points = 12
  saveRun(qs, true, 36)
  saveRun(qs, false, 36, 2)
  const [partial, full] = readHistory()
  assert.equal(full.rows.length, 15)
  assert.equal(partial.rows.length, 2)
  assert.equal(partial.totalPrompts, 15)
  assert.equal(full.maxScore, 48 + 63 + 63 + 78 + 8 * 90 + 3 * 32)
  assert.equal(partial.maxScore, full.maxScore)
  assert.equal(partial.totals.click.earned, 36)
  assert.equal(full.totals.drag.max, 720)
  assert.equal(full.totals.hold.count, 3)
  assert.equal(
    Object.values(full.totals).reduce((sum, g) => sum + g.earned, 0),
    full.score
  )
})

function captureTest() {
  const pad = {}, listeners = new Map(), outcomes = []
  const window = {
    addEventListener: (key, fn) => listeners.set(key, fn),
    removeEventListener: (key) => listeners.delete(key),
  }
  let timer, id = 7
  const watch = runInNewContext(code + '\n;watchRelease', {
    window, setTimeout(fn) { timer = fn; return 1 }, clearTimeout() { timer = undefined },
  })
  const end = (reason) => { outcomes.push(reason); id = null }
  const close = watch(pad, () => id, event => end(event.timeStamp), () => end('cancel'))
  const fire = (type, override = {}) => {
    const listener = type === 'loss' ? pad.onlostpointercapture : listeners.get(type)
    listener?.({pointerId: 7, pointerType: 'mouse', button: 0, buttons: 0, timeStamp: 530, ...override})
  }
  return { fire, close, outcomes, expire: () => timer?.() }
}

test('a mouse release scores once in either capture event order, using the real release time', () => {
  for (const order of [['loss', 'pointerup'], ['pointerup','loss']]) {
    const c = captureTest()
    for (const type of order) c.fire(type)
    c.fire('pointerup')
    c.expire()
    assert.deepEqual(c.outcomes, [530])
  }
})

test('capture loss cannot score on its own or via a different pointer, cancel or secondary button', () => {
  for (const lost of [{}, {buttons:1}, {pointerType:'touch'}]) {
    const c = captureTest()
    c.fire('loss',lost)
    c.fire('pointerup',{pointerId:8})
    c.fire('pointerup',{button:2})
    c.expire()
    c.fire('pointerup')
    assert.deepEqual(c.outcomes,['cancel'])
  }
  const c = captureTest()
  c.fire('loss')
  c.fire('pointercancel')
  c.fire('pointerup')
  assert.deepEqual(c.outcomes,['cancel'])
  const disposed = captureTest()
  disposed.fire('loss')
  disposed.close()
  disposed.expire()
  disposed.fire('pointerup')
  assert.deepEqual(disposed.outcomes,[])
})

test('unique lookup targets always require scrolling, and a page change when paged', () => {
  const { newLookup } = setup()
  for (const [kind, pages, size] of [['scroll', 1, 20], ['paged', 5, 10]]) {
    for (let page = pages === 1 ? 0 : 1; page < pages; page++) {
      for (let row = 5; row < size; row++) {
        const draws = [(row - 5 + 0.5) / (size - 5)]
        if (pages > 1) draws.unshift((page - 1 + 0.5) / (pages - 1))
        const q = newLookup(kind, () => draws.shift() ?? 0.5)
        assert.equal(q.entries.length, pages * size)
        assert.equal(new Set(q.entries).size, pages * size)
        assert.equal(q.position, page * size + row)
        assert.equal(q.entries[q.position], q.goal)
      }
    }
  }
})

test('lookup awards once, rejects wrong or late selections and saves compact history', () => {
  const { newLookup, gradeLookup, schedule, saveRun, readHistory } = setup()
  const qs = [newLookup('scroll'), newLookup('paged')]
  assert.equal(schedule(qs), 22000)
  assert.equal(qs[0].end, 8000)
  assert.equal(qs[1].start, 8000)
  for (const [i, max] of [100, 150].entries()) {
    const q = qs[i]
    const limit = q.end - q.start
    const missed = newLookup(q.kind)
    assert.equal(gradeLookup(missed, 0, 300), 0)
    assert.equal(missed.actual, missed.entries[0])
    assert.equal(gradeLookup(missed, missed.position, 500), 0)
    const late = newLookup(q.kind)
    assert.equal(gradeLookup(late, late.position, limit), 0)
    assert.equal(late.actual, null)
    assert.equal(gradeLookup(q, q.position, limit - 1), max)
    assert.equal(gradeLookup(q, q.position, limit - 1), 0)
    assert.equal(q.points, max)
    if (i === 0) saveRun(qs, false, max, 1)
  }
  saveRun(qs, true, 250)
  const [full, partial] = readHistory()
  assert.equal(partial.rows.length, 1)
  assert.equal(partial.totals.paged.earned, 0)
  assert.equal(partial.maxScore, 250)
  assert.equal(full.maxScore, 250)
  assert.equal(full.totals.scroll.earned, 100)
  assert.equal(full.totals.paged.earned, 150)
  assert.equal(full.totals.drag.count, 0)
  for (const row of full.rows) {
    assert.equal(row.goal, row.actual)
    assert.equal(row.entries, undefined)
  }
})

test('15-prompt schedules include both lookups in the clock and the full score', () => {
  const { questionKinds, newQuestion, newGesture, newLookup, schedule, saveRun, readHistory } = setup()
  for (const [draw, seconds] of [[0, 87], [0.75, 63], [0.9, 71]]) {
    const questions = questionKinds(() => draw).map((kind) => {
      if (kind === 'click') return newQuestion({ sheet: 'toys' })
      if (kind === 'drag') return newGesture('straight', {})
      if (kind === 'hold') return newGesture('hold', null, 1000)
      return newLookup(kind)
    })
    assert.equal(schedule(questions), seconds * 1000)
    saveRun(questions, true, 0)
    const [run] = readHistory()
    assert.equal(run.rows.length, 15)
    assert.equal(run.maxScore, questions.reduce((sum, q) => sum + q.maxPoints, 0))
    assert.equal(run.totals.scroll.max + run.totals.paged.max, 250)
  }
})
