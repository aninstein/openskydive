import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const code = readFileSync(new URL('measurement.js', import.meta.url), 'utf8')
function setup() {
  const store = new Map()
  const localStorage = {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, value),
    removeItem: (key) => store.delete(key),
  }
  return runInNewContext(code + '\n;({newQuestion,points,registerHit,measure,readHistory,saveRun})', {
    localStorage,
  })
}

test('text-only adds one point per accepted hit across all lifetimes and both difficulties', () => {
  const { points, newQuestion, registerHit, saveRun, readHistory } = setup()
  for (const hard of [false, true]) {
    for (const seconds of [2, 3, 4, 5, 6]) {
      const base = [3, 3, 2, 2, 1][seconds - 2] + Number(hard)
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
  assert.equal(question.points, 15)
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
