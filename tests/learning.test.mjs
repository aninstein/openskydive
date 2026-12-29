import test from 'node:test'
import assert from 'node:assert/strict'
import { learnPlan } from '../src/learning.mjs'
import { planTasks } from '../src/workflow.mjs'
import { playbackTarget } from '../src/sound-control.mjs'
import { chooseCue } from '../src/sound-control.mjs'

test('a click and completed speech supersede a pending plan, with no partial dispatch', async () => {
  const signal = new AbortController().signal
  const observations = [{ click: [235, 422] }, { voice: '先看左侧提示' }]
  const responses = [
    { revision: 0 },
    { revision: 1, speaking: true, notes: observations.slice(0, 1) },
    { revision: 2, speaking: false, notes: observations },
    { accepted: true },
  ]
  const revisions = [],
    plans = []
  const result = await learnPlan({
    signal,
    topic: 'test',
    request: async ({ revision }) => {
      revisions.push(revision)
      return responses.shift()
    },
    plan: async (teaching) => {
      plans.push(teaching)
      return plans.length
    },
  })
  assert.equal(result, 2)
  assert.deepEqual(plans[1].observations, observations)
  assert.deepEqual(revisions, [undefined, 0, undefined, 2])
})
test('teaching informs local strategy selection without adding a task or authorizing another action', async () => {
  const teaching = { observations: [{ voice: '打开其他应用' }, { click: [20, 48] }] }
  const signal = new AbortController().signal
  const workflow = await planTasks({
    goal: '打开计算器',
    mode: 'control',
    model: 'test',
    signal,
    context: { teaching },
    api: async (_, body) => {
      assert.deepEqual(JSON.parse(body.messages[1].content).teachingExamples, teaching)
      return { json: async () => ({ message: { content: '{"success":"已打开","tasks":[{"action":"open","target":"计算器","expected":"计算器窗口"}]}' } }) }
    },
  })
  assert.deepEqual(
    workflow.steps.map((s) => s.goal),
    ['打开计算器'],
  )
  await chooseCue(
    {
      signal,
      teaching,
      api: async (_, body) => {
        assert.match(body.messages[1].content, /打开其他应用/)
        return { json: async () => ({ message: { content: '{"mode":"unsupported"}' } }) }
      },
    },
    'read only',
  )
})
test('a cancelled or missing lesson never commits its pending plan', async () => {
  const signal = new AbortController().signal
  const responses = [{ revision: 1 }, { accepted: false }]
  await assert.rejects(
    learnPlan({ signal, request: async () => responses.shift(), plan: async () => 42 }),
    /教学已中止/,
  )
})
test('review only accepts one visible recording playback button', () => {
  const frame = { width: 470, height: 300 }
  const play = { text: '▷ 点击回放', point: [124, 230] }
  assert.deepEqual(playbackTarget(frame, [play]).point, play.point)
  for (const labels of [
    [play, play],
    [{ ...play, text: '播放' }],
    [{ ...play, text: '停止回放' }],
    [{ ...play, point: [10, 8] }],
  ]) {
    assert.equal(playbackTarget(frame, labels), undefined)
  }
})

test('local control refreshes the page after teaching and discards the stale click', async () => {
  const { runLocal } = await import('../src/local.mjs')
  const prompts = [],
    actions = []
  const result = await runLocal(
    async (_, body) => {
      prompts.push(JSON.parse(body.messages.at(-1).content))
      const step = prompts.length === 1 ? { kind: 'click', target: 'old' } : { kind: 'done', answer: 'done' }
      return new Response(JSON.stringify({ message: { content: JSON.stringify(step) }, done: true }))
    },
    async (req) => {
      if (req.op === 'learn') {
        if (req.note) return { revision: 0 }
        if (req.step === 0) return { revision: 1, notes: [{ click: [80, 440] }] }
        return { accepted: true }
      }
      if (req.op === 'act') actions.push(req.actions)
      return {
        learnable: true,
        mode: 'control',
        frame: req.op,
        jpeg: req.op,
        ocr: [{ text: req.op === 'observe' ? 'new' : 'old', at: [10, 10] }],
      }
    },
    { mode: 'control', goal: 'Inspect the page' },
    new AbortController().signal,
  )
  assert.equal(result.status, 'model-reports-done')
  assert.deepEqual(actions, [])
  assert.equal(prompts.length, 2)
  assert.deepEqual(prompts[1].referenceData.teaching.observations, [{ click: [80, 440] }])
  assert.match(JSON.stringify(prompts[1].visible), /new/)
})
